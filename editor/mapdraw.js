// The map format, and how a map becomes a picture. No editing here.
//
// A map is { width, height, ground, armies: [{id, name, color}], items: [...], lock, arrows, prev }.
// `prev` remembers where each unit stood on the map before, so movement arrows can draw themselves.

const FONT = "Verdana, 'DejaVu Sans', sans-serif";
const PNG_WIDTH = 1400;

// Later layers are drawn on top.
export const LAYERS = ['terrain', 'objectives', 'units', 'arrows', 'clashes', 'labels'];
const LAYER_NAMES = ['Terrain', 'Objectives', 'Units', 'Arrows', 'Clashes', 'Labels'];

// shape: box (x, y, w, h, rot), dot (x, y, r), line and area (pts), arrow (x1, y1, x2, y2, bend)
export const KINDS = {
  unit: { name: 'Unit', layer: 'units', shape: 'box', w: 60, h: 28 },
  woods: { name: 'Trees', layer: 'terrain', shape: 'box', w: 44, h: 58, color: '#2f6b2a' },
  hill: { name: 'Hill', layer: 'terrain', shape: 'area', color: '#008000' },
  river: { name: 'River', layer: 'terrain', shape: 'line', color: '#6fb6d8', edge: '#3f8fb5', w: 50 },
  road: { name: 'Road', layer: 'terrain', shape: 'line', color: '#a98f63', w: 26 },
  wall: { name: 'Wall', layer: 'terrain', shape: 'line', color: '#5b5245', w: 7 },
  bridge: { name: 'Bridge', layer: 'terrain', shape: 'box', color: '#8a6a3a', edge: '#4d3a1f', w: 68, h: 36 },
  building: { name: 'Building', layer: 'terrain', shape: 'box', color: '#b5542c', edge: '#222222', w: 42, h: 42 },
  field: { name: 'Field', layer: 'terrain', shape: 'box', color: '#a96b3a', w: 64, h: 124 },
  rough: { name: 'Rough ground', layer: 'terrain', shape: 'box', round: true, color: '#4d4d4d', w: 92, h: 54 },
  pond: { name: 'Pond', layer: 'terrain', shape: 'box', round: true, color: '#6fb6d8', edge: '#3f8fb5', w: 100, h: 64 },
  objective: { name: 'Objective', layer: 'objectives', shape: 'dot', color: '#ffffff', r: 16 },
  move: { name: 'Move arrow', layer: 'arrows', shape: 'arrow', color: '#c4161c', w: 9 },
  shoot: { name: 'Shooting arrow', layer: 'arrows', shape: 'arrow', color: '#1b1b1b', w: 6 },
  clash: { name: 'Clash', layer: 'clashes', shape: 'dot', r: 27 },
  text: { name: 'Label', layer: 'labels', shape: 'dot', r: 11, photoR: 18 },
  // Only used on photos.
  charge: { name: 'Charge', layer: 'arrows', shape: 'arrow', color: '#f07c00', w: 13 },
  magic: { name: 'Magic', layer: 'arrows', shape: 'arrow', color: '#8a2be2', w: 6 },
  rout: { name: 'Rout', layer: 'arrows', shape: 'arrow', color: '#ffffff', w: 7 },
  swords: { name: 'Fight', layer: 'clashes', shape: 'dot', r: 24 },
  strike: { name: 'Strike', layer: 'clashes', shape: 'dot', color: '#c4161c', r: 24 },
  skull: { name: 'Losses', layer: 'clashes', shape: 'dot', color: '#ffffff', r: 20 },
  dead: { name: 'Destroyed', layer: 'clashes', shape: 'dot', color: '#c4161c', r: 26 },
  flag: { name: 'Routed', layer: 'clashes', shape: 'dot', color: '#ffffff', r: 24 },
  shield: { name: 'Held firm', layer: 'clashes', shape: 'dot', color: '#2f6fcf', r: 20 },
  ring: { name: 'Ring', layer: 'objectives', shape: 'box', round: true, color: '#ffd400', w: 110, h: 64 },
  number: { name: 'Number', layer: 'labels', shape: 'dot', color: '#ffd400', r: 14 },
};

