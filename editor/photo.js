// Photos with markings: the picture under the marks, the erasing brushes, and drawing the finished photo.
//
// Marks are kept in pixels of the original photo, so they stay put when the photo is cropped again.
// While they are being edited they are in table units, like a map whose longer side is LONG_SIDE.
import { KINDS, marksSvg, newId } from './mapdraw.js';
import { el } from './ui.js';

const LONG_SIDE = 620;
export const WHOLE = [0, 0, 1, 1];

export const [BRUSH_MIN, BRUSH_MAX] = [4, 60];
export const BRUSHES = {
  pick: { name: 'Erase', hint: 'Click something to erase it, or draw a line round what you want gone.' },
  rub: { name: 'Erase brush', hint: 'Paint over something, then let go. Mouse wheel or [ ] changes the brush size.' },
  back: { name: 'Put back', hint: 'Paint over a place to bring back the original photo there. Mouse wheel or [ ] changes the brush size.' },
};
export const PHOTO_TOOLS = [
  ['Arrows', ['move', 'charge', 'shoot', 'magic', 'rout']],
  ['Markers', ['clash', 'swords', 'strike', 'skull', 'dead', 'flag', 'shield']],
  ['Notes', ['ring', 'number', 'text']],
];
export const BRUSH_ICONS = {
  pick: '<ellipse rx="25" ry="17" fill="none" stroke="#fff" stroke-width="2.5" stroke-dasharray="6 4"/><path d="M-8,-8 L8,8 M8,-8 L-8,8" stroke="#c4161c" stroke-width="5" stroke-linecap="round"/>',
  rub: '<circle r="14" fill="#c4161c" fill-opacity="0.45" stroke="#fff" stroke-width="2.5"/>',
  back: '<path d="M-10,8 A12,12 0 1 0 -9,-9" fill="none" stroke="#fff" stroke-width="4"/><path d="M-16,-14 L-3,-13 L-12,-2 Z" fill="#fff"/>',
};

const round = (v, by = 100) => Math.round(v * by) / by;

export function canvasOf(img) {
  const canvas = el('canvas', { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height });
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
  return canvas;
}

// The part of the photo that shows, in whole pixels, and how many table units one pixel is.
function frame({ width: W, height: H }, [x, y, w, h]) {
  const f = { x: Math.round(x * W), y: Math.round(y * H), w: Math.max(1, Math.round(w * W)), h: Math.max(1, Math.round(h * H)) };
  return { ...f, k: LONG_SIDE / Math.max(f.w, f.h) };
}

// Moves marks by dx, dy, then enlarges them k times. Table units are kept finer than pixels, so marks do not creep.
function rescale(items, k, dx, dy, by) {
  return items.map((i) => {
    const out = { ...i };
    for (const key of ['x', 'x1', 'x2']) if (key in i) out[key] = round((i[key] + dx) * k, by);
    for (const key of ['y', 'y1', 'y2']) if (key in i) out[key] = round((i[key] + dy) * k, by);
    for (const key of ['w', 'h', 'r']) if (key in i) out[key] = round(i[key] * k, by);
    return out;
  });
}

const known = (marks) => (marks || []).filter((m) => KINDS[m?.type]);
const asTable = (f, marks) => ({
  width: round(f.w * f.k), height: round(f.h * f.k), ground: '#8b8a52', photo: true, clean: 0, lock: false, arrows: false, prev: {}, armies: [],
  items: rescale(known(marks), f.k, -f.x, -f.y).map((i) => ({ ...i, id: newId() })),
});

// Draws the finished photo: the visible part of `picture` with the marks on top.
export async function drawPhoto(picture, box, marks) {
  const f = frame(picture, box);
  const out = el('canvas', { width: f.w, height: f.h });
  const ctx = out.getContext('2d');
  ctx.drawImage(picture, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  if (known(marks).length) {
    const url = URL.createObjectURL(new Blob([marksSvg(asTable(f, marks))], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      ctx.drawImage(img, 0, 0, f.w, f.h);
    } finally { URL.revokeObjectURL(url); }
  }
  return out;
}

export const toBlob = (canvas, type, quality) => new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });

/* ---------- the picture while it is being edited ---------- */

