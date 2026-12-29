// The crop window. A crop is [left, top, width, height] as fractions of the picture.
import { button, dialog, el } from './ui.js';

const SHAPES = [['Any shape', 0], ['Wide 4:3', 4 / 3], ['Tall 3:4', 3 / 4], ['Square', 1]];
const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const MIN = 0.04; // smallest crop, as a fraction of the picture
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Pulls one edge or corner of `box` to the point (px, py). `q` is width / height to keep, or 0 for any shape.
export function pull(box, [hx, hy], px, py, q) {
  const [l, t, w0, h0] = box;
  const ax = hx < 0 ? l + w0 : hx > 0 ? l : l + w0 / 2; // the side that stays still
  const ay = hy < 0 ? t + h0 : hy > 0 ? t : t + h0 / 2;
  const maxW = hx < 0 ? ax : hx > 0 ? 1 - ax : 2 * Math.min(ax, 1 - ax);
  const maxH = hy < 0 ? ay : hy > 0 ? 1 - ay : 2 * Math.min(ay, 1 - ay);
  let w = hx ? (px - ax) * hx : w0;
  let h = hy ? (py - ay) * hy : h0;
  if (q) {
    w = hx && hy ? Math.max(w, h * q) : hx ? w : h * q;
    w = Math.min(Math.max(w, MIN, MIN * q), maxW, maxH * q);
    h = w / q;
  } else {
    if (hx) w = clamp(w, MIN, maxW);
    if (hy) h = clamp(h, MIN, maxH);
  }
  return [hx < 0 ? ax - w : hx > 0 ? ax : ax - w / 2, hy < 0 ? ay - h : hy > 0 ? ay : ay - h / 2, w, h];
}

// Resolves with { crop }, { whole: true } to use the whole picture, or undefined if cancelled.
export function openCropper(img, start) {
  const { naturalWidth: W, naturalHeight: H } = img;
  let box = start ? [...start] : [0, 0, 1, 1];
  let kept = box; // the last frame set by hand, which the shape buttons fit inside
  let q = 0;
  const shade = el('div', { class: 'crop-shade' });
  const frame = el('div', { class: 'crop-frame', tabindex: '0', role: 'group', 'aria-label': 'Crop frame. Arrow keys move it. Shift and arrow keys resize it.' },
    HANDLES.map(([x, y]) => {
      const knob = el('span', { class: 'crop-knob', dataset: { x: String(x), y: String(y) } });
      knob.style.left = `${(x + 1) * 50}%`;
      knob.style.top = `${(y + 1) * 50}%`;
      knob.style.cursor = !x ? 'ns-resize' : !y ? 'ew-resize' : x === y ? 'nwse-resize' : 'nesw-resize';
      return knob;
    }));
  const size = el('span', { class: 'crop-size' });
  const draw = () => {
    for (const node of [shade, frame]) ['left', 'top', 'width', 'height'].forEach((side, n) => { node.style[side] = `${box[n] * 100}%`; });
    size.textContent = `${Math.round(box[2] * W)} × ${Math.round(box[3] * H)} pixels`;
  };
  const shift = (from, dx, dy) => [clamp(from[0] + dx, 0, 1 - from[2]), clamp(from[1] + dy, 0, 1 - from[3]), from[2], from[3]];

  let drag = null;
  frame.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    frame.focus();
    frame.setPointerCapture(e.pointerId);
    const { x, y } = e.target.dataset;
    drag = { x: e.clientX, y: e.clientY, from: box, handle: x === undefined ? null : [Number(x), Number(y)] };
  });
  frame.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const area = img.getBoundingClientRect();
    const [dx, dy] = [(e.clientX - drag.x) / area.width, (e.clientY - drag.y) / area.height];
    const { from, handle } = drag;
    box = handle ? pull(from, handle, from[0] + from[2] * (handle[0] + 1) / 2 + dx, from[1] + from[3] * (handle[1] + 1) / 2 + dy, q) : shift(from, dx, dy);
    draw();
  });
  const drop = () => { if (drag) { drag = null; kept = box; } };
  frame.addEventListener('pointerup', drop);
  frame.addEventListener('pointercancel', drop);
  frame.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
    if (!step) return;
    e.preventDefault();
    const [dx, dy] = step;
    box = e.shiftKey ? pull(box, [dx ? 1 : 0, dy ? 1 : 0], box[0] + box[2] + dx, box[1] + box[3] + dy, q) : shift(box, dx, dy);
    kept = box;
    draw();
  });

  const shapes = el('div', { class: 'segments crop-shapes' }, SHAPES.map(([label, ratio], n) => button(label, (e) => {
    q = ratio * H / W;
    const w = q ? Math.min(kept[2], kept[3] * q) : kept[2];
    const h = q ? w / q : kept[3];
    box = [kept[0] + (kept[2] - w) / 2, kept[1] + (kept[3] - h) / 2, w, h];
    for (const b of shapes.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    draw();
  }, { 'aria-pressed': String(n === 0) })));

  const finish = (close) => {
    const whole = box[2] > 0.995 && box[3] > 0.995;
    close(whole ? { whole } : { crop: box.map((v) => Math.round(v * 1e4) / 1e4) });
  };
  draw();
  return dialog('Crop picture', (close) => [
    el('div', { class: 'crop-bar' }, shapes, size),
    el('div', { class: 'crop-area' }, el('div', { class: 'cropper' }, img, el('div', { class: 'crop-clip' }, shade), frame)),
    el('div', { class: 'dialog-actions' },
      start && button('Use the whole picture', () => close({ whole: true })), el('span', { class: 'spacer' }),
      button('Cancel', () => close()), button('Crop', () => finish(close), { class: 'btn is-primary' }))], { wide: true });
}

// Cuts the crop out of the picture.
export function cutOut(img, [x, y, w, h], type, quality) {
  const { naturalWidth: W, naturalHeight: H } = img;
  const canvas = el('canvas', { width: Math.max(1, Math.round(w * W)), height: Math.max(1, Math.round(h * H)) });
  canvas.getContext('2d').drawImage(img, Math.round(x * W), Math.round(y * H), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });
}