const ARMIES = [['High Elves', '#2f6fcf'], ['Skaven', '#8a5a2b'], ['Orcs', '#3f8f3a'], ['Undead', '#7a4fa8']];
export const newId = () => Math.random().toString(36).slice(2, 9);

export const blankMap = () => ({
  width: 1060, height: 800, ground: '#c9b878', lock: false, arrows: false, prev: {},
  armies: ARMIES.map(([name, color]) => ({ id: newId(), name, color })), items: [],
});

// Where and how a unit is standing.
export const standing = (u) => ({ x: u.x, y: u.y, w: u.w, h: u.h, rot: u.rot || 0 });

// A fresh map that begins where another one ended.
export function carryOn(map, { units = true, track = false } = {}) {
  const items = map.items.filter((i) => !['arrows', 'clashes'].includes(KINDS[i.type].layer) && (units || i.type !== 'unit'));
  const prev = track ? Object.fromEntries(items.filter((i) => i.type === 'unit').map((u) => [u.id, standing(u)])) : {};
  return { ...structuredClone(map), items: structuredClone(items), prev, arrows: track, lock: true };
}

/* ---------- drawing ---------- */

const n = (v) => Math.round(v * 100) / 100;
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Half the width and height of the upright box that holds a rotated rectangle.
export function halfExtent({ w, h, rot = 0 }) {
  const [s, c] = [Math.abs(Math.sin(rot * Math.PI / 180)), Math.abs(Math.cos(rot * Math.PI / 180))];
  return { x: (w * c + h * s) / 2, y: (w * s + h * c) / 2 };
}

function textLines(label, x, y, { size = 11, anchor = 'middle', fill = '#000000', outline = true, bold = true, halo = '#ffffff' } = {}) {
  const lines = label.split('\n');
  const step = size * 1.25;
  const style = `font-family="${FONT}" font-size="${size}"${bold ? ' font-weight="bold"' : ''} text-anchor="${anchor}" fill="${fill}"${outline ? ` stroke="${halo}" stroke-width="${n(Math.max(3, size / 6))}" stroke-linejoin="round" paint-order="stroke"` : ''}`;
  return `<text ${style}>${lines.map((l, i) => `<tspan x="${n(x)}" y="${n(y + i * step)}">${xml(l)}</tspan>`).join('')}</text>`;
}

function unitLabel(u) {
  const e = halfExtent(u);
  const lines = u.label.split('\n').length;
  switch (u.side) {
    case 'bottom': return textLines(u.label, u.x, u.y + e.y + 14);
    case 'left': return textLines(u.label, u.x - e.x - 6, u.y + 4 - (lines - 1) * 6.9, { anchor: 'end' });
    case 'right': return textLines(u.label, u.x + e.x + 6, u.y + 4 - (lines - 1) * 6.9, { anchor: 'start' });
    default: return textLines(u.label, u.x, u.y - e.y - 6 - (lines - 1) * 13.75);
  }
}

// A flowing curve through the points (Catmull-Rom, written as cubic Béziers).
function smoothPath(pts, closed) {
  const at = (i) => (closed ? pts[(i + pts.length) % pts.length] : pts[Math.max(0, Math.min(pts.length - 1, i))]);
  let d = `M${n(pts[0].x)},${n(pts[0].y)}`;
  for (let i = 0; i < (closed ? pts.length : pts.length - 1); i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += ` C${n(b.x + (c.x - a.x) / 6)},${n(b.y + (c.y - a.y) / 6)} ${n(c.x - (e.x - b.x) / 6)},${n(c.y - (e.y - b.y) / 6)} ${n(c.x)},${n(c.y)}`;
  }
  return closed ? `${d} Z` : d;
}

const straightPath = (pts, closed) => `M${pts.map((p) => `${n(p.x)},${n(p.y)}`).join(' L')}${closed ? ' Z' : ''}`;
export const linePath = (i, closed) => (i.straight ? straightPath : smoothPath)(i.pts, closed);

