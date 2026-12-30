// The map editor: a full-screen window with tools on the left, the table in the middle and settings on the right.
import { button, dialog, el, field } from './ui.js';
import { arrowControl, blankMap, drawItem, halfExtent, hillPoints, KINDS, LAYERS, layerItems, linePath, mapPng, mapSvg, newId, scatterTrees } from './mapdraw.js';
import { BRUSH_MAX, BRUSH_MIN, BRUSHES, brushButton, openSheet, PHOTO_TOOLS, photoSettings } from './photo.js';

export { blankMap, carryOn, importSvg, standing } from './mapdraw.js';

const PAD = 34; // room around the table for handles
const SIZES = [['Same as Battle Report 1', 1060, 800], ['6 × 4 table', 1200, 800], ['Square table', 800, 800], ['4 × 6 table (tall)', 800, 1200]];
const TERRAIN = ['woods', 'hill', 'river', 'road', 'bridge', 'building', 'field', 'rough', 'pond', 'wall'];
const ACTIONS = ['move', 'shoot', 'clash', 'objective', 'text'];
const HINTS = {
  box: 'Click the table to place it, or drag to set its size.', woods: 'Click for one tree, or drag for a whole wood.',
  dot: 'Click the table to place it.', area: 'Drag across the table to draw it.',
  line: 'Drag from one end to the other.', arrow: 'Drag from the start to the target.',
};
const isTerrain = (i) => KINDS[i.type].layer === 'terrain';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v) => Math.round(v * 10) / 10;

// Opens the editor on a copy of `source`. `onsave({map, svg, png})` stores it; the window stays open if that fails.
// Resolves with what onsave returned, or undefined if the map was not saved.
export const openMapEditor = (source, title, onsave) => open(structuredClone(source), title, onsave);

// The same window over a photo instead of a table, with marks and an eraser. See openSheet for what `photo` holds.
// `onsave` gets { marks, erased, picture }, where `picture` is the whole photo without marks.
export function openPhotoEditor(photo, title, onsave) {
  const sheet = openSheet(photo);
  return open(sheet.map, title, onsave, sheet).finally(sheet.close);
}

function open(map, title, onsave, sheet = null) {
  return new Promise((resolve) => {
    const s = { map, sheet, noun: sheet ? 'photo' : 'map', tool: null, sel: new Set(), drag: null, last: {}, history: [], at: -1, resolve, onsave };
    s.map.prev ||= {};
    build(s, title);
    commit(s);
    refresh(s);
    s.box.showModal();
    draw(s);
  });
}

/* ---------- window ---------- */

function build(s, title) {
  s.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.svg.setAttribute('class', 'table');
  s.palette = el('div', { class: 'palette' });
  s.panel = el('div', { class: 'panel' });
  s.hint = el('div', { class: 'hint' });
  s.undo = button('Undo', () => step(s, -1), { title: 'Ctrl+Z' });
  s.redo = button('Redo', () => step(s, 1), { title: 'Ctrl+Y' });
  s.save = button(`Save ${s.noun}`, () => finish(s), { class: 'btn is-primary' });
  s.lock = el('input', { type: 'checkbox', onchange: () => { s.map.lock = s.lock.checked; if (s.map.lock) selectOnly(s, selected(s).filter((i) => !isTerrain(i))); commit(s); refresh(s); } });
  s.arrows = el('input', { type: 'checkbox', onchange: () => {
    s.map.arrows = s.arrows.checked;
    if (s.map.arrows) s.map.items.filter((i) => i.type === 'unit').forEach((u) => trackArrow(s, u));
    commit(s); refresh(s);
  } });
  s.arrowsToggle = el('label', { class: 'check', title: 'Draws a red arrow from where each unit stood on the last map' }, s.arrows, 'Arrows follow moved units');
  s.box = el('dialog', { class: 'mapper', 'aria-label': title },
    el('div', { class: 'topbar' }, [el('span', { class: 'topbar-title' }, title), s.undo, s.redo,
      !s.sheet && el('label', { class: 'check', title: 'Stops you dragging the terrain by accident' }, s.lock, 'Lock terrain'), s.arrowsToggle,
      el('span', { class: 'spacer' }), button('Cancel', () => cancel(s)), s.save]),
    el('div', { class: 'mapper-body' }, s.palette, el('div', { class: 'stage' }, s.sheet?.view, s.svg, s.hint), s.panel));

  s.svg.addEventListener('pointerdown', (e) => pointerDown(s, e));
  s.svg.addEventListener('pointermove', (e) => pointerMove(s, e));
  s.svg.addEventListener('pointerup', (e) => pointerUp(s, e));
  s.svg.addEventListener('pointercancel', () => { if (s.drag) { s.drag = null; s.stroke = null; restore(s); } });
  s.svg.addEventListener('pointerleave', () => { if (s.hover) { s.hover = null; draw(s); } });
  s.svg.addEventListener('wheel', (e) => { if (!e.ctrlKey && e.deltaY && resizeBrush(s, e.deltaY < 0 ? 1 : -1)) e.preventDefault(); }, { passive: false });
  s.svg.addEventListener('dblclick', (e) => doubleClick(s, e));
  s.box.addEventListener('cancel', (e) => e.preventDefault()); // Escape deselects instead of closing
  // Clicking the table leaves nothing focused, and key presses then miss this window, so listen to the whole page.
  s.onkey = (e) => { if ([...document.querySelectorAll('dialog[open]')].at(-1) === s.box) keyDown(s, e); };
  s.onresize = () => draw(s);
  s.onunload = (e) => { if (dirty(s)) e.preventDefault(); };
  window.addEventListener('keydown', s.onkey);
  window.addEventListener('resize', s.onresize);
  window.addEventListener('beforeunload', s.onunload);
  document.body.append(s.box);
}

function close(s, value) {
  window.removeEventListener('keydown', s.onkey);
  window.removeEventListener('resize', s.onresize);
  s.endPlacing?.();
  window.removeEventListener('beforeunload', s.onunload);
  s.box.close();
  s.box.remove();
  s.resolve(value);
}

const dirty = (s) => JSON.stringify(s.map) !== s.history[0];

