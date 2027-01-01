// Where the photos of a move sit: beside the text (left or right), above it, under it, or across the page.
// A photo with no place goes in the move's usual column, which swaps sides from one move to the next.
// `w` is its size, as a share of the width: of the move for photos beside the text, otherwise of the space they are in.
import { button, el } from './ui.js';

export const PLACES = [['left', 'Left of the text'], ['right', 'Right of the text'], ['over', 'Above the text'], ['under', 'Under the text'], ['wide', 'Across the page']];
const LIMITS = { column: [0.2, 0.7], both: [0.2, 0.4], row: [0.15, 1] };

// Sorts a beat's photos into its parts. `main` is the photo column; `end` is the second one, when there are photos on both sides.
export function layOut({ photos }) {
  const at = (place) => photos.filter((p) => p.place === place);
  const [left, right] = [at('left'), at('right')];
  const side = left.length && right.length ? 'both' : left.length ? 'left' : right.length ? 'right' : '';
  return { side, main: side === 'both' ? left : photos.filter((p) => !p.place || p.place === 'left' || p.place === 'right'),
    end: side === 'both' ? right : [], over: at('over'), under: at('under'), wide: at('wide') };
}

const sized = (w, [min, max]) => Math.min(max, Math.max(min, w));
export const limitsOf = (beat, photo) => LIMITS[['over', 'under', 'wide'].includes(photo.place) ? 'row' : layOut(beat).side === 'both' ? 'both' : 'column'];

// Puts a beat's photos in page order, and gives the photos in one column the same size.
export function arrange(beat) {
  const { side } = layOut(beat);
  if (side) for (const p of beat.photos) p.place ||= side === 'right' ? 'right' : 'left';
  const { main, end, over, under, wide } = layOut(beat);
  for (const column of [main, end]) {
    const w = column.find((p) => p.w)?.w;
    for (const p of column) if (w) p.w = sized(w, LIMITS[side === 'both' ? 'both' : 'column']);
  }
  beat.photos = [...main, ...over, ...under, ...end, ...wide];
  return beat;
}

// Moves a photo that is already in the beat. `current` is the side its usual column is on at the moment.
export function setPlace(beat, photo, place, current) {
  if (place === 'left' || place === 'right') for (const p of beat.photos) p.place ||= current;
  photo.place = place;
  delete photo.w;
  arrange(beat);
}

export function forget(photo) {
  delete photo.place;
  delete photo.w;
  return photo;
}

// How wide photos in a row are when they have no size of their own: they share what the others leave.
export function shareOf(photos) {
  const free = photos.filter((p) => !p.w).length;
  const left = free && (1 - photos.reduce((sum, p) => sum + (p.w || 0), 0)) / free;
  return Math.floor(1e4 * (left > 0.3 ? left : 1 / (free < 4 ? Math.max(free, 1) : Math.ceil(free / 2)))) / 1e4;
}

// The settings style.css reads: the class and size of a beat, and of a row of photos.
export function frameOf(beat) {
  const { side, main, end } = layOut(beat);
  const size = (name, [photo]) => (photo?.w ? `${name}: ${Math.round(photo.w * 100)}%` : '');
  return { cls: side && `is-${side}`, style: [size('--photo', main), size('--photo-end', end)].filter(Boolean).join('; ') };
}

/* ---------- the places shown over a move while a photo is dragged ---------- */

const ZONES = { left: 'Left', over: 'Above the text', under: 'Under the text', right: 'Right', wide: 'Across the page', own: 'Below, with its own text' };

export const zoneMap = () => el('div', { class: 'zones' }, Object.entries(ZONES).map(([zone, label]) => el('div', { class: 'zone', dataset: { zone } }, label)));

/* ---------- the Place panel ---------- */

const PHOTO = { left: [4, 6, 20, 22], right: [32, 6, 20, 22], over: [4, 4, 48, 12], under: [4, 18, 48, 12], wide: [0, 16, 56, 18] };
const LINES = { left: [28, 8, 24], right: [4, 8, 24], over: [4, 21, 48], under: [4, 4, 48], wide: [4, 2, 48] };
function icon(place) {
  const [x, y, w, h] = PHOTO[place];
  const [lx, ly, lw] = LINES[place];
  const node = el('span', { class: 'place-icon', 'aria-hidden': 'true' });
  node.innerHTML = `<svg viewBox="0 0 56 34"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#c4161c"/>${[0, 4, 8].map((d) => `<rect x="${lx}" y="${ly + d}" width="${d === 8 ? lw * 0.6 : lw}" height="2" fill="#555"/>`).join('')}</svg>`;
  return node;
}

// Opens beside the photo and stays open, so its place and size can be tried out on the page itself.
// shot() finds the photo on the page, which is redrawn after each change.
export function openPlacer({ shot, side, place, size, resize, limits, fill, reset, extras }) {
  document.querySelector('.placer')?.remove();
  const panel = el('div', { class: 'placer', popover: 'auto', role: 'dialog', 'aria-label': 'Place this photo' });
  const draw = () => {
    const [min, max] = limits().map((n) => Math.round(n * 100));
    const now = Math.min(max, Math.max(min, Math.round(size() * 100)));
    const out = el('output', {}, `${now}%`);
    const slider = el('input', { type: 'range', min: String(min), max: String(max), value: String(now), 'aria-label': 'Size' });
    slider.addEventListener('input', () => { out.textContent = `${slider.value}%`; resize(Number(slider.value) / 100); });
    const more = extras();
    const filler = fill();
    panel.replaceChildren(
      el('div', { class: 'places' }, PLACES.map(([name, label]) => el('button', { type: 'button', class: 'tool', 'aria-pressed': String(side() === name), onclick: async () => { await place(name); redraw(name); } }, icon(name), label))),
      el('label', { class: 'size-row' }, el('strong', {}, 'Size'), slider, out),
      el('div', { class: 'placer-actions' }, filler && button('Fill the gap', async () => { await filler(); redraw(); }, { title: 'Sizes the photos here to end level with the photo beside the text' }), more.map(([label, action, title]) => button(label, () => { panel.hidePopover(); action(); }, { title })),
        button('Reset', () => { reset(); redraw(); }, { title: 'Back to the usual place and size' })));
  };
  const sit = () => {
    const photo = shot()?.getBoundingClientRect();
    if (!photo) return;
    const { width, height } = panel.getBoundingClientRect();
    const fit = (v, room) => `${Math.max(8, Math.min(v, room - 8))}px`;
    const beside = photo.right + 10 + width < innerWidth ? photo.right + 10 : photo.left - width - 10;
    panel.style.left = fit(beside, innerWidth - width);
    panel.style.top = fit(photo.top, innerHeight - height);
  };
  const redraw = (name) => {
    if (!panel.isConnected) return;
    draw();
    if (name) panel.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    shot()?.scrollIntoView({ block: 'nearest' });
    sit();
  };
  panel.addEventListener('toggle', (e) => { if (e.newState === 'closed') panel.remove(); });
  document.body.append(panel);
  draw();
  panel.showPopover();
  sit();
}