// The curve's control point. `bend` is how far the middle bows out, as a share of the arrow's length.
export function arrowControl({ x1, y1, x2, y2, bend = 0 }) {
  return { x: (x1 + x2) / 2 - (y2 - y1) * bend * 2, y: (y1 + y2) / 2 + (x2 - x1) * bend * 2 };
}

function arrow(i, color) {
  const c = arrowControl(i);
  const reach = Math.hypot(i.x2 - c.x, i.y2 - c.y) || 1;
  const head = Math.min((i.type === 'shoot' ? 3 : 3.5) * i.w, reach * 0.9);
  const [dx, dy] = [(i.x2 - c.x) / reach, (i.y2 - c.y) / reach];
  const [bx, by] = [i.x2 - dx * head, i.y2 - dy * head];
  const half = 1.75 * i.w;
  const tail = { x: bx + dx * Math.min(1, head / 2), y: by + dy * Math.min(1, head / 2) }; // overlap, so no gap shows
  return `<path d="M${n(i.x1)},${n(i.y1)} Q${n(c.x)},${n(c.y)} ${n(tail.x)},${n(tail.y)}" fill="none" stroke="${color}" stroke-width="${n(i.w)}"${i.type === 'shoot' ? ' stroke-dasharray="14 10"' : ''}/>`
    + `<path d="M${n(i.x2)},${n(i.y2)} L${n(bx - dy * half)},${n(by + dx * half)} L${n(bx + dy * half)},${n(by - dx * half)} Z" fill="${color}"/>`;
}