async function cancel(s) {
  if (dirty(s)) {
    const sure = await dialog('Close without saving?', (done) => [el('p', {}, `Your changes to this ${s.noun} will be lost.`),
      el('div', { class: 'dialog-actions' }, button('Keep editing', () => done(false)), button('Close without saving', () => done(true), { class: 'btn is-primary' }))]);
    if (!sure) return;
  }
  close(s);
}

async function finish(s) {
  if (s.sheet?.busy) return;
  s.save.disabled = true;
  s.save.textContent = 'Saving…';
  try {
    if (s.sheet) { close(s, await s.onsave({ marks: s.sheet.marks(s.map), erased: s.map.clean > 0, picture: s.sheet.picture })); return; }
    const svg = mapSvg(s.map);
    close(s, await s.onsave({ map: s.map, svg, png: await mapPng(s.map, svg) }));
  } catch (err) {
    s.save.disabled = false;
    s.save.textContent = `Save ${s.noun}`;
    s.hint.textContent = `The ${s.noun} was not saved. ${err.message}`;
    s.hint.classList.add('is-error');
  }
}

/* ---------- history ---------- */

function commit(s) {
  const now = JSON.stringify(s.map);
  if (now === s.history[s.at]) return;
  s.history.splice(s.at + 1, Infinity, now);
  s.at++;
  s.undo.disabled = s.at <= 0;
  s.redo.disabled = true;
}

function restore(s) {
  s.map = JSON.parse(s.history[s.at]);
  s.sheet?.show(s.map.clean);
  s.sel = new Set([...s.sel].filter((id) => s.map.items.some((i) => i.id === id)));
  s.undo.disabled = s.at <= 0;
  s.redo.disabled = s.at >= s.history.length - 1;
  refresh(s);
}

function step(s, by) {
  if (s.history[s.at + by] === undefined || s.sheet?.busy) return;
  s.at += by;
  restore(s);
}

/* ---------- items ---------- */

const selected = (s) => s.map.items.filter((i) => s.sel.has(i.id));
const find = (s, id) => s.map.items.find((i) => i.id === id);
function selectOnly(s, items) { s.sel = new Set(items.map((i) => i.id)); }

// Puts `item` where `from` was, shifted by dx, dy.
function shiftItem(item, from, dx, dy) {
  if (item.pts) item.pts = from.pts.map((p) => ({ x: round(p.x + dx), y: round(p.y + dy) }));
  else if (item.x1 !== undefined) Object.assign(item, { x1: round(from.x1 + dx), y1: round(from.y1 + dy), x2: round(from.x2 + dx), y2: round(from.y2 + dy) });
  else Object.assign(item, { x: round(from.x + dx), y: round(from.y + dy) });
}

// Keeps a unit's red arrow running from where it stood on the last map to where it stands now.
function trackArrow(s, unit) {
  const from = s.map.prev[unit.id];
  if (!s.map.arrows || !from) return;
  const old = s.map.items.find((i) => i.type === 'move' && i.unit === unit.id);
  if (old?.manual) return;
  const len = Math.hypot(unit.x - from.x, unit.y - from.y);
  const [dx, dy] = len ? [(unit.x - from.x) / len, (unit.y - from.y) / len] : [0, 0];
  const e = halfExtent(unit);
  const lines = unit.label ? unit.label.split('\n').length : 0;
  const label = lines && ((unit.side !== 'bottom' && dy > 0.5) || (unit.side === 'bottom' && dy < -0.5)) && !['left', 'right'].includes(unit.side) ? 6 + lines * 14 : 0;
  const gap = Math.min(e.x / (Math.abs(dx) || 1e-6), e.y / (Math.abs(dy) || 1e-6)) + 7 + label;
  if (len - gap < 28) { // too short to show
    if (old) s.map.items.splice(s.map.items.indexOf(old), 1);
    return;
  }
  const ends = { x1: from.x, y1: from.y, x2: round(unit.x - dx * gap), y2: round(unit.y - dy * gap) };
  if (old) Object.assign(old, ends);
  else s.map.items.push({ id: newId(), type: 'move', unit: unit.id, bend: 0.06, w: 9, ...ends });
}

function removeSelected(s) {
  if (!s.sel.size) return;
  s.map.items = s.map.items.filter((i) => !s.sel.has(i.id) && !s.sel.has(i.unit));
  s.sel.clear();
  commit(s); refresh(s);
}

function duplicate(s) {
  const copies = selected(s).map((i) => {
    const copy = structuredClone(i);
    copy.id = newId();
    delete copy.unit;
    shiftItem(copy, i, 24, 24);
    return copy;
  });
  s.map.items.push(...copies);
  selectOnly(s, copies);
  commit(s); refresh(s);
}

function reorder(s, front) {
  const items = selected(s);
  const rest = s.map.items.filter((i) => !s.sel.has(i.id));
  s.map.items = front ? [...rest, ...items] : [...items, ...rest];
  commit(s); draw(s);
}

/* ---------- drawing the table ---------- */

const pointsOf = (i) => i.pts || [{ x: i.x1, y: i.y1 }, { x: i.x2, y: i.y2 }];

function boundsOf(i) {
  if (KINDS[i.type].shape === 'box') { const e = halfExtent(i); return { l: i.x - e.x, r: i.x + e.x, t: i.y - e.y, b: i.y + e.y }; }
  if (i.r) return { l: i.x - i.r, r: i.x + i.r, t: i.y - i.r, b: i.y + i.r };
  const [xs, ys] = [pointsOf(i).map((p) => p.x), pointsOf(i).map((p) => p.y)];
  return { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys) };
}

// Thin things get a wide invisible band so they are easy to click.
function grabArea(i) {
  const { shape } = KINDS[i.type];
  if (shape === 'arrow') {
    const c = arrowControl(i);
    return `<path d="M${i.x1},${i.y1} Q${c.x},${c.y} ${i.x2},${i.y2}" class="grab" stroke-width="${Math.max(18, i.w)}"/>`;
  }
  if (i.type === 'ring') return `<ellipse cx="${i.x}" cy="${i.y}" rx="${i.w / 2}" ry="${i.h / 2}" transform="rotate(${i.rot || 0} ${i.x} ${i.y})" class="grab" stroke-width="18"/>`;
  return shape === 'line' ? `<path d="${linePath(i)}" class="grab" stroke-width="${Math.max(18, i.w)}"/>` : '';
}