// `picture` is the photo as it stands, `original` the untouched one, `box` the part that shows.
// Every change to the pixels is kept as a numbered patch, so undo only has to go back to an earlier number.
export function openSheet({ picture, original, box, marks }) {
  const f = frame(picture, box);
  const pen = picture.getContext('2d', { willReadFrequently: true });
  const base = pen.getImageData(0, 0, picture.width, picture.height);
  const patches = [null];
  const view = el('canvas', { class: 'photo-view', width: f.w, height: f.h });
  let shown = 0;
  let worker = null;
  const paint = () => view.getContext('2d').drawImage(picture, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  paint();

  const sheet = {
    view, picture, brush: 16, busy: false, map: asTable(f, marks),
    show(n) {
      if (n === shown) return;
      const chain = [];
      for (let p = n; p; p = patches[p].parent) chain.unshift(patches[p].patch);
      pen.putImageData(base, 0, 0);
      for (const p of chain) pen.putImageData(new ImageData(p.data, p.w, p.h), p.x, p.y);
      shown = n;
      paint();
    },
    // Resolves with the number of the new state, or null if there was nothing to erase.
    async erase(what) {
      const { width: W, height: H } = picture;
      const job = what.click ? { click: { x: Math.min(W - 1, Math.floor(what.click.x / f.k + f.x)), y: Math.min(H - 1, Math.floor(what.click.y / f.k + f.y)) } } : { mask: trace(what.stroke, what.loop) };
      const { data } = pen.getImageData(0, 0, W, H);
      worker ||= new Worker(new URL('./erase.js', import.meta.url), { type: 'module' });
      sheet.busy = true;
      try {
        const patch = await new Promise((resolve, reject) => {
          worker.onmessage = (e) => (e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.patch));
          worker.onerror = () => reject(new Error('The eraser could not start.'));
          worker.postMessage({ data, W, H, ...job }, [data.buffer]);
        });
        return patch ? add(patch) : null;
      } finally { sheet.busy = false; }
    },
    putBack(stroke) {
      const mask = trace(stroke);
      const { width: W, height: H } = picture;
      const [now, was] = [pen.getImageData(0, 0, W, H), original.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H)];
      let differs = false;
      for (let i = 0; i < W * H; i++) if (mask[i]) for (let k = 0; k < 3; k++) if (now.data[i * 4 + k] !== was.data[i * 4 + k]) { now.data[i * 4 + k] = was.data[i * 4 + k]; differs = true; }
      if (!differs) return null;
      // Keep only the part that was painted.
      const r = stroke.r / f.k + 2;
      const xs = stroke.pts.map((p) => p.x / f.k + f.x); const ys = stroke.pts.map((p) => p.y / f.k + f.y);
      const x = Math.max(0, Math.floor(Math.min(...xs) - r)); const y = Math.max(0, Math.floor(Math.min(...ys) - r));
      const w = Math.min(W, Math.ceil(Math.max(...xs) + r)) - x; const h = Math.min(H, Math.ceil(Math.max(...ys) + r)) - y;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) data.set(now.data.subarray(((y + row) * W + x) * 4, ((y + row) * W + x + w) * 4), row * w * 4);
      return add({ x, y, w, h, data });
    },
    // The marks in pixels of the original photo, without what only the editor needs.
    marks: (map) => rescale(map.items, 1 / f.k, f.x * f.k, f.y * f.k, 10).map(({ id, rot, ...i }) => ({ ...i, ...(rot ? { rot } : {}) })),
    close() { worker?.terminate(); },
  };

  function add(patch) {
    patches.push({ parent: shown, patch });
    pen.putImageData(new ImageData(patch.data, patch.w, patch.h), patch.x, patch.y);
    shown = patches.length - 1;
    paint();
    return shown;
  }

  // Turns a brush stroke, or everything inside a loop, into a mask.
  function trace({ pts, r }, loop = false) {
    const { width: W, height: H } = picture;
    const canvas = el('canvas', { width: W, height: H });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.lineWidth = loop ? 1 : (r * 2) / f.k;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, n) => ctx[n ? 'lineTo' : 'moveTo'](p.x / f.k + f.x, p.y / f.k + f.y));
    if (pts.length === 1) ctx.lineTo(pts[0].x / f.k + f.x + 0.01, pts[0].y / f.k + f.y);
    if (loop) ctx.fill();
    ctx.stroke();
    const { data } = ctx.getImageData(0, 0, W, H);
    const mask = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) mask[i] = data[i * 4 + 3] > 100 ? 1 : 0;
    return mask;
  }
  return sheet;
}

/* ---------- the panel on the right when nothing is selected ---------- */

export function photoSettings(sheet, tool, onsize) {
  const size = el('input', { type: 'range', min: String(BRUSH_MIN), max: String(BRUSH_MAX), step: '1' });
  size.value = String(sheet.brush);
  size.addEventListener('input', () => { sheet.brush = Number(size.value); onsize(); });
  if (tool?.brush) {
    return [
      el('div', { class: 'group-title' }, BRUSHES[tool.type].name),
      tool.type !== 'pick' && el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Brush size'), size),
      el('p', { class: 'note' }, {
        pick: 'Click cards, dice, models, trees, almost anything standing on the table. For several things at once, or if a click takes too much or too little, press Ctrl+Z and draw a line right round them, shadows too. Everything inside the line becomes ground.',
        rub: 'For small bits that were missed, such as a spear tip or a shadow. Short strokes work best.',
        back: 'The original photo is always kept, so nothing is ever lost.',
      }[tool.type]),
    ].filter(Boolean);
  }
  return [
    el('div', { class: 'group-title' }, 'This photo'),
    el('p', { class: 'note' }, 'Drag a mark from the left onto the photo. Click a mark to change its colour, size or curve.'),
    el('p', { class: 'note' }, 'You can come back later and move or remove the marks. The original photo is kept.'),
  ];
}

export function brushButton(type, pressed, onclick) {
  const icon = el('span', { class: 'tool-icon' });
  icon.innerHTML = `<svg viewBox="-34 -24 68 48" aria-hidden="true"><rect x="-34" y="-24" width="68" height="48" fill="#8b8a52"/>${BRUSH_ICONS[type]}</svg>`;
  return el('button', { type: 'button', class: 'tool is-brush', onclick, 'aria-pressed': String(pressed), title: BRUSHES[type].hint }, icon, BRUSHES[type].name);
}