function star({ x, y, r }) {
  const pts = [];
  for (let k = 0; k < 24; k++) {
    const a = (k * Math.PI) / 12;
    const d = k % 2 ? r * 0.6 : r * (k % 4 ? 0.98 : 1);
    pts.push(`${n(x + Math.cos(a) * d)},${n(y + Math.sin(a) * d)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="#ffd400" stroke="#c4161c" stroke-width="${n(r * 0.085)}" stroke-linejoin="round"/>`;
}

/* ---------- marks for photos ---------- */

// Photos are busy, so marks there have an edge in black or white, whichever stands out.
const halo = (color) => { const [r, g, b] = [1, 3, 5].map((k) => parseInt(color.slice(k, k + 2), 16)); return r * 0.3 + g * 0.59 + b * 0.11 > 150 ? '#1b1b1b' : '#ffffff'; };

function photoArrow(i, color) {
  const c = arrowControl(i);
  const reach = Math.hypot(i.x2 - c.x, i.y2 - c.y) || 1;
  const head = Math.min((i.type === 'charge' ? 2.6 : 3.5) * i.w, reach * 0.9);
  const half = (i.type === 'charge' ? 1.5 : 1.85) * i.w;
  const [dx, dy] = [(i.x2 - c.x) / reach, (i.y2 - c.y) / reach];
  const [bx, by] = [i.x2 - dx * head, i.y2 - dy * head];
  const STEPS = 60;
  const length = Math.hypot(bx - i.x1, by - i.y1);
  const at = (t) => { // a point on the curve, and the direction square to it
    const u = 1 - t;
    const [x, y] = [u * u * i.x1 + 2 * u * t * c.x + t * t * bx, u * u * i.y1 + 2 * u * t * c.y + t * t * by];
    const [tx, ty] = [u * (c.x - i.x1) + t * (bx - c.x), u * (c.y - i.y1) + t * (by - c.y)];
    const len = Math.hypot(tx, ty) || 1;
    return { x, y, nx: -ty / len, ny: tx / len };
  };
  const off = (t, d) => { const p = at(t); return `${n(p.x + p.nx * d)},${n(p.y + p.ny * d)}`; };
  const steps = Array.from({ length: STEPS + 1 }, (_, k) => k / STEPS);
  let body;
  if (i.type === 'charge') { // widens towards the target
    const side = (s) => steps.map((t) => off(t, s * i.w * (0.2 + 0.55 * t)));
    body = { d: `M${[...side(1), ...side(-1).reverse()].join(' L')} Z`, solid: true };
  } else if (i.type === 'rout') { // runs away in waves, straightening out at the head
    const waves = Math.max(1, Math.round(length / (i.w * 6)));
    body = { d: `M${steps.map((t) => off(t, Math.sin(t * waves * Math.PI * 2) * i.w * 1.2)).join(' L')}` };
  } else if (i.type === 'magic') { // lightning
    const zigs = Math.max(3, Math.round(length / (i.w * 3.4)));
    body = { d: `M${Array.from({ length: zigs + 1 }, (_, k) => off(k / zigs, k === 0 || k === zigs ? 0 : (k % 2 ? 1 : -1) * i.w * 1.5)).join(' L')}` };
  } else body = { d: `M${steps.map((t) => off(t, 0)).join(' L')}`, dash: i.type === 'shoot' ? ` stroke-dasharray="${n(i.w * 2.3)} ${n(i.w * 1.6)}"` : '' };
  const tip = `M${n(i.x2)},${n(i.y2)} L${n(bx - dy * half)},${n(by + dx * half)} L${n(bx + dy * half)},${n(by - dx * half)} Z`;
  const edge = halo(color);
  const line = (stroke, w, dash = '') => `<path d="${body.d}" fill="${body.solid ? stroke : 'none'}" stroke="${stroke}" stroke-width="${n(w)}" stroke-linejoin="round"${dash}/>`;
  return line(edge, body.solid ? 5 : i.w + 5) + `<path d="${tip}" fill="${edge}" stroke="${edge}" stroke-width="5" stroke-linejoin="round"/>`
    + line(color, body.solid ? 0 : i.w, body.dash) + `<path d="${tip}" fill="${color}" stroke="${color}" stroke-width="0.5"/>`;
}

// Each marker is drawn in a square from -1 to 1 and enlarged to its size.
const MARKERS = {
  swords: () => [-1, 1].map((s) => `<g transform="scale(${s} 1) rotate(45)"><path d="M-0.1,0.42 V-0.95 L0,-1.15 L0.1,-0.95 V0.42 Z" fill="#eef1f4" stroke="#1b1b1b" stroke-width="0.09" stroke-linejoin="round"/>
    <path d="M-0.32,0.42 H0.32 V0.56 H-0.32 Z M-0.08,0.56 H0.08 V0.95 H-0.08 Z" fill="#d9a520" stroke="#1b1b1b" stroke-width="0.08" stroke-linejoin="round"/></g>`).join(''),
  strike: (c, e) => `<g fill="${c}" stroke="${e}" stroke-width="0.12" stroke-linejoin="round" paint-order="stroke">${[-0.55, 0, 0.55].map((x, k) => `<path d="M${x + 0.42},${k === 1 ? -1 : -0.8} Q${x + 0.2},0 ${x - 0.42},${k === 1 ? 1 : 0.8} Q${x - 0.18},-0.1 ${x + 0.42},${k === 1 ? -1 : -0.8} Z"/>`).join('')}</g>`,
  skull: (c, e) => `<path d="M0,-1 C0.62,-1 0.92,-0.6 0.92,-0.12 C0.92,0.22 0.75,0.42 0.52,0.52 V0.88 Q0.52,1 0.4,1 H-0.4 Q-0.52,1 -0.52,0.88 V0.52 C-0.75,0.42 -0.92,0.22 -0.92,-0.12 C-0.92,-0.6 -0.62,-1 0,-1 Z" fill="${c}" stroke="${e}" stroke-width="0.13" stroke-linejoin="round"/>
    <g fill="${e}"><ellipse cx="-0.38" cy="-0.05" rx="0.25" ry="0.27"/><ellipse cx="0.38" cy="-0.05" rx="0.25" ry="0.27"/><path d="M0,0.2 L0.13,0.46 H-0.13 Z"/></g>
    <path d="M-0.2,0.68 V0.98 M0.2,0.68 V0.98" stroke="${e}" stroke-width="0.09"/>`,
  dead: (c, e) => [[e, 0.56], [c, 0.34]].map(([color, w]) => `<path d="M-0.72,-0.72 L0.72,0.72 M0.72,-0.72 L-0.72,0.72" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`).join(''),
  flag: (c, e) => `<path d="M-0.6,1 V-1" stroke="#1b1b1b" stroke-width="0.26" stroke-linecap="round"/><path d="M-0.6,1 V-1" stroke="#b98a4a" stroke-width="0.12" stroke-linecap="round"/>
    <path d="M-0.5,-0.95 Q-0.1,-1.15 0.25,-0.92 T0.95,-0.92 V0.05 Q0.6,0.25 0.25,0.05 T-0.5,0.05 Z" fill="${c}" stroke="${e}" stroke-width="0.1" stroke-linejoin="round"/>`,
  shield: (c, e) => `<path d="M0,-1 Q0.4,-0.78 0.85,-0.78 V0 Q0.8,0.68 0,1.05 Q-0.8,0.68 -0.85,0 V-0.78 Q-0.4,-0.78 0,-1 Z" fill="${c}" stroke="#1b1b1b" stroke-width="0.32" stroke-linejoin="round"/>
    <path d="M0,-1 Q0.4,-0.78 0.85,-0.78 V0 Q0.8,0.68 0,1.05 Q-0.8,0.68 -0.85,0 V-0.78 Q-0.4,-0.78 0,-1 Z M0,-0.62 V0.66 M-0.5,-0.1 H0.5" fill="${c}" stroke="${e}" stroke-width="0.16" stroke-linejoin="round"/>`,
};

export function drawItem(i, map) {
  const kind = KINDS[i.type];
  const color = i.color || kind.color;
  const edge = kind.edge ? ` stroke="${kind.edge}" stroke-width="2"` : '';
  const turn = i.rot ? ` transform="rotate(${n(i.rot)} ${n(i.x)} ${n(i.y)})"` : '';
  const rect = (extra) => `<rect x="${n(i.x - i.w / 2)}" y="${n(i.y - i.h / 2)}" width="${n(i.w)}" height="${n(i.h)}"${extra}${turn}/>`;
  switch (i.type) {
    case 'unit': {
      const army = map.armies.find((a) => a.id === i.army);
      return rect(` rx="3" fill="${army?.color || '#888888'}" stroke="#000000" stroke-width="2"`) + (i.label ? unitLabel(i) : '');
    }
    case 'woods': return i.trees.map((t) => `<ellipse cx="${n(i.x + t.x * i.w)}" cy="${n(i.y + t.y * i.h)}" rx="${n(t.r)}" ry="${n(t.r * 1.32)}" fill="${color}" stroke="#1d4a1a" stroke-width="2"/>`).join('');
    case 'rough': case 'pond': return `<ellipse cx="${n(i.x)}" cy="${n(i.y)}" rx="${n(i.w / 2)}" ry="${n(i.h / 2)}" fill="${color}"${edge}${turn}/>`;
    case 'field': return rect(` fill="${color}" opacity="0.8"`);
    case 'bridge': case 'building': {
      const lines = (i.label || '').split('\n').length;
      return rect(` fill="${color}"${edge}`) + (i.label ? textLines(i.label, i.x, i.y + 4 - (lines - 1) * 6.9, { fill: '#ffffff', outline: false, bold: false }) : '');
    }
    case 'hill': return `<path d="${linePath(i, true)}" fill="${color}"/>`;
    case 'river': return `<path d="${linePath(i)}" fill="none" stroke="${kind.edge}" stroke-width="${n(i.w + 2)}"/><path d="${linePath(i)}" fill="none" stroke="${color}" stroke-width="${n(i.w - 2)}"/>`;
    case 'road': case 'wall': return `<path d="${linePath(i)}" fill="none" stroke="${color}" stroke-width="${n(i.w)}" stroke-linejoin="round" stroke-linecap="round"/>`;
    case 'objective': return `<circle cx="${n(i.x)}" cy="${n(i.y)}" r="${n(i.r)}" fill="${color}"/>`;
    case 'charge': case 'magic': case 'rout': return photoArrow(i, color);
    case 'move': case 'shoot': return (map.photo ? photoArrow : arrow)(i, color);
    case 'swords': case 'strike': case 'skull': case 'dead': case 'flag': case 'shield':
      return `<g transform="translate(${n(i.x)} ${n(i.y)}) scale(${n(i.r)})">${MARKERS[i.type](color, color && halo(color))}<circle r="1" fill="transparent"/></g>`;
    case 'ring': return [[halo(color), 8], [color, 4.5]].map(([c, w]) => `<ellipse cx="${n(i.x)}" cy="${n(i.y)}" rx="${n(i.w / 2)}" ry="${n(i.h / 2)}" fill="none" stroke="${c}" stroke-width="${w}"${turn}/>`).join('');
    case 'number': return `<circle cx="${n(i.x)}" cy="${n(i.y)}" r="${n(i.r)}" fill="${color}" stroke="#1b1b1b" stroke-width="${n(i.r * 0.16)}"/>`
      + textLines(i.label || '', i.x, i.y + i.r * 0.42, { size: i.r * (i.label?.length > 2 ? 0.85 : 1.2), outline: false, fill: halo(color) });
    case 'clash': return star(i);
    case 'text': return textLines(i.label || 'Label', i.x, i.y + i.r * 0.35, { size: i.r, ...(i.color ? { fill: i.color, halo: halo(i.color) } : {}) });
    default: return '';
  }
}

export const layerItems = (map, layer) => map.items.filter((i) => KINDS[i.type].layer === layer);

// The finished drawing. The layers are named so it also opens neatly in Inkscape.
export function mapSvg(map) {
  const { width, height } = map;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <g inkscape:groupmode="layer" inkscape:label="Table"><rect width="${width}" height="${height}" fill="${map.ground}"/></g>
${LAYERS.map((layer, k) => `  <g inkscape:groupmode="layer" inkscape:label="${LAYER_NAMES[k]}">
${layerItems(map, layer).map((i) => `    <g>${drawItem(i, map)}</g>\n`).join('')}  </g>`).join('\n')}
</svg>
`;
}

// Only the marks, to lay over a photo.
export const marksSvg = (map) => `<svg xmlns="http://www.w3.org/2000/svg" width="${map.width}" height="${map.height}" viewBox="0 0 ${map.width} ${map.height}">${LAYERS.map((layer) => layerItems(map, layer).map((i) => drawItem(i, map)).join('')).join('')}</svg>`;

// Returns the PNG as base64.
export async function mapPng(map, svg = mapSvg(map)) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = PNG_WIDTH;
    canvas.height = Math.round(PNG_WIDTH * map.height / map.width);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- making terrain ---------- */

// Trees scattered over an area, never too close together. Positions are shares of the box.
export function scatterTrees(w, h) {
  if (w * h < 5200) return [{ x: 0, y: 0, r: 19 }];
  const trees = [];
  const wanted = Math.min(60, Math.round((w * h) / 1900));
  for (let tries = 0; trees.length < wanted && tries < wanted * 30; tries++) {
    const r = 14 + Math.random() * 7;
    const [a, d] = [Math.random() * Math.PI * 2, Math.sqrt(Math.random())];
    const t = { x: Math.cos(a) * d * Math.max(0, 0.5 - r / w), y: Math.sin(a) * d * Math.max(0, 0.5 - (r * 1.32) / h), r: n(r) };
    if (trees.every((o) => Math.hypot((o.x - t.x) * w, (o.y - t.y) * h) > 20)) trees.push(t);
  }
  return trees.sort((p, q) => p.y - q.y);
}

// A rounded, slightly uneven outline that fills a box.
export function hillPoints(x, y, w, h) {
  const wobble = [1, 0.9, 1, 0.94, 1, 0.88, 1, 0.95];
  return wobble.map((k, i) => {
    const a = (i * Math.PI) / 4;
    return { x: x + Math.cos(a) * k * w / 2, y: y + Math.sin(a) * k * h / 2 };
  });
}

/* ---------- opening the older, hand-drawn SVG maps ---------- */

const toHex = (rgb) => { const m = rgb.match(/[\d.]+/g); return m && !/none/.test(rgb) ? `#${m.slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}` : null; };

// Drops points that make no visible difference to an outline.
function simplify(pts, tolerance) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts.at(-1)];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  let [far, at] = [0, 0];
  pts.forEach((p, i) => {
    const d = len < 0.01 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
    if (d > far) [far, at] = [d, i];
  });
  return far <= tolerance ? [a, b] : [...simplify(pts.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(pts.slice(at), tolerance)];
}

export function importSvg(source) {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  parsed.querySelectorAll('script, foreignObject, image, use').forEach((s) => s.remove());
  const svg = document.importNode(parsed, true);
  for (const node of [svg, ...svg.querySelectorAll('*')]) for (const a of [...node.attributes]) if (/^on/i.test(a.name)) node.removeAttribute(a.name);
  const { width, height } = svg.viewBox.baseVal;
  svg.setAttribute('style', `position:fixed;left:0;top:0;width:${width}px;height:${height}px;visibility:hidden;pointer-events:none`);
  document.body.append(svg);
  try {
    const map = { ...blankMap(), width, height };
    const base = svg.getScreenCTM().inverse();
    const labels = [];
    const forests = new Map();
    const armyFor = (color) => {
      let army = map.armies.find((a) => a.color === color);
      if (!army) map.armies.push(army = { id: newId(), name: `Army ${map.armies.length + 1}`, color });
      return army.id;
    };
    const add = (type, fields) => map.items.push({ id: newId(), type, ...fields });

    for (const node of svg.querySelectorAll('rect, circle, ellipse, path, polygon, text')) {
      if (node.closest('defs, #layer-table, #layer-legend')) continue;
      const m = base.multiply(node.getScreenCTM());
      const at = (x, y) => { const p = new DOMPoint(x, y).matrixTransform(m); return { x: n(p.x), y: n(p.y) }; };
      const style = getComputedStyle(node);
      const fill = toHex(style.fill);
      if (node.tagName === 'text') {
        const lines = [...node.querySelectorAll('tspan')].map((t) => t.textContent.trim()).filter(Boolean);
        const first = node.querySelector('tspan') || node;
        const label = (lines.length ? lines : [node.textContent.trim()]).join('\n');
        if (label) labels.push({ label, light: fill === '#ffffff', ...at(Number(first.getAttribute('x')), Number(first.getAttribute('y'))) });
        continue;
      }
      const b = node.getBBox();
      const centre = at(b.x + b.width / 2, b.y + b.height / 2);
      const [sx, sy] = [Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)];
      if (node.tagName === 'rect') {
        let rot = Math.atan2(m.b, m.a) * 180 / Math.PI;
        let [w, h] = [n(b.width * sx), n(b.height * sy)];
        rot -= Math.round(rot / 180) * 180;
        if (Math.abs(rot) > 45) { [w, h] = [h, w]; rot -= Math.sign(rot) * 90; } // the same rectangle, stored the simple way up
        const box = { ...centre, w, h, rot: Math.abs(rot) < 0.6 ? 0 : n(rot) };
        if (node.getAttribute('rx')) add('unit', { ...box, army: armyFor(fill), label: '', side: 'top' });
        else add({ '#8a6a3a': 'bridge', '#a96b3a': 'field' }[fill] || 'building', { ...box, color: fill, label: '' });
      } else if (node.tagName === 'circle' && node.closest('[id^="forest"]')) {
        const group = node.closest('[id^="forest"]');
        const [rx, ry] = [Math.hypot(m.a, m.c) * b.width / 2, Math.hypot(m.b, m.d) * b.width / 2];
        if (!forests.has(group)) { const woods = { id: newId(), type: 'woods', raw: [] }; forests.set(group, woods); map.items.push(woods); }
        forests.get(group).raw.push({ ...centre, r: n((rx + ry / 1.32) / 2) });
      } else if (node.tagName === 'circle') add('objective', { ...centre, r: n(b.width / 2 * sx) });
      else if (node.tagName === 'ellipse') {
        const sideways = Math.abs(m.b) > Math.abs(m.a);
        add('rough', { ...centre, w: n(sideways ? b.height * sy : b.width * sx), h: n(sideways ? b.width * sx : b.height * sy), rot: 0, color: fill });
      } else if (node.tagName === 'polygon') add('clash', { ...centre, r: n(Math.max(b.width * sx, b.height * sy) / 2) });
      else {
        const total = node.getTotalLength();
        const along = (t) => { const p = node.getPointAtLength(total * t); return at(p.x, p.y); };
        if (!fill) {
          const [s, mid, e, near] = [along(0), along(0.5), along(1), along(0.97)];
          const w = n(parseFloat(style.strokeWidth) * sx);
          const reach = Math.hypot(e.x - near.x, e.y - near.y) || 1;
          const type = toHex(style.stroke) === '#c4161c' ? 'move' : 'shoot';
          const over = type === 'move' ? w : w * 2.6; // the old arrowheads stick out past the end of the line
          const tip = { x: e.x + (e.x - near.x) / reach * over, y: e.y + (e.y - near.y) / reach * over };
          const [dx, dy] = [tip.x - s.x, tip.y - s.y];
          const bow = ((mid.y - (s.y + e.y) / 2) * dx - (mid.x - (s.x + e.x) / 2) * dy) / (dx * dx + dy * dy || 1);
          add(type, { x1: s.x, y1: s.y, x2: n(tip.x), y2: n(tip.y), bend: Math.round(bow * 1000) / 1000, w });
          continue;
        }
        const outline = Array.from({ length: 241 }, (_, i) => along(i / 240));
        if (node.id.startsWith('river')) { // turn the outline into a centre line and a width
          const rows = [0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = t * height;
            const xs = [...outline].sort((p, q) => Math.abs(p.y - y) - Math.abs(q.y - y)).slice(0, 14).map((p) => p.x);
            return { x: n((Math.min(...xs) + Math.max(...xs)) / 2), y: n(y + (t - 0.5) * 20), w: Math.max(...xs) - Math.min(...xs) };
          });
          add('river', { pts: rows.map(({ x, y }) => ({ x, y })), w: n(rows.reduce((s, r) => s + r.w, 0) / rows.length), color: fill });
        } else add('hill', { pts: simplify(outline, 1.2).slice(0, -1), straight: true, color: fill });
      }
    }

    for (const woods of forests.values()) {
      const { raw } = woods;
      const [l, r] = [Math.min(...raw.map((t) => t.x - t.r)), Math.max(...raw.map((t) => t.x + t.r))];
      const [t, b] = [Math.min(...raw.map((k) => k.y - k.r * 1.32)), Math.max(...raw.map((k) => k.y + k.r * 1.32))];
      Object.assign(woods, { x: n((l + r) / 2), y: n((t + b) / 2), w: n(r - l), h: n(b - t) });
      woods.trees = raw.map((k) => ({ x: (k.x - woods.x) / woods.w, y: (k.y - woods.y) / woods.h, r: k.r }));
      delete woods.raw;
    }

    // Spare arrows and the like were parked beside the table.
    map.items = map.items.filter((i) => { const p = i.pts?.[0] || i; const [x, y] = i.x1 === undefined ? [p.x, p.y] : [(i.x1 + i.x2) / 2, (i.y1 + i.y2) / 2]; return i.pts || (x > 0 && x < width && y > 0 && y < height); });

    // Give each label to the nearest unit or building, closest pairs first.
    const pairs = labels.flatMap((label) => map.items.filter((i) => i.type === (label.light ? 'building' : 'unit'))
      .map((item) => ({ label, item, d: Math.hypot(label.x - item.x, label.y - item.y) }))).sort((p, q) => p.d - q.d);
    for (const { label, item, d } of pairs) {
      if (label.used || item.label || d > 70) continue;
      label.used = true;
      item.label = label.label;
      if (item.type === 'unit') item.side = label.y < item.y ? 'top' : 'bottom';
    }
    const used = new Set(map.items.map((i) => i.army));
    map.armies = map.armies.filter((a) => used.has(a.id));
    if (!map.armies.length) map.armies = blankMap().armies;
    return map;
  } finally { svg.remove(); }
}