function draw(s) {
  const { map, svg } = s;
  svg.setAttribute('viewBox', `${-PAD} ${-PAD} ${map.width + PAD * 2} ${map.height + PAD * 2}`);
  const place = svg.getScreenCTM();
  const k = 1 / (place?.a || 1); // one screen pixel, in map units
  if (s.sheet && place) { // keep the photo exactly behind the drawing
    const stage = svg.parentNode.getBoundingClientRect();
    Object.assign(s.sheet.view.style, { left: `${place.e - stage.left}px`, top: `${place.f - stage.top}px`, width: `${map.width / k}px`, height: `${map.height / k}px` });
  }
  const ghosts = map.items.filter((i) => i.type === 'unit' && map.prev[i.id] && Math.hypot(map.prev[i.id].x - i.x, map.prev[i.id].y - i.y) > 6)
    .map((i) => { const p = { w: i.w, h: i.h, rot: i.rot || 0, ...map.prev[i.id] }; return `<rect class="ghost" x="${p.x - p.w / 2}" y="${p.y - p.h / 2}" width="${p.w}" height="${p.h}" rx="3" transform="rotate(${p.rot} ${p.x} ${p.y})"/>`; }).join('');
  svg.innerHTML = `<defs><clipPath id="table-edge"><rect width="${map.width}" height="${map.height}"/></clipPath></defs>
    <rect class="ground" width="${map.width}" height="${map.height}" fill="${s.sheet ? 'transparent' : map.ground}"/>
    <g clip-path="url(#table-edge)">${LAYERS.map((layer) => (layer === 'units' ? ghosts : '')
      + `<g class="layer${layer === 'terrain' && map.lock ? ' is-locked' : ''}">${layerItems(map, layer).map((i) => `<g class="item" data-id="${i.id}">${drawItem(i, map)}${grabArea(i)}</g>`).join('')}</g>`).join('')}</g>
    ${overlay(s, k)}`;
  svg.classList.toggle('is-placing', !!s.tool);
}

function overlay(s, k) {
  const items = selected(s);
  const line = `stroke-width="${1.5 * k}" stroke-dasharray="${5 * k} ${3 * k}"`;
  const knob = (x, y, attrs, cls = '') => `<circle class="knob ${cls}" cx="${x}" cy="${y}" r="${6 * k}" stroke-width="${1.5 * k}" ${attrs}/>`;
  let out = '';
  for (const i of items) {
    if (KINDS[i.type].shape === 'box') out += `<rect class="outline-box" ${line} x="${i.x - i.w / 2}" y="${i.y - i.h / 2}" width="${i.w}" height="${i.h}" transform="rotate(${i.rot || 0} ${i.x} ${i.y})"/>`;
    else if (items.length > 1 || i.r) { const b = boundsOf(i); out += `<rect class="outline-box" ${line} x="${b.l}" y="${b.t}" width="${b.r - b.l}" height="${b.b - b.t}"/>`; }
  }
  if (items.length === 1) {
    const [i] = items;
    const { shape } = KINDS[i.type];
    if (shape === 'box') {
      const a = (i.rot || 0) * Math.PI / 180;
      const spin = (x, y) => [i.x + x * Math.cos(a) - y * Math.sin(a), i.y + x * Math.sin(a) + y * Math.cos(a)];
      for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out += knob(...spin(cx * i.w / 2, cy * i.h / 2), `data-corner="${cx},${cy}"`);
      if (i.type !== 'woods') {
        const [x1, y1] = spin(0, i.h / 2);
        const [x2, y2] = spin(0, i.h / 2 + 24 * k);
        out += `<line class="outline-box" stroke-width="${1.5 * k}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>${knob(x2, y2, 'data-spin="1"', 'is-spin')}`;
      }
    } else if (shape === 'arrow') {
      const c = arrowControl(i);
      out += knob(i.x1, i.y1, 'data-end="1"') + knob(i.x2, i.y2, 'data-end="2"') + knob((i.x1 + i.x2) / 4 + c.x / 2, (i.y1 + i.y2) / 4 + c.y / 2, 'data-bend="1"', 'is-spin');
    } else if (i.pts) out += `<path class="outline-box" ${line} d="${linePath(i, shape === 'area')}"/>${i.pts.map((p, n) => knob(p.x, p.y, `data-point="${n}"`)).join('')}`;
    else out += knob(i.x + i.r * 0.71, i.y + i.r * 0.71, 'data-size="1"');
  }
  const d = s.drag;
  if (s.stroke && s.tool?.type === 'pick') out += `<polygon class="loop" points="${s.stroke.pts.map((p) => `${p.x},${p.y}`).join(' ')}" stroke-width="${2 * k}" stroke-dasharray="${6 * k} ${4 * k}"/>`;
  else if (s.stroke) out += `<polyline class="stroke" points="${s.stroke.pts.concat(s.stroke.pts[0] === s.stroke.pts.at(-1) ? s.stroke.pts : []).map((p) => `${p.x},${p.y}`).join(' ')}" stroke-width="${s.stroke.r * 2}"/>`;
  if (s.hover && s.tool?.brush && s.tool.type !== 'pick' && !s.sheet.busy) out += `<circle class="brush" cx="${s.hover.x}" cy="${s.hover.y}" r="${s.sheet.brush}" stroke-width="${1.5 * k}"/>`;
  if (d?.kind === 'marquee' || (d?.kind === 'new' && d.box)) {
    out += `<rect class="marquee" ${line} x="${Math.min(d.from.x, d.to.x)}" y="${Math.min(d.from.y, d.to.y)}" width="${Math.abs(d.to.x - d.from.x)}" height="${Math.abs(d.to.y - d.from.y)}"/>`;
  }
  return `<g class="overlay">${out}</g>`;
}

function refresh(s) {
  s.lock.checked = s.map.lock;
  s.arrows.checked = s.map.arrows;
  s.arrowsToggle.hidden = !Object.keys(s.map.prev).length;
  drawPalette(s);
  drawPanel(s);
  drawHint(s);
  draw(s);
}

function drawHint(s) {
  s.hint.classList.remove('is-error');
  if (s.tool?.brush) { s.hint.textContent = `${BRUSHES[s.tool.type].name}: ${BRUSHES[s.tool.type].hint} Press Esc when you are done.`; return; }
  if (s.sheet && !s.tool) { s.hint.textContent = 'Drag marks from the left onto the photo, or pick an eraser. Del removes what is selected. Ctrl+Z undoes.'; return; }
  s.hint.textContent = s.tool ? `${KINDS[s.tool.type].name}: ${HINTS[s.tool.type] || HINTS[KINDS[s.tool.type].shape]} Hold Shift to place more than one.`
    : s.map.items.length ? 'Drag things from the left onto the table. Drag across empty ground to select several. Del removes what is selected. Ctrl+Z undoes.' : 'Drag something from the left onto the table.';
}

/* ---------- tools on the left ---------- */

function setTool(s, tool) {
  s.tool = s.tool && s.tool.type === tool.type && s.tool.army === tool.army ? null : tool;
  s.sel.clear();
  if (s.tool && KINDS[tool.type]?.layer === 'terrain') s.map.lock = false; // new terrain has to be movable
  refresh(s);
}

const SAMPLES = {
  woods: { w: 60, h: 44, trees: [{ x: -0.25, y: -0.1, r: 11 }, { x: 0.25, y: -0.12, r: 10 }, { x: 0.02, y: 0.15, r: 12 }] },
  hill: { pts: hillPoints(0, 0, 58, 36) }, river: { pts: [{ x: -34, y: 10 }, { x: -10, y: -5 }, { x: 10, y: 5 }, { x: 34, y: -10 }], w: 15 },
  road: { pts: [{ x: -34, y: 10 }, { x: 0, y: 3 }, { x: 34, y: -10 }], w: 11 }, wall: { pts: [{ x: -26, y: 6 }, { x: 0, y: -4 }, { x: 26, y: 2 }], w: 6 },
  bridge: { w: 44, h: 24 }, building: { w: 32, h: 32 }, field: { w: 50, h: 32 }, rough: { w: 50, h: 30 }, pond: { w: 50, h: 30 },
  move: { x1: -26, y1: 8, x2: 28, y2: -4, bend: 0.12, w: 7 }, shoot: { x1: -28, y1: 0, x2: 28, y2: 0, bend: 0, w: 5 },
  charge: { x1: -28, y1: 9, x2: 29, y2: -4, bend: 0.12, w: 10 }, magic: { x1: -29, y1: 5, x2: 29, y2: -2, bend: 0, w: 4 }, rout: { x1: -29, y1: 3, x2: 29, y2: 0, bend: 0, w: 4 },
  swords: { r: 17 }, strike: { r: 17 }, skull: { r: 16 }, dead: { r: 18 }, flag: { r: 17 }, shield: { r: 16 }, ring: { w: 50, h: 28 }, number: { r: 15, label: '1' },
  clash: { r: 19 }, objective: { r: 13 }, text: { r: 20, label: 'Abc' },
};

function toolButton(s, type) {
  const icon = el('span', { class: 'tool-icon' });
  icon.innerHTML = `<svg viewBox="-34 -24 68 48" aria-hidden="true"><rect x="-34" y="-24" width="68" height="48" fill="${s.map.ground}"/>${drawItem({ type, x: 0, y: 0, ...SAMPLES[type] }, s.map)}</svg>`;
  return el('button', { type: 'button', class: 'tool', 'aria-pressed': String(s.tool?.type === type), onpointerdown: (e) => startPlacing(s, e, { type }), onclick: () => setTool(s, { type }) }, icon, KINDS[type].name);
}

function drawPalette(s) {
  const top = s.palette.scrollTop;
  if (s.sheet) {
    s.palette.replaceChildren(el('div', { class: 'group-title' }, 'Erase'),
      el('div', { class: 'tools-grid' }, Object.keys(BRUSHES).map((type) => brushButton(type, s.tool?.type === type, () => setTool(s, { type, brush: true })))),
      ...PHOTO_TOOLS.flatMap(([title, types]) => [el('div', { class: 'group-title' }, title), el('div', { class: 'tools-grid' }, types.map((t) => toolButton(s, t)))]));
    s.palette.scrollTop = top;
    return;
  }
  s.palette.replaceChildren(
    el('div', { class: 'group-title' }, 'Units'),
    el('div', { class: 'armies' }, s.map.armies.map((a) => {
      const swatch = el('span', { class: 'swatch' });
      swatch.style.background = a.color;
      return el('button', { type: 'button', class: 'tool is-army', 'aria-pressed': String(s.tool?.type === 'unit' && s.tool.army === a.id), onpointerdown: (e) => startPlacing(s, e, { type: 'unit', army: a.id }), onclick: () => setTool(s, { type: 'unit', army: a.id }) }, swatch, a.name || 'Unnamed army');
    })),
    el('div', { class: 'army-buttons' }, button('+ New army', () => addArmy(s)),
      button('Edit', () => { s.tool = null; s.sel.clear(); refresh(s); s.panel.querySelector('.army input[type="text"]').focus(); }, { title: 'Rename, recolour or remove armies' })),
    el('div', { class: 'group-title' }, 'Action'), el('div', { class: 'tools-grid' }, ACTIONS.map((t) => toolButton(s, t))),
    el('div', { class: 'group-title' }, 'Terrain'), el('div', { class: 'tools-grid' }, TERRAIN.map((t) => toolButton(s, t))));
  s.palette.scrollTop = top;
}

/* ---------- dragging from the tools onto the table ---------- */

// The item to drop at `at`, centred on the mouse.
function itemAt(s, tool, at) {
  const item = makeItem(s, { from: at, to: at, moved: false }, tool);
  if (item.type === 'woods') Object.assign(item, { w: 130, h: 100, trees: scatterTrees(130, 100) }); // a whole wood, like its icon
  if (KINDS[item.type].shape === 'arrow') shiftItem(item, structuredClone(item), 0, (item.y1 - item.y2) / 2);
  return item;
}

function startPlacing(s, e, tool) {
  if (e.button !== 0 || s.drag) return;
  const start = { x: e.clientX, y: e.clientY };
  const icon = (e.currentTarget.querySelector('.tool-icon') || e.currentTarget.querySelector('.swatch')).cloneNode(true);
  let from = null; // the item as first made, and where the mouse was then
  const take = () => { if (s.drag?.item) s.map.items = s.map.items.filter((i) => i.id !== s.drag.item.id); if (s.drag) s.drag.item = null; };
  const move = (ev) => {
    if (!s.drag) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
      s.drag = { kind: 'place' };
      s.tool = null;
      s.sel.clear();
      icon.classList.add('carried');
      s.box.append(icon);
    }
    if (s.drag.kind !== 'place') return;
    const at = toMap(s, ev, false);
    const over = at.x >= 0 && at.y >= 0 && at.x <= s.map.width && at.y <= s.map.height;
    icon.hidden = over;
    icon.style.left = `${ev.clientX}px`;
    icon.style.top = `${ev.clientY}px`;
    take();
    if (over) {
      from ||= { at, item: itemAt(s, tool, at) };
      // Rivers and roads run from edge to edge, so they are made afresh rather than moved.
      const across = ['river', 'road'].includes(tool.type);
      const item = across ? { ...itemAt(s, tool, at), id: from.item.id } : structuredClone(from.item);
      if (!across) shiftItem(item, from.item, at.x - from.at.x, at.y - from.at.y);
      if (item.type === 'unit') item.side = item.y > s.map.height / 2 ? 'bottom' : 'top';
      s.drag.item = item;
      s.map.items.push(item);
    }
    draw(s);
  };
  const end = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    icon.remove();
    s.endPlacing = null;
  };
  const stop = () => {
    end();
    if (s.drag?.kind !== 'place') return;
    s.drag = null;
    restore(s);
  };
  const up = () => {
    const item = s.drag?.kind === 'place' && s.drag.item;
    if (!item) { stop(); return; }
    end();
    s.drag = null;
    if (isTerrain(item)) s.map.lock = false; // new terrain has to be movable
    selectOnly(s, [item]);
    commit(s); refresh(s);
    focusName(s);
  };
  s.endPlacing = stop;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', stop);
}

const ARMY_COLORS = ['#d98e04', '#159a9c', '#d1569b', '#555555', '#c4161c', '#f2ead0', '#1f2a5c', '#8fbf3f'];

// Asks for a name and colour, then leaves the new army picked so its first unit can be placed.
async function addArmy(s) {
  const used = s.map.armies.map((a) => a.color);
  const fallback = `Army ${s.map.armies.length + 1}`;
  const name = el('input', { type: 'text', placeholder: 'Dwarfs', autofocus: true });
  const color = el('input', { type: 'color' });
  color.value = ARMY_COLORS.find((c) => !used.includes(c)) || '#888888';
  const ok = await dialog('New army', (done) => el('form', { onsubmit: (e) => { e.preventDefault(); done(true); } },
    field('Name', name), field('Colour', color),
    el('div', { class: 'dialog-actions' }, button('Cancel', () => done(false)), el('button', { type: 'submit', class: 'btn is-primary' }, 'Add army'))));
  if (!ok) return;
  const army = { id: newId(), name: name.value.trim() || fallback, color: color.value };
  s.map.armies.push(army);
  commit(s);
  s.tool = null;
  setTool(s, { type: 'unit', army: army.id });
}

/* ---------- settings on the right ---------- */

function drawPanel(s) {
  const items = selected(s);
  s.panel.replaceChildren(...(items.length === 0 ? (s.sheet ? photoSettings(s.sheet, s.tool, () => draw(s)) : mapSettings(s)) : items.length === 1 ? itemSettings(s, items[0]) : [el('div', { class: 'group-title' }, `${items.length} things selected`)]));
  if (!items.length) return;
  s.panel.append(el('div', { class: 'panel-actions' }, button('Duplicate', () => duplicate(s), { title: 'Ctrl+D' }),
    button('Bring to front', () => reorder(s, true)), button('Send to back', () => reorder(s, false)), button('Delete', () => removeSelected(s), { title: 'Delete key' })));
}

// An input that redraws the map as it changes and records one undo step when it is done.
// The item is looked up by id each time, because undo replaces the objects.
function control(s, id, props, apply, tag = 'input') {
  const value = (node) => (['range', 'number'].includes(props.type) ? Number(node.value) : node.value);
  const node = el(tag, { ...props, value: undefined });
  node.value = props.value;
  node.addEventListener('input', () => {
    if (props.type === 'number' && (node.value === '' || !node.validity.valid)) return;
    const item = id ? find(s, id) : s.map;
    if (!item) return;
    apply(item, value(node));
    draw(s);
  });
  node.addEventListener('change', () => commit(s));
  return node;
}

function itemSettings(s, i) {
  const kind = KINDS[i.type];
  const out = [el('div', { class: 'group-title' }, kind.name)];
  const number = (label, key, min, max) => field(label, control(s, i.id, { type: 'number', min: String(min), max: String(max), step: 'any', value: String(Math.round(i[key])) }, (o, v) => { o[key] = v; if (o.type === 'unit') s.last.unit = { w: o.w, h: o.h }; }));
  const range = (label, key, min, max, step = 1, after = () => {}) => field(label, control(s, i.id, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(i[key] || 0) }, (o, v) => { o[key] = v; after(o); }));

  if (['unit', 'building', 'text', 'number'].includes(i.type)) {
    out.push(field({ text: 'Text', number: 'Number' }[i.type] || 'Name', control(s, i.id, { rows: '2', class: 'name-input', value: i.label || '' }, (o, v) => { o.label = v.replace(/\s+$/, ''); trackArrow(s, o); }, 'textarea'), i.type !== 'number' && 'Press Enter for a second line.'));
  }
  if (i.type === 'unit') {
    out.push(field('Army', control(s, i.id, { value: i.army }, (o, v) => { o.army = v; }, 'select')));
    const select = out.at(-1).querySelector('select');
    select.append(...s.map.armies.map((a) => el('option', { value: a.id }, a.name || 'Unnamed army')));
    select.value = i.army;
    out.push(el('div', { class: 'field' }, el('span', { class: 'field-label' }, 'Name goes'), el('div', { class: 'segments' }, [['top', 'Above'], ['bottom', 'Below'], ['left', 'Left'], ['right', 'Right']].map(([side, label]) =>
      button(label, () => { const o = find(s, i.id); o.side = side; trackArrow(s, o); commit(s); drawPanel(s); draw(s); }, { 'aria-pressed': String((i.side || 'top') === side) })))));
  }
  if (kind.shape === 'box') {
    out.push(el('div', { class: 'pair' }, number('Width', 'w', 8, 1200), number('Depth', 'h', 8, 1200)));
    if (i.type !== 'woods') out.push(range('Turn', 'rot', -180, 180));
  }
  if (i.type === 'woods') out.push(button('Scatter the trees again', () => { const o = find(s, i.id); o.trees = scatterTrees(o.w, o.h); commit(s); draw(s); }));
  if (kind.shape === 'line') out.push(range('Width', 'w', 3, 120));
  if (kind.shape === 'arrow') out.push(range('Thickness', 'w', 3, 18), range('Curve', 'bend', -0.5, 0.5, 0.01));
  if (kind.shape === 'dot') out.push(range('Size', 'r', 8, 70));
  if (i.pts) out.push(el('p', { class: 'note' }, 'Drag the dots to reshape it. Double-click the shape to add a dot, or double-click a dot to remove it.'));
  if ((kind.color && !['objective'].includes(i.type)) || (s.sheet && i.type === 'text')) out.push(field('Colour', control(s, i.id, { type: 'color', value: i.color || kind.color || '#000000' }, (o, v) => { o.color = v; })));
  return out;
}

function mapSettings(s) {
  const { map } = s;
  const size = el('select', { onchange: () => resize(s, SIZES[size.value]) }, SIZES.map(([name], n) => el('option', { value: String(n) }, name)));
  const current = SIZES.findIndex(([, w, h]) => w === map.width && h === map.height);
  size.value = String(current);
  return [
    el('div', { class: 'group-title' }, 'Table'),
    field('Shape', size),
    field('Ground', control(s, null, { type: 'color', value: map.ground }, (m, v) => { m.ground = v; })),
    el('div', { class: 'group-title' }, 'Armies'),
    ...map.armies.map((a) => {
      const army = (m) => m.armies.find((x) => x.id === a.id);
      const inUse = map.items.some((i) => i.army === a.id);
      const name = control(s, null, { type: 'text', value: a.name, 'aria-label': 'Army name' }, (m, v) => { army(m).name = v; });
      const color = control(s, null, { type: 'color', value: a.color, 'aria-label': 'Army colour' }, (m, v) => { army(m).color = v; });
      for (const node of [name, color]) node.addEventListener('change', () => drawPalette(s));
      return el('div', { class: 'army' }, color, name,
        button('×', () => { map.armies.splice(map.armies.indexOf(a), 1); commit(s); refresh(s); }, { 'aria-label': `Remove ${a.name}`, disabled: inUse || map.armies.length < 2, title: inUse ? 'This army still has units on the table' : 'Remove' }));
    }),
    button('+ New army', () => addArmy(s)),
  ];
}

// Changing the table's shape keeps everything in the same relative place.
function resize(s, [, w, h]) {
  const { map } = s;
  const [fx, fy] = [w / map.width, h / map.height];
  const move = (p) => { p.x = round(p.x * fx); p.y = round(p.y * fy); };
  for (const i of map.items) {
    if (i.pts) i.pts.forEach(move);
    else if (i.x1 !== undefined) Object.assign(i, { x1: round(i.x1 * fx), y1: round(i.y1 * fy), x2: round(i.x2 * fx), y2: round(i.y2 * fy) });
    else move(i);
  }
  Object.values(map.prev).forEach(move);
  Object.assign(map, { width: w, height: h });
  commit(s); refresh(s);
}

/* ---------- mouse and touch ---------- */

function toMap(s, e, inside = true) {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(s.svg.getScreenCTM().inverse());
  return inside ? { x: clamp(p.x, 0, s.map.width), y: clamp(p.y, 0, s.map.height) } : { x: p.x, y: p.y };
}

function pointerDown(s, e) {
  if (e.button !== 0 || s.drag) return;
  e.preventDefault();
  document.activeElement?.blur(); // finishes any typing in the panel first
  s.svg.setPointerCapture(e.pointerId);
  const from = toMap(s, e);
  const base = { from, to: from, start: { x: e.clientX, y: e.clientY }, moved: false };
  if (s.tool?.brush) { startStroke(s, from, e); return; }
  if (s.tool) { s.drag = { ...base, kind: 'new', keep: e.shiftKey }; return; }

  const knob = e.target.closest('.knob');
  if (knob) {
    const [item] = selected(s);
    s.drag = { ...base, kind: 'knob', knob: { ...knob.dataset }, id: item.id, was: structuredClone(item) };
    return;
  }
  const item = find(s, e.target.closest('.item')?.dataset.id);
  if (!item) {
    s.drag = { ...base, kind: 'marquee', keep: e.shiftKey ? [...s.sel] : [] };
    if (!e.shiftKey) s.sel.clear();
    drawPanel(s); draw(s);
    return;
  }
  if (e.shiftKey) { if (!s.sel.delete(item.id)) s.sel.add(item.id); } else if (!s.sel.has(item.id)) selectOnly(s, [item]);
  s.drag = { ...base, kind: 'move', was: structuredClone(selected(s)) };
  drawPanel(s); draw(s);
}

/* ---------- erasing from a photo ---------- */

function startStroke(s, from, e) {
  if (s.sheet.busy) return;
  s.stroke = { pts: [from], r: s.tool.type === 'pick' ? 0 : s.sheet.brush };
  s.drag = { kind: 'brush', start: { x: e.clientX, y: e.clientY }, far: 0 };
  draw(s);
}

// Makes the brush a step bigger (1) or smaller (-1). Returns false if no brush is in use.
function resizeBrush(s, way) {
  if (!s.tool?.brush || s.tool.type === 'pick') return false;
  if (s.stroke) return true; // not halfway through a stroke
  const by = Math.max(1, Math.round(s.sheet.brush * 0.12));
  s.sheet.brush = clamp(s.sheet.brush + way * by, BRUSH_MIN, BRUSH_MAX);
  drawPanel(s);
  draw(s);
  return true;
}

async function endStroke(s) {
  const { stroke, tool } = s;
  const loop = tool?.type === 'pick' && s.drag.far >= 8; // a shaky click is still a click
  s.drag = null;
  if (!tool?.brush) { s.stroke = null; draw(s); return; }
  let state = null;
  let trouble = '';
  try {
    if (tool.type === 'back') state = s.sheet.putBack(stroke);
    else {
      s.hint.textContent = 'Growing the ground back…';
      s.box.classList.add('is-busy');
      state = await s.sheet.erase(tool.type === 'pick' && !loop ? { click: stroke.pts[0] } : { stroke, loop });
      if (!state && tool.type === 'pick') trouble = 'It is not clear what to erase there. Draw a line round it instead.';
    }
  } catch (err) { trouble = err.message; }
  s.box.classList.remove('is-busy');
  s.stroke = null;
  if (!s.box.open) return; // closed while it was working
  if (state) { s.map.clean = state; commit(s); }
  drawHint(s);
  if (trouble) { s.hint.textContent = trouble; s.hint.classList.add('is-error'); }
  draw(s);
}

function pointerMove(s, e) {
  const d = s.drag;
  if (s.tool?.brush && (!d || d.kind === 'brush')) {
    s.hover = toMap(s, e, false);
    if (d) { s.stroke.pts.push(toMap(s, e, false)); d.far = Math.max(d.far, Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y)); }
    draw(s);
    return;
  }
  if (!d || d.kind === 'place') return;
  d.to = toMap(s, e);
  if (!d.moved && Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) < 4) return;
  d.moved = true;
  const [dx, dy] = [d.to.x - d.from.x, d.to.y - d.from.y];

  if (d.kind === 'move') {
    for (const was of d.was) {
      const item = find(s, was.id);
      shiftItem(item, was, dx, dy);
      if (item.type === 'move' && item.unit && !d.was.some((w) => w.id === item.unit)) item.manual = true;
    }
    for (const was of d.was) if (was.type === 'unit') trackArrow(s, find(s, was.id));
  } else if (d.kind === 'marquee') {
    const [l, r, t, b] = [Math.min(d.from.x, d.to.x), Math.max(d.from.x, d.to.x), Math.min(d.from.y, d.to.y), Math.max(d.from.y, d.to.y)];
    const inside = s.map.items.filter((i) => {
      if (s.map.lock && isTerrain(i)) return false;
      const q = boundsOf(i);
      // Units count as soon as they are touched; big terrain has to be surrounded.
      return i.type === 'unit' ? q.l < r && q.r > l && q.t < b && q.b > t : q.l >= l && q.r <= r && q.t >= t && q.b <= b;
    });
    s.sel = new Set([...d.keep, ...inside.map((i) => i.id)]);
  } else if (d.kind === 'knob') dragKnob(s, d, e.shiftKey);
  else if (d.kind === 'new') {
    const { shape } = KINDS[s.tool.type];
    d.box = shape === 'box' || shape === 'area';
    if (shape === 'line' || shape === 'arrow') { // show it while it is being drawn
      if (d.preview) s.map.items.pop();
      s.map.items.push(makeItem(s, d));
      d.preview = true;
    }
  }
  draw(s);
}

function dragKnob(s, d, snap) {
  const item = find(s, d.id);
  const { was, to } = d;
  if (d.knob.corner) {
    const [cx, cy] = d.knob.corner.split(',').map(Number);
    const a = (was.rot || 0) * Math.PI / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const fixed = { x: was.x - cx * was.w / 2 * cos + cy * was.h / 2 * sin, y: was.y - cx * was.w / 2 * sin - cy * was.h / 2 * cos };
    const w = Math.max(10, cx * ((to.x - fixed.x) * cos + (to.y - fixed.y) * sin));
    const h = Math.max(10, cy * (-(to.x - fixed.x) * sin + (to.y - fixed.y) * cos));
    Object.assign(item, { w: round(w), h: round(h), x: round(fixed.x + cx * w / 2 * cos - cy * h / 2 * sin), y: round(fixed.y + cx * w / 2 * sin + cy * h / 2 * cos) });
    if (item.type === 'unit') { s.last.unit = { w: item.w, h: item.h }; trackArrow(s, item); }
  } else if (d.knob.spin) {
    let deg = Math.atan2(to.y - was.y, to.x - was.x) * 180 / Math.PI - 90;
    deg = ((deg + 540) % 360) - 180;
    const grid = snap ? 15 : 1;
    item.rot = Math.round(deg / grid) * grid;
    if (Math.abs(item.rot) <= 2) item.rot = 0;
    if (item.type === 'unit') trackArrow(s, item);
  } else if (d.knob.end) {
    Object.assign(item, { [`x${d.knob.end}`]: round(to.x), [`y${d.knob.end}`]: round(to.y) });
    if (item.unit) item.manual = true;
  } else if (d.knob.bend) {
    const [dx, dy] = [was.x2 - was.x1, was.y2 - was.y1];
    const len2 = dx * dx + dy * dy || 1;
    const bend = ((to.y - (was.y1 + was.y2) / 2) * dx - (to.x - (was.x1 + was.x2) / 2) * dy) / len2;
    item.bend = Math.abs(bend) < 0.015 ? 0 : Math.round(clamp(bend, -0.5, 0.5) * 1000) / 1000;
  } else if (d.knob.point) item.pts[Number(d.knob.point)] = { x: round(to.x), y: round(to.y) };
  else if (d.knob.size) item.r = round(clamp(Math.hypot(to.x - was.x, to.y - was.y), 8, 70));
}

// Builds the item for the current tool from a click (d.moved is false) or a drag.
function makeItem(s, d, { type, army } = s.tool) {
  const kind = KINDS[type];
  const { map } = s;
  const item = { id: newId(), type };
  const { from, to } = d;
  const mid = { x: round((from.x + to.x) / 2), y: round((from.y + to.y) / 2) };
  const [w, h] = [Math.abs(to.x - from.x), Math.abs(to.y - from.y)];
  switch (kind.shape) {
    case 'box':
      Object.assign(item, d.moved && w > 9 && h > 9 ? { ...mid, w: round(w), h: round(h) } : { x: round(from.x), y: round(from.y), w: kind.w, h: kind.h, ...(type === 'unit' ? s.last.unit : {}) });
      if (type !== 'woods') item.rot = 0;
      if (type === 'unit') Object.assign(item, { army, label: '', side: item.y > map.height / 2 ? 'bottom' : 'top' });
      if (type === 'woods') item.trees = d.moved ? scatterTrees(item.w, item.h) : [{ x: 0, y: 0, r: round(17 + Math.random() * 5) }];
      return item;
    case 'dot': return Object.assign(item, { x: round(to.x), y: round(to.y), r: (s.sheet && kind.photoR) || kind.r, ...(type === 'text' ? { label: 'Label' } : {}),
      ...(type === 'number' ? { label: String(1 + Math.max(0, ...map.items.filter((i) => i.type === 'number').map((i) => parseInt(i.label, 10) || 0))) } : {}) });
    case 'area': {
      const box = d.moved && w > 20 && h > 20 ? [mid.x, mid.y, w, h] : [from.x, from.y, 200, 140];
      return Object.assign(item, { pts: hillPoints(...box).map((p) => ({ x: round(p.x), y: round(p.y) })) });
    }
    case 'arrow': return Object.assign(item, { x1: round(from.x), y1: round(from.y), x2: round(d.moved ? to.x : from.x), y2: round(d.moved ? to.y : from.y - 110), bend: ['move', 'charge'].includes(type) ? 0.06 : 0, w: kind.w });
    default: { // line
      let [a, b] = [from, to];
      if (!d.moved) [a, b] = type === 'wall' ? [{ x: from.x - 60, y: from.y }, { x: from.x + 60, y: from.y }] : [{ x: from.x, y: 0 }, { x: from.x, y: map.height }];
      const over = (p) => ({ x: p.x < 25 ? -20 : p.x > map.width - 25 ? map.width + 20 : p.x, y: p.y < 25 ? -20 : p.y > map.height - 25 ? map.height + 20 : p.y }); // run off the table's edge
      if (type !== 'wall') [a, b] = [over(a), over(b)];
      const sway = type === 'river' ? 0.03 : 0;
      const along = (t, off) => ({ x: round(a.x + (b.x - a.x) * t - (b.y - a.y) * off), y: round(a.y + (b.y - a.y) * t + (b.x - a.x) * off) });
      return Object.assign(item, { w: kind.w, pts: [along(0, 0), along(0.33, sway), along(0.67, -sway), along(1, 0)] });
    }
  }
}

function pointerUp(s, e) {
  const d = s.drag;
  if (!d || d.kind === 'place') return;
  if (d.kind === 'brush') { endStroke(s); return; }
  s.drag = null;
  if (d.kind === 'new') {
    if (d.preview) s.map.items.pop();
    const item = makeItem(s, d);
    s.map.items.push(item);
    const several = d.keep || e.shiftKey || (item.type === 'woods' && !d.moved);
    if (several) s.sel.clear(); else { s.tool = null; selectOnly(s, [item]); }
    commit(s); refresh(s);
    if (!several) focusName(s);
    return;
  }
  // Resizing a wood adds or removes trees rather than stretching them.
  if (d.kind === 'knob' && d.moved && d.knob.corner) {
    const item = find(s, d.id);
    if (item.type === 'woods' && item.trees.length > 1) item.trees = scatterTrees(item.w, item.h);
  }
  if (d.moved) commit(s);
  drawPanel(s); draw(s);
}

function focusName(s) {
  const input = s.panel.querySelector('.name-input');
  if (input) { input.focus(); input.select(); }
}

function doubleClick(s, e) {
  if (s.tool) return;
  const target = document.elementFromPoint(e.clientX, e.clientY);
  const [item] = selected(s);
  if (!item || s.sel.size !== 1) return;
  if (!item.pts) { focusName(s); return; }
  const closed = KINDS[item.type].shape === 'area';
  const knob = target?.closest('.knob');
  if (knob?.dataset.point) {
    if (item.pts.length > (closed ? 3 : 2)) item.pts.splice(Number(knob.dataset.point), 1);
  } else {
    const p = toMap(s, e, false);
    let best = { d: Infinity };
    for (let i = 0; i < item.pts.length - (closed ? 0 : 1); i++) {
      const [a, b] = [item.pts[i], item.pts[(i + 1) % item.pts.length]];
      const t = clamp(((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1), 0, 1);
      const dist = Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y));
      if (dist < best.d) best = { d: dist, i };
    }
    item.pts.splice(best.i + 1, 0, { x: round(p.x), y: round(p.y) });
  }
  commit(s); draw(s);
}

/* ---------- keyboard ---------- */

function keyDown(s, e) {
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (ctrl && key === 's') { e.preventDefault(); document.activeElement?.blur(); if (!s.save.disabled) finish(s); return; }
  const typing = e.target.matches('textarea, select, input:not([type="checkbox"])');
  if (key === 'escape') {
    e.preventDefault();
    if (typing) e.target.blur();
    else if (s.endPlacing) s.endPlacing(); else if (s.drag) { s.drag = null; s.stroke = null; restore(s); } else if (s.tool) { s.tool = null; refresh(s); } else { s.sel.clear(); refresh(s); }
    return;
  }
  // Del also works from a slider, a list or an empty name box, where it has nothing else to do.
  if (key === 'delete' && !s.drag && s.sel.size && (e.target.matches('select, [type="range"], [type="color"]') || (e.target.matches('.name-input') && !e.target.value))) {
    e.preventDefault();
    e.target.blur();
    removeSelected(s);
    return;
  }
  const bigger = { ']': 1, '[': -1 }[e.key];
  if (bigger && !ctrl && (!typing || e.target.matches('[type="range"]')) && resizeBrush(s, bigger)) { e.preventDefault(); return; }
  if (typing || s.drag) return;
  const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
  if (ctrl && key === 'z') step(s, e.shiftKey ? 1 : -1);
  else if (ctrl && key === 'y') step(s, 1);
  else if (ctrl && key === 'd') duplicate(s);
  else if (ctrl && key === 'a') { selectOnly(s, s.map.items.filter((i) => !(s.map.lock && isTerrain(i)))); drawPanel(s); draw(s); } else if (key === 'delete' || key === 'backspace') removeSelected(s);
  else if (nudge && s.sel.size) {
    const by = e.shiftKey ? 10 : 1;
    for (const i of selected(s)) { shiftItem(i, structuredClone(i), nudge[0] * by, nudge[1] * by); if (i.type === 'unit') trackArrow(s, i); }
    commit(s); drawPanel(s); draw(s);
  } else return;
  e.preventDefault();
}
