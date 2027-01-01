import { api, button, dialog, el, field, pickFiles, toast } from './ui.js';
import { listAlt, makeBeat, makeBlock, parseReport, photosOf, plainText, readLine, readParagraphs, textOf, writeReport } from './report.js';
import { openCropper } from './crop.js';
import { arrange, forget, frameOf, layOut, limitsOf, openPlacer, setPlace, shareOf, zoneMap } from './place.js';
import { canvasOf, drawPhoto, toBlob, WHOLE } from './photo.js';
import { publish, SITE } from './publish.js';
import { closeStyler, openStyler, showStyle } from './style.js';
import { apply, locate, marked, reportSlots, sameWords, unpack } from '../suggest/changes.js';
import { blankMap, carryOn, importSvg, openMapEditor, openPhotoEditor, standing } from './map.js';

const app = document.getElementById('app');
const MAX_SIDE = 1600; // photos are shrunk to this many pixels on the long side
const SAVE_DELAY = 800;

let doc = null; // the open report: { id, hash, card, report, page, outline, status, dirty, timer, saving, stamp }

/* ---------- home ---------- */

async function showHome() {
  doc = null;
  showStyle({});
  document.title = 'Battle Report Editor';
  const reports = (await api('GET', 'reports')).reverse();
  app.replaceChildren(el('main', { class: 'report home' },
    el('header', {}, el('h1', {}, 'The War Garage'), el('p', { class: 'tagline' }, 'Battle Report Editor')),
    el('div', { class: 'home-actions' }, button('New battle report', newReport, { class: 'btn is-primary is-large' }), ' ',
      button('Publish', () => publish(), { class: 'btn is-large', title: 'Put your changes on the public site' })),
    el('section', { class: 'cards' }, reports.map((r) => el('a', { class: 'card', href: `#/${r.id}` },
      r.image ? el('img', { src: `/reports/${r.id}/${r.image}`, alt: '' }) : el('div', { class: 'card-blank' }, 'No photo yet'),
      el('div', { class: 'card-text' },
        el('h2', {}, r.title),
        r.armies && el('p', { class: 'meta' }, r.armies)))))));
}

async function newReport() {
  const { id } = await api('POST', 'reports');
  location.hash = `#/${id}`;
}

/* ---------- opening and saving ---------- */

async function openReport(id) {
  const data = await api('GET', `reports/${id}`);
  await closeStyler({ ask: false });
  doc = { id, hash: data.hash, card: data.card, report: parseReport(data.html), stamp: Date.now(), dirty: false };
  showStyle(doc.report.style);
  doc.status = el('span', { class: 'status', role: 'status' }, 'Saved');
  doc.page = el('main', { class: 'report' });
  doc.outline = el('div', { class: 'outline', 'aria-label': 'Contents' });
  app.replaceChildren(
    el('div', { class: 'topbar' },
      el('a', { class: 'btn', href: '#/' }, '← All reports'), doc.status, el('span', { class: 'spacer' }),
      button('Add photos', () => addPhotoMoves(endIndex()), { title: 'Add several photos at once. Each one becomes a new move.' }),
      button('Army lists', goToLists, { title: 'Add pictures of the army lists' }),
      button('Home page card', editCard),
      button('Style', () => openStyler(doc.report.style, (style) => { doc.report.style = style; changed(); }), { title: 'Change the fonts and colours of this report' }),
      button('Corrections', () => guard(corrections()), { title: 'Let friends suggest changes to the text, and review what they send you' }),
      button('Preview', async () => { const tab = window.open('', '_blank'); await save(); if (tab) tab.location = `/reports/${doc.id}/index.html`; }, { title: 'See the finished page on this computer' }),
      button('Publish', () => guard(publishReport()), { class: 'btn is-primary', title: 'Put your changes on the public site' })),
    el('div', { class: 'workspace' }, doc.outline, doc.page));
  render();
  window.scrollTo(0, 0);
}

async function publishReport() {
  if (!await closeStyler()) return;
  await save();
  if (!doc.dirty) await publish(doc.id); // if it could not be saved, that message is already showing
}

function changed() {
  doc.dirty = true;
  doc.status.textContent = 'Saving…';
  doc.status.classList.remove('is-error');
  clearTimeout(doc.timer);
  doc.timer = setTimeout(save, SAVE_DELAY);
  renderOutline();
}

// Saves run one at a time, so a slow save can never overwrite a newer one.
async function save({ force } = {}) {
  const d = doc;
  if (!d) return;
  clearTimeout(d.timer);
  while (d.saving) await d.saving;
  if (!d.dirty) return;
  d.dirty = false;
  d.saving = api('PUT', `reports/${d.id}`, { html: writeReport(d.report), hash: force ? undefined : d.hash })
    .then((r) => { d.hash = r.hash; if (!d.dirty) d.status.textContent = 'Saved'; })
    .catch((err) => {
      d.dirty = true;
      d.status.textContent = 'Not saved';
      d.status.classList.add('is-error');
      if (err.status === 409) conflict(d); else toast(err.message, { error: true });
    })
    .finally(() => { d.saving = null; });
  await d.saving;
}

let conflictOpen = false;
async function conflict(d) {
  if (conflictOpen) return;
  conflictOpen = true;
  const choice = await dialog('This report was changed somewhere else', (close) => [
    el('p', {}, 'The file was edited outside this page since you opened it, perhaps in a code editor or another tab.'),
    el('div', { class: 'dialog-actions' },
      button('Load the other version', () => close('load'), { title: 'Your unsaved changes here are lost' }),
      button('Keep my version', () => close('keep'), { class: 'btn is-primary', title: 'The other changes are lost' }))]);
  conflictOpen = false;
  if (d !== doc) return;
  if (choice === 'keep') await save({ force: true });
  if (choice === 'load') { d.dirty = false; await openReport(d.id); }
}

/* ---------- pictures ---------- */

const pictureUrl = (src) => `${new URL(src, `${location.origin}/reports/${doc.id}/`)}?v=${doc.stamp}`;

// Shrinks a photo for the web. Re-encoding also removes the location data phones put in photos.
// Army lists are kept larger, because their small print has to stay readable.
async function preparePhoto(file, isList) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch {
    throw new Error(`"${file.name}" could not be opened as a picture. If it is an iPhone HEIC photo, save it as a JPEG first. If it is a PDF, take a screenshot of it and use that.`);
  }
  const [short, long] = [bitmap.width, bitmap.height].sort((a, b) => a - b);
  const scale = isList ? Math.min(1, MAX_SIDE / short, 6000 / long) : Math.min(1, MAX_SIDE / long);
  if (file.type === 'image/png' && scale === 1 && file.size < 1.5e6) return file;
  const canvas = el('canvas', { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', isList ? 0.92 : 0.8); });
}

// Uploads the files in name order, calling onphoto(photo, n) as each one arrives.
async function upload(files, onphoto, { isList } = {}) {
  const { id } = doc;
  const list = [...files].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  if (!list.length) return;
  const thing = isList ? 'army list' : 'photo';
  const note = toast(`Adding ${thing}…`, { sticky: true });
  for (const [i, file] of list.entries()) {
    if (list.length > 1) note.set(`Adding ${thing} ${i + 1} of ${list.length}…`);
    try {
      const { src } = await api('POST', `reports/${id}/images?name=${encodeURIComponent(file.name || 'photo')}`, await preparePhoto(file, isList));
      if (doc?.id !== id) break;
      onphoto({ src, alt: '' }, i);
    } catch (err) { toast(err.message, { error: true }); }
  }
  note.close();
}

// The number shown on the page: 1, 2, 3, or 1.1, 1.2 under a turn heading. style.css counts the same way.
function moveNumber(index) {
  let [turn, move] = [0, 0];
  for (const b of doc.report.blocks.slice(0, index + 1)) {
    if (b.type === 'heading') { turn++; move = 0; } else if (b.type === 'turn') move++;
  }
  return move ? `${turn ? `${turn}.` : ''}${move}` : '';
}
const indexOf = (block) => doc.report.blocks.indexOf(block);

function endIndex() {
  const at = doc.report.blocks.findIndex((b) => b.type === 'result');
  return at < 0 ? doc.report.blocks.length : at;
}

// `spot` is where in a move the photos go: { beat, zone }. Without it, each one is added below with its own text.
async function addPhotos(block, files, spot) {
  if (block.type === 'lists') { await addLists(block, files); return; }
  await upload(files, (photo) => {
    photo.alt = block.type === 'setup' ? 'The battlefield at the start of the game' : `Battle scene ${moveNumber(indexOf(block))}`;
    if (spot?.zone === 'own' && spot.beat.photos.length) {
      const own = makeBeat([photo]);
      block.beats.splice(block.beats.indexOf(spot.beat) + 1, 0, own);
      spot.beat = own;
    } else if (spot && spot.zone !== 'own' && block.beats.includes(spot.beat)) {
      spot.beat.photos.push(photo);
      setPlace(spot.beat, photo, spot.zone, usualSide(block));
    } else if (block.beats) { // each new photo gets its own text beside it
      const waiting = block.beats.find((beat) => !beat.photos.length);
      if (waiting) waiting.photos.push(photo); else block.beats.push(makeBeat([photo]));
    } else block.photos.push(photo);
    render();
    changed();
    if (spot?.beat.photos.includes(photo)) guard(fillGap(spot.beat, photo));
  });
}

async function addPhotoMoves(index, files) {
  const list = files || await pickFiles(true);
  let first = null;
  await upload(list, (photo) => {
    const block = makeBlock('turn', { beats: [makeBeat([photo])] });
    insert(block, index++, { focus: false });
    photo.alt = `Battle scene ${moveNumber(indexOf(block))}`;
    first ||= block;
  });
  if (first) focusBlock(first);
}

// Sides alternate, so a new heading follows on from the one two before it: "Orcs, turn 1" becomes "Orcs, turn 2".
function addHeading(index) {
  const names = doc.report.blocks.slice(0, index).filter((b) => b.type === 'heading').map((b) => b.name);
  insert(makeBlock('heading', { name: (names.at(-2) || '').replace(/\d+$/, (n) => Number(n) + 1) }), index);
}

/* ---------- army lists ---------- */

function goToLists() {
  const block = doc.report.blocks.find((b) => b.type === 'lists');
  if (block) { focusLists(block); doc.page.querySelector('.army-lists').scrollIntoView({ block: 'center' }); return; }
  addListsBlock(doc.report.blocks.findIndex((b) => b.type === 'setup') + 1);
}

function addListsBlock(index) {
  const block = makeBlock('lists');
  insert(block, index);
  focusLists(block);
}

// With the section focused, Ctrl+V adds to it.
const focusLists = (block) => doc.page.querySelector(`[data-key="${block.key}"]`)?.focus({ preventScroll: true });

async function addLists(block, files) {
  await upload(files, ({ src }) => {
    block.lists.push({ src, alt: listAlt(''), name: '' });
    render();
    changed();
    if (document.activeElement === document.body) focusLists(block);
  }, { isList: true });
}

const pastedList = (blob) => new File([blob], 'army-list', { type: blob.type });

async function pasteList(block) {
  let items;
  try { items = await navigator.clipboard.read(); } catch {
    focusLists(block);
    toast('The browser did not allow that. Press Ctrl+V to paste instead.');
    return;
  }
  const files = [];
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith('image/') && t !== 'image/svg+xml');
    if (type) files.push(pastedList(await item.getType(type)));
  }
  if (files.length) await addLists(block, files);
  else toast('There is no picture to paste. Copy one first, or take a screenshot with Windows+Shift+S.');
}

// Ctrl+V while the army lists are focused or under the mouse.
window.addEventListener('paste', (e) => {
  if (!doc || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
  if (!files.length || (e.target.isContentEditable && e.clipboardData.types.includes('text/plain'))) return;
  const node = e.target.closest?.('.army-lists') || (!e.target.isContentEditable && doc.page.querySelector('.army-lists:hover'));
  const block = node && doc.report.blocks.find((b) => String(b.key) === node.dataset.key);
  if (!block) return;
  e.preventDefault();
  guard(addLists(block, files.map((f) => (/^image\.\w+$/.test(f.name) ? pastedList(f) : f))));
});

function listFigure(block, list) {
  const { lists } = block;
  const at = lists.indexOf(list);
  const redraw = () => { render(); changed(); };
  const swap = (step) => { [lists[at], lists[at + step]] = [lists[at + step], lists[at]]; redraw(); };
  const replace = async () => upload((await pickFiles(false)).slice(0, 1), ({ src }) => { setPicture(list, { src }); redraw(); }, { isList: true });
  const drop = () => {
    lists.splice(lists.indexOf(list), 1);
    redraw();
    toast('Army list removed.', { action: 'Undo', onaction: () => { lists.splice(at, 0, list); redraw(); } });
  };
  return el('figure', {},
    el('div', { class: 'shot' }, el('img', { src: pictureUrl(list.src), alt: list.alt }),
      el('div', { class: 'tools' },
        button('←', () => swap(-1), { 'aria-label': 'Move earlier', title: 'Move earlier', disabled: at === 0 }),
        button('→', () => swap(1), { 'aria-label': 'Move later', title: 'Move later', disabled: at === lists.length - 1 }),
        cropButton(list), button('Replace', replace), button('Remove', drop))),
    lineBox('figcaption', list.name, (t) => { if (list.alt === listAlt(list.name)) list.alt = listAlt(t); list.name = t; }, { placeholder: 'Whose list? (optional)' }));
}

async function describe(target) {
  const input = el('input', { type: 'text', value: target.alt });
  const alt = await dialog('Describe this picture', (close) => el('form', { onsubmit: (e) => { e.preventDefault(); close(input.value.trim()); } },
    field('Description', input, 'Read aloud to people who can’t see the picture.'),
    el('div', { class: 'dialog-actions' }, button('Cancel', () => close()), el('button', { class: 'btn is-primary' }, 'Save'))));
  if (alt !== undefined) { target.alt = alt; render(); changed(); }
}

// Opens a picture that is already in the report, or resolves with null if the file has gone.
async function openPicture(src) {
  const img = el('img', { alt: '', draggable: false });
  img.src = pictureUrl(src);
  return img.decode().then(() => img, () => null);
}

// Swaps a picture for another file. The old crop and marks no longer apply unless new ones are given.
function setPicture(target, { src, crop, clean, marks }) {
  target.src = src;
  Object.assign(target, { crop, clean, marks });
  for (const key of ['crop', 'clean', 'marks']) if (!target[key]) delete target[key];
}

const isWhole = (box) => box.every((v, n) => v === WHOLE[n]);

// Opens the photo behind a picture. The original file is always kept, so crops, marks and erasing can be changed later.
async function openOriginal({ src, crop, clean, marks }) {
  const [from, box] = crop ? [crop.from, crop.box] : [src, WHOLE];
  const original = await openPicture(from);
  if (original) {
    const cleaned = clean && await openPicture(clean);
    const same = cleaned && cleaned.naturalWidth === original.naturalWidth && cleaned.naturalHeight === original.naturalHeight;
    return { from, box, marks: marks || [], original, clean: same ? clean : undefined, picture: same ? cleaned : original };
  }
  const img = crop && await openPicture(src); // the original has gone, so carry on from what is left
  if (!img) throw new Error('That picture could not be opened.');
  return { from: src, box: WHOLE, marks: [], original: img, picture: img };
}

// Makes the picture that shows, saves it, and puts it in the report.
async function putPicture(target, { from, box, clean, marks }, picture, message) {
  const { id } = doc;
  const before = { src: target.src, crop: target.crop, clean: target.clean, marks: target.marks };
  const edited = clean || marks.length > 0;
  let next = { src: from };
  if (edited || !isWhole(box)) {
    const png = /\.png$/i.test(from);
    const blob = await toBlob(await drawPhoto(canvasOf(picture), box, marks), png ? 'image/png' : 'image/jpeg', 'name' in target ? 0.92 : 0.8);
    const { src } = await api('POST', `reports/${id}/images?name=${encodeURIComponent(`${stemOf(from)}-${edited ? 'edit' : 'crop'}`)}`, blob);
    next = { src, crop: { box, from }, clean, marks: marks.length ? marks : undefined };
  }
  if (doc?.id !== id || next.src === before.src) return;
  const show = (state) => { setPicture(target, state); render(); changed(); };
  show(next);
  toast(message, { action: 'Undo', onaction: () => show(before) });
}

const stemOf = (src) => src.split('/').pop().replace(/\.\w+$/, '');

async function cropPicture(target) {
  const { id } = doc;
  const photo = await openOriginal(target);
  const { picture, box, marks } = photo;
  let shown = picture;
  if (marks.length) { // show the marks too, so they are not cut off by accident
    shown = el('img', { alt: '', draggable: false });
    shown.src = (await drawPhoto(canvasOf(picture), WHOLE, marks)).toDataURL('image/jpeg', 0.9);
    await shown.decode();
  }
  const choice = await openCropper(shown, isWhole(box) ? null : box);
  if (!choice || doc?.id !== id) return;
  await putPicture(target, { ...photo, box: choice.crop || WHOLE }, picture, choice.crop ? 'Picture cropped.' : 'Showing the whole picture.');
}

async function editPhoto(target) {
  const { id } = doc;
  const photo = await openOriginal(target);
  await openPhotoEditor({ ...photo, picture: canvasOf(photo.picture), original: canvasOf(photo.original) }, 'Edit photo', async ({ marks, erased, picture }) => {
    let { clean } = photo;
    if (erased) clean = (await api('POST', `reports/${id}/images?name=${encodeURIComponent(`${stemOf(photo.from)}-clean`)}`, await toBlob(picture, 'image/jpeg', 0.92))).src;
    if (!erased && JSON.stringify(marks) === JSON.stringify(photo.marks)) return;
    await putPicture(target, { ...photo, clean, marks }, picture, 'Photo saved.');
  });
}

const cropButton = (target) => button('Crop', () => guard(cropPicture(target)));

/* ---------- changing blocks ---------- */

function insert(block, index, { focus = true } = {}) {
  doc.report.blocks.splice(index, 0, block);
  render();
  changed();
  if (focus) focusBlock(block);
}

function focusBlock(block, { type = true } = {}) {
  const node = doc.page.querySelector(`[data-key="${block.key}"]`);
  if (!node) return;
  node.scrollIntoView({ block: 'center' });
  if (type) node.querySelector('[data-main]')?.focus({ preventScroll: true });
}

function remove(block) {
  const index = indexOf(block);
  doc.report.blocks.splice(index, 1);
  render();
  changed();
  toast(`${{ turn: 'Move', heading: 'Turn heading', map: 'Map', lists: 'Army lists' }[block.type] || 'Section'} removed.`, { action: 'Undo', onaction: () => insert(block, Math.min(index, doc.report.blocks.length)) });
}

function moveTo(block, index) {
  const { blocks } = doc.report;
  const from = blocks.indexOf(block);
  if (index === from) return;
  blocks.splice(from, 1);
  blocks.splice(index, 0, block);
  render();
  changed();
}

// Swap with the next block that can move, in the given direction.
function shift(block, step) {
  const to = indexOf(block) + step;
  const other = doc.report.blocks[to];
  if (!other || !movable(other)) return;
  moveTo(block, to);
  focusBlock(block, { type: false });
}

const movable = (b) => ['turn', 'heading', 'map', 'lists', 'raw'].includes(b.type);

/* ---------- maps ---------- */

const mapName = (block) => (block.src.match(/^images\/([\w-]+)\.png$/) || [])[1];

async function loadMap({ report, source }) {
  const text = await fetch(`/reports/${report}/${source}`, { cache: 'no-store' }).then((r) => r.text());
  return source.endsWith('.json') ? JSON.parse(text) : importSvg(text);
}

async function saveMap(result, name) {
  return api('POST', `reports/${doc.id}/maps`, { name, ...result });
}

const loadMapList = () => api('GET', 'maps');

// Maps saved by an early version of this editor noted where units came from, but not which way they faced.
// Their angle is still in the earlier map, so look it up there.
async function fillStarts(map) {
  const missing = Object.entries(map.prev || {}).filter(([, p]) => p.rot === undefined);
  if (!missing.length) return map;
  for (const source of Object.values(doc.sources || {}).filter((m) => m.source.endsWith('.json'))) {
    const { items } = await loadMap(source);
    for (const [id, p] of missing) {
      const unit = items.find((i) => i.id === id && i.x === p.x && i.y === p.y);
      if (unit && p.rot === undefined) Object.assign(p, standing(unit));
    }
  }
  return map;
}

async function editMap(block, source) {
  // A map drawn outside this editor keeps its original files; the edited copy gets a new name.
  const name = source.source.endsWith('.json') ? source.name : undefined;
  const saved = await openMapEditor(await fillStarts(await loadMap(source)), block.caption || 'Edit map', (result) => saveMap(result, name));
  if (!saved) return;
  block.src = saved.src;
  doc.stamp = Date.now();
  await refreshSources();
  render();
  changed();
}

// Which pictures on this page the map editor can open.
async function refreshSources() {
  doc.sources = Object.fromEntries((await loadMapList()).filter((m) => m.report === doc.id).map((m) => [m.name, m]));
}

async function pickMap(index) {
  const all = await loadMapList();
  const earlier = doc.report.blocks.slice(0, index).reverse().filter((b) => b.type === 'map')
    .map((b) => all.find((m) => m.report === doc.id && m.name === mapName(b))).find(Boolean);
  const thumb = (m) => el('img', { src: `/reports/${m.report}/${m.image}?v=${doc.stamp}`, alt: '' });
  const withUnits = el('input', { type: 'checkbox', checked: true });
  return dialog('Add a map', (close) => [
    el('div', { class: 'choices' },
      earlier && el('button', { class: 'choice is-main', type: 'button', onclick: () => close({ from: earlier, next: true }) },
        thumb(earlier), el('strong', {}, 'Carry on from the last map'), el('span', {}, 'Same table, with every unit where you left it. Drag the ones that moved and the arrows draw themselves.')),
      el('button', { class: 'choice', type: 'button', onclick: () => close({ blank: true, earlier }) },
        el('div', { class: 'choice-table' }), el('strong', {}, 'Empty table'), el('span', {}, 'Start from scratch.')),
      el('button', { class: 'choice', type: 'button', onclick: () => close({ upload: true }) },
        el('div', { class: 'choice-table is-upload' }, '↑'), el('strong', {}, 'Use a picture'), el('span', {}, 'A map you already have as an image.'))),
    all.length > 0 && el('div', { class: 'dialog-sub' }, 'Or start from a copy of another map'),
    all.length > 0 && el('label', { class: 'check' }, withUnits, 'Bring the units as well as the terrain'),
    el('div', { class: 'choices is-small' }, all.map((m) => el('button', { class: 'choice', type: 'button', onclick: () => close({ from: m, units: withUnits.checked }) },
      thumb(m), el('span', {}, `${m.report} · ${m.name}`)))),
    el('div', { class: 'dialog-actions' }, button('Cancel', () => close()))], { wide: true });
}

// An empty table, with the same armies to pick from as the last map in this report.
async function emptyTable(earlier) {
  const map = blankMap();
  if (earlier?.source.endsWith('.json')) map.armies = (await loadMap(earlier)).armies;
  return map;
}

async function addMap(index, replacing) {
  const choice = await pickMap(index);
  if (!choice) return;
  const place = (src) => {
    doc.stamp = Date.now();
    if (replacing) { setPicture(replacing, { src }); render(); changed(); return; }
    const before = doc.report.blocks.slice(0, index);
    const last = moveNumber(before.findLastIndex((b) => b.type === 'turn'));
    insert(makeBlock('map', { src, alt: last ? `Map of the battlefield after move ${last}` : 'Map of the battlefield at the start of the game' }), index);
  };
  if (choice.upload) {
    await upload((await pickFiles(false)).slice(0, 1), (photo) => place(photo.src));
    return;
  }
  const map = choice.blank ? await emptyTable(choice.earlier) : carryOn(await loadMap(choice.from), { units: choice.next || choice.units, track: !!choice.next });
  const saved = await openMapEditor(map, 'New map', (result) => saveMap(result));
  if (!saved) return;
  await refreshSources();
  place(saved.src);
}

/* ---------- drawing the page ---------- */

function textBox(target, key, cls, placeholder, onpictures) {
  const inner = target[key].length ? target[key].map((t) => `<p${cls === 'prose is-intro' ? ' class="intro"' : ''}>${t}</p>`).join('') : `<p${cls === 'prose is-intro' ? ' class="intro"' : ''}><br></p>`;
  const box = el('div', { class: cls, contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': placeholder, spellcheck: 'true', dataset: { main: '1', placeholder } });
  box.innerHTML = inner;
  const mark = () => box.classList.toggle('is-empty', !target[key].length);
  mark();
  box.addEventListener('input', () => {
    if (!box.querySelector('p')) { // everything was deleted: keep one paragraph so the styling survives
      const rest = box.textContent;
      box.innerHTML = inner.replace(/^(<p[^>]*>)[\s\S]*$/, '$1<br></p>');
      if (rest) box.firstChild.textContent = rest;
      getSelection().selectAllChildren(box.firstChild);
      getSelection().collapseToEnd();
    }
    target[key] = readParagraphs(box);
    mark();
    changed();
  });
  box.addEventListener('paste', (e) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    e.preventDefault();
    if (files.length && onpictures) { onpictures(files); return; }
    const text = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n\s*\n+/g, '\n').trim();
    document.execCommand('insertText', false, text);
  });
  // Blank lines are not kept, so tidy them away once you have finished typing rather than at some later moment.
  box.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement === box || !target[key].length) return;
    for (const p of [...box.children]) if (!readParagraphs(p).length) p.remove();
  }, 400));
  return box;
}

function lineBox(tag, value, onchange, { cls = '', placeholder = '' } = {}) {
  const node = el(tag, { class: cls, contenteditable: 'plaintext-only', role: 'textbox', 'aria-label': placeholder, spellcheck: 'true', dataset: { placeholder } }, value);
  node.classList.toggle('is-empty', !value);
  node.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); node.blur(); } });
  node.addEventListener('input', () => {
    const text = readLine(node);
    if (!text) node.textContent = '';
    node.classList.toggle('is-empty', !text);
    onchange(text);
    changed();
  });
  return node;
}

// `holder` is what the photo sits in: the background section, or one beat of a move.
function shot(block, holder, photo) {
  const redraw = () => { render(); changed(); };
  const { photos } = holder;
  const n = photos.indexOf(photo);
  const b = block.beats ? block.beats.indexOf(holder) : 0;
  const drop = () => {
    photos.splice(n, 1);
    const gone = block.beats?.length > 1 && !photos.length && !holder.text.length;
    if (gone) block.beats.splice(b, 1);
    redraw();
    toast('Photo removed.', { action: 'Undo', onaction: () => { holder.photos.splice(n, 0, photo); if (gone) block.beats.splice(b, 0, holder); if (block.beats) arrange(holder); redraw(); } });
  };
  const replace = async () => {
    await upload((await pickFiles(false)).slice(0, 1), ({ src }) => { setPicture(photo, { src }); redraw(); });
  };
  const up = () => { [photos[n - 1], photos[n]] = [photos[n], photos[n - 1]]; redraw(); };
  const node = el('div', { class: 'shot', draggable: !!block.beats, style: photo.w && photo.place ? `--w: ${photo.w}` : undefined }, el('img', { src: pictureUrl(photo.src), alt: photo.alt }),
    el('div', { class: 'tools' }, button('Edit photo', () => guard(editPhoto(photo)), { class: 'btn is-primary', title: 'Draw arrows, strikes and routs on the photo, or erase cards' }), cropButton(photo), button('Replace', replace), button('Describe', () => describe(photo)),
      block.beats ? button('Place', () => placePhoto(block, photo), { title: 'Choose where this photo sits and how big it is. You can also drag the photo.' })
        : n > 0 && button('Move up', up, { title: 'Swap with the photo above' }),
      button('Remove', drop)));
  shots.set(photo, node);
  if (block.beats) {
    node.addEventListener('dragstart', (e) => { doc.carrying = { block, photo }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); });
    node.addEventListener('dragend', () => { if (doc) doc.carrying = null; clearMarks(); });
  }
  return node;
}

/* ---------- where photos sit in a move ---------- */

const shots = new WeakMap(); // each photo's place on the page
const beatOf = (block, photo) => block.beats.find((beat) => beat.photos.includes(photo));
// The side a move's photos are on unless they are moved: it swaps with each section, as in style.css.
const usualSide = (block) => (doc.report.blocks.filter((b) => b.type === 'setup' || b.type === 'turn').indexOf(block) % 2 ? 'left' : 'right');

// What else can be done with a photo: change its order, or which text it goes with.
function photoMoves(block, photo) {
  const redraw = () => { render(); changed(); };
  const beat = beatOf(block, photo);
  const b = block.beats.indexOf(beat);
  const { photos } = beat;
  const n = photos.indexOf(photo);
  const parts = layOut(beat);
  const group = [parts.main, parts.end, parts.over, parts.under, parts.wide].find((list) => list.includes(photo));
  const at = group.indexOf(photo);
  const swap = () => { [photos[n - 1], photos[n]] = [photos[n], photos[n - 1]]; redraw(); };
  // A photo that has its own text takes the text with it.
  const swapBeats = () => { [block.beats[b - 1], block.beats[b]] = [beat, block.beats[b - 1]]; redraw(); };
  const split = () => {
    const taken = group === parts.main && at > 0 ? group.slice(at) : [photo];
    beat.photos = photos.filter((p) => !taken.includes(p));
    block.beats.splice(b + 1, 0, makeBeat(taken.map(forget)));
    redraw();
    focusBeat(block, b + 1);
  };
  const share = () => {
    const above = block.beats[b - 1];
    above.photos.push(...photos);
    above.text.push(...beat.text);
    arrange(above);
    block.beats.splice(b, 1);
    redraw();
  };
  const first = n === 0 && b > 0;
  return [
    at > 0 && ['Move earlier', swap, 'Swap with the photo before it'],
    first && ['Move up', swapBeats, 'Swap with the photo above. The text beside it moves too.'],
    photos.length > 1 && ['Give it its own text', split, 'Starts a separate piece of text that stays beside this photo'],
    first && ['Share the text above', share, 'Joins this photo and its text to the one above'],
  ].filter(Boolean);
}

function placePhoto(block, photo) {
  const current = doc;
  const beat = beatOf(block, photo);
  const side = () => photo.place || usualSide(block);
  const isBeside = () => ['left', 'right'].includes(side());
  const redraw = () => { if (doc !== current) return; render(); changed(); };
  openPlacer({
    shot: () => shots.get(photo), side,
    place: async (name) => { setPlace(beat, photo, name, usualSide(block)); redraw(); await fillGap(beat, photo); },
    fill: () => (gapRow(beat, photo) ? () => fillGap(beat, photo) : null),
    limits: () => limitsOf(beat, photo),
    size: () => {
      const node = shots.get(photo);
      return photo.w || node.offsetWidth / (isBeside() ? node.closest('.beat') : node.parentNode).offsetWidth;
    },
    resize: (w) => {
      const { main, end } = layOut(beat);
      for (const p of [main, end].find((list) => list.includes(photo)) || [photo]) p.w = w;
      showSizes(beat, shots.get(photo).closest('.beat'));
      changed();
    },
    reset: () => {
      const column = layOut(beat).main; // photos stacked beside the text go back together
      for (const p of column.includes(photo) ? column : [photo]) forget(p);
      arrange(beat);
      redraw();
    },
    extras: () => photoMoves(block, photo),
  });
}

// The photos above or under the text that this photo is among, if there is a photo beside them to line up with.
function gapRow(beat, photo) {
  const { main, over, under } = layOut(beat);
  return (main.length > 0 && [over, under].find((row) => row.includes(photo))) || null;
}

// Sizes a row of photos above or under the text to one height, so that it ends level with the photo beside it.
async function fillGap(beat, photo) {
  const current = doc;
  const row = gapRow(beat, photo);
  if (!row) return;
  await Promise.all(row.concat(layOut(beat).main, layOut(beat).end, layOut(beat).over, layOut(beat).under).map((p) => shots.get(p).querySelector('img').decode().catch(() => {})));
  const nodes = row.map((p) => shots.get(p));
  const node = nodes[0].closest('.beat');
  if (doc !== current || !node || gapRow(beat, photo)?.length !== row.length) return; // it has been moved again since
  const [EDGE, GAP] = [10, parseFloat(getComputedStyle(nodes[0].parentNode).columnGap)]; // the photo's white border, both sides together
  const shapes = nodes.map((n) => { const img = n.querySelector('img'); return img.naturalWidth / img.naturalHeight || 1.5; });
  const sum = shapes.reduce((a, b) => a + b, 0);
  const box = node.querySelector('.caption');
  // Measure it at the size of the finished page, where the page is a little wider and the box for the text has no padding.
  const page = getComputedStyle(doc.page);
  const turn = getComputedStyle(node.parentNode);
  node.style.width = `${parseFloat(page.maxWidth) - parseFloat(turn.marginLeft) - parseFloat(turn.marginRight)}px`;
  box.style.paddingInline = '0';
  const words = box.lastElementChild.getBoundingClientRect().bottom - box.getBoundingClientRect().top + parseFloat(getComputedStyle(box.lastElementChild).marginBottom);
  const other = [...node.querySelectorAll('.is-over, .is-under')].find((n) => n !== nodes[0].parentNode);
  const beside = Math.max(...[...node.querySelectorAll(':scope > .photos:not(.is-wide)')].map((n) => n.offsetHeight));
  const room = beside - words - GAP - (other ? other.offsetHeight + GAP : 0) - EDGE;
  const width = nodes[0].parentNode.clientWidth;
  box.style.paddingInline = '';
  const widest = (width - GAP * (row.length - 1) - EDGE * row.length) / sum;
  const height = room < 90 ? widest : Math.min(room, widest); // no gap to speak of: use the whole width
  row.forEach((p, i) => { p.w = Math.max(0.15, Math.min(1, Math.floor(100 * ((height * shapes[i] + EDGE + GAP) / (width + GAP))) / 100)); });
  showSizes(beat, node);
  changed();
}

// Updates the sizes on the page without redrawing it, so the slider moves smoothly.
function showSizes(beat, node) {
  node.setAttribute('style', frameOf(beat).style);
  const { over, under, wide } = layOut(beat);
  for (const row of [over, under, wide]) {
    for (const p of row) if (p.w) shots.get(p).style.setProperty('--w', p.w); else shots.get(p).style.removeProperty('--w');
    if (row.length) shots.get(row[0]).parentNode.style.setProperty('--each', shareOf(row));
  }
}

// A photo was dropped on one of the places shown over a move.
function dropPhoto({ block: from, photo }, block, beat, zone) {
  const source = beatOf(from, photo);
  if (!source) return;
  source.photos.splice(source.photos.indexOf(photo), 1);
  if (zone === 'own') block.beats.splice(block.beats.indexOf(beat) + 1, 0, makeBeat([forget(photo)]));
  else {
    beat.photos.push(photo);
    setPlace(beat, photo, zone, usualSide(block));
  }
  if (!source.photos.length && !source.text.length && from.beats.length > 1) from.beats.splice(from.beats.indexOf(source), 1);
  render();
  changed();
  guard(fillGap(beat, photo).then(() => shots.get(photo)?.scrollIntoView({ block: 'nearest' })));
}

/* ---------- text that belongs to a photo ---------- */

function focusBeat(block, b) {
  const box = doc.page.querySelectorAll(`[data-key="${block.key}"] .caption`)[b];
  if (!box) return;
  box.focus({ preventScroll: true });
  getSelection().collapse(box.firstChild || box, 0);
  box.scrollIntoView({ block: 'nearest' });
}

// Whether there is a photo below for the text to go beside.
const hasNext = (block, beat) => layOut(beat).main.length > 1 || block.beats.indexOf(beat) < block.beats.length - 1;

// Moves the paragraph the cursor is in, and those after it (or before it, going up), to the neighbouring photo.
function moveText(block, beat, box, down) {
  const { anchorNode, anchorOffset } = getSelection();
  if (!box.contains(anchorNode)) { toast('First click in the text, on the paragraph you want to move.'); return; }
  const at = anchorNode === box ? Math.min(anchorOffset, box.childNodes.length - 1) : [...box.childNodes].findIndex((c) => c.contains(anchorNode));
  const count = (end) => { // paragraphs with words in them, among the first `end`
    const part = el('div');
    part.append(...[...box.childNodes].slice(0, end).map((c) => c.cloneNode(true)));
    return readParagraphs(part).length;
  };
  const { beats } = block;
  const b = beats.indexOf(beat);
  if (down) {
    if (!hasNext(block, beat)) return;
    const text = beat.text.splice(count(at));
    const rest = layOut(beat).main.slice(1);
    if (rest.length) {
      beat.photos = beat.photos.filter((p) => !rest.includes(p));
      beats.splice(b + 1, 0, makeBeat(rest, text));
    }
    else beats[b + 1].text.unshift(...text);
  } else {
    if (!b) return;
    beats[b - 1].text.push(...beat.text.splice(0, count(at + 1)));
    if (!beat.photos.length && !beat.text.length) beats.splice(b, 1);
  }
  render();
  changed();
  focusBeat(block, down ? b + 1 : b - 1);
}

let tipped = false;
function drawBeat(block, beat, b) {
  const box = textBox(beat, 'text', `caption${b ? ' is-more' : ''}`, b ? 'What does this photo show?' : 'What happened?', (files) => addPhotos(block, files));
  if (b) delete box.dataset.main;
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || !hasNext(block, beat)) return;
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); moveText(block, beat, box, true); return; }
    // Enter at the start of a paragraph only adds a blank line: probably an attempt to line it up with a photo.
    const range = getSelection().getRangeAt(0).cloneRange();
    const p = [...box.childNodes].find((c) => c.contains(range.startContainer));
    if (tipped || !p) return;
    range.setStart(p, 0);
    if (range.toString().trim()) return;
    tipped = true;
    toast('Blank lines are not kept. To put this text beside the next photo, press Ctrl+Enter.', { action: 'Got it', onaction: () => {} });
  });
  const mover = (label, down, title) => button(label, () => moveText(block, beat, box, down), { title, onmousedown: (e) => e.preventDefault() }); // keeps the cursor in the text
  const { main, end, over, under, wide } = layOut(beat);
  const frame = frameOf(beat);
  const column = (photos, cls) => photos.length > 0 && el('div', { class: `photos${cls}` }, photos.map((p) => shot(block, beat, p)));
  const row = (photos, cls) => photos.length > 0 && el('div', { class: `photos ${cls}`, style: `--each: ${shareOf(photos)}` }, photos.map((p) => shot(block, beat, p)));
  return el('div', { class: `beat ${frame.cls}`, style: frame.style || undefined, dataset: { beat: String(b) } },
    beat.photos.length ? column(main, '') : el('div', { class: 'photos' }, photoDrop(block, 'Add a photo')),
    el('div', { class: 'words' }, row(over, 'is-over'), box, row(under, 'is-under'), el('div', { class: 'movers' },
      beat.photos.length > 0 && button('+ Photo here', async () => addPhotos(block, await pickFiles(true), { beat, zone: 'under' }), { title: 'Adds a photo under this text. Use Place on the photo to move it or change its size.' }),
      b > 0 && mover('↑ Put beside photo above', false, 'Moves the paragraph your cursor is in, and any before it'),
      hasNext(block, beat) && mover('↓ Put beside next photo', true, 'Moves the paragraph your cursor is in, and any after it (Ctrl+Enter)'))),
    column(end, ' is-end'), row(wide, 'is-wide'));
}

const photoDrop = (block, label) => el('button', { type: 'button', class: 'photo-drop', onclick: async () => addPhotos(block, await pickFiles(true)) },
  el('strong', {}, label), el('span', {}, 'Drop here, or click to choose'));

function blockTools(block, ...extra) {
  const i = indexOf(block);
  const { blocks } = doc.report;
  return el('div', { class: 'tools block-tools' }, extra,
    button('↑', () => shift(block, -1), { 'aria-label': 'Move up', title: 'Move up', disabled: !blocks[i - 1] || !movable(blocks[i - 1]) }),
    button('↓', () => shift(block, 1), { 'aria-label': 'Move down', title: 'Move down', disabled: !blocks[i + 1] || !movable(blocks[i + 1]) }),
    button('Delete', () => remove(block)));
}

function drawBlock(block) {
  const props = { dataset: { key: String(block.key) } };
  switch (block.type) {
    case 'setup': return el('section', { class: 'setup', ...props },
      lineBox('h2', block.heading, (t) => { block.heading = t; }, { placeholder: 'Heading' }),
      textBox(block, 'text', 'prose is-intro', 'Set the scene. Who is fighting, and why?', (files) => addPhotos(block, files)),
      block.photos.map((p) => shot(block, block, p)),
      block.photos.length ? null : photoDrop(block, 'Add a photo of the battlefield'));
    case 'heading': {
      const name = lineBox('span', block.name, (t) => { block.name = t; }, { placeholder: 'Whose turn? For example: Orcs, turn 1' });
      name.dataset.main = '1';
      return el('div', { class: 'turn-heading', ...props }, name, blockTools(block));
    }
    case 'turn': return el('section', { class: 'turn', ...props },
      block.beats.map((beat, b) => drawBeat(block, beat, b)),
      blockTools(block, photosOf(block).length > 0 && button('Add photo', async () => addPhotos(block, await pickFiles(true)))));
    case 'map': {
      const source = doc.sources?.[mapName(block)];
      return el(block.tag, { class: 'map', ...props },
        el('img', { src: pictureUrl(block.src), alt: block.alt }),
        lineBox(block.tag === 'figure' ? 'figcaption' : 'p', block.caption, (t) => { block.caption = t; }, { cls: 'map-caption', placeholder: 'Add a caption (optional)' }),
        blockTools(block, source && button('Edit map', () => guard(editMap(block, source)), { class: 'btn is-primary' }), !source && cropButton(block),
          button('Replace', () => guard(addMap(indexOf(block), block))), button('Describe', () => describe(block))));
    }
    case 'lists': return el('aside', { class: 'army-lists', tabindex: '-1', ...props },
      lineBox('h2', block.heading, (t) => { block.heading = t; }, { placeholder: 'Heading' }),
      el('div', { class: 'lists' }, block.lists.map((l) => listFigure(block, l))),
      el('div', { class: 'list-add' }, photoDrop(block, block.lists.length ? 'Add another army list' : 'Add pictures of the army lists'),
        button('Paste (Ctrl+V)', () => guard(pasteList(block)), { title: 'Adds the picture you last copied, or your last screenshot' })),
      blockTools(block));
    case 'result': return el('footer', props,
      lineBox('h2', block.heading, (t) => { block.heading = t; }, { placeholder: 'Heading' }),
      textBox(block, 'text', 'prose', 'Who won?'));
    default: {
      const node = el('div', { class: 'raw', ...props });
      node.innerHTML = block.html;
      for (const img of node.querySelectorAll('img')) img.src = pictureUrl(img.getAttribute('src'));
      node.append(blockTools(block));
      return node;
    }
  }
}

const insertBar = (index) => el('div', { class: 'insert', dataset: { index: String(index) } },
  button('+ New turn', () => addHeading(index), { title: 'Starts a new turn. The moves below it are numbered 1.1, 1.2 and so on.' }),
  button('+ Move', () => insert(makeBlock('turn'), index)),
  button('+ Map', () => guard(addMap(index))),
  !doc.report.blocks.some((b) => b.type === 'lists') && button('+ Army lists', () => addListsBlock(index)),
  button('+ Photos', () => addPhotoMoves(index), { title: 'Add several photos at once. Each one becomes a new move.' }));

// Redrawing replaces the page, so note where the cursor is and return a function that puts it back.
function keepCursor(page) {
  const box = document.activeElement;
  const key = box?.closest?.('[data-key]')?.dataset.key;
  if (!key || !box.isContentEditable || !page.contains(box) || !getSelection().rangeCount) return () => {};
  const boxes = () => [...(page.querySelector(`[data-key="${key}"]`)?.querySelectorAll('[contenteditable]') || [])];
  const which = boxes().indexOf(box);
  const range = getSelection().getRangeAt(0);
  const paragraph = [...box.childNodes].findIndex((c) => c.contains(range.endContainer));
  const before = document.createRange();
  before.selectNodeContents(paragraph < 0 ? box : box.childNodes[paragraph]);
  before.setEnd(range.endContainer, range.endOffset);
  let left = before.toString().length;
  return () => {
    const next = boxes()[which];
    if (!next) return;
    next.focus({ preventScroll: true });
    const within = next.childNodes[paragraph] || next;
    const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && left > node.length) { left -= node.length; node = walker.nextNode(); }
    if (node) getSelection().collapse(node, left); else getSelection().collapse(within, 0);
  };
}

function render() {
  const { report, page } = doc;
  const putCursorBack = keepCursor(page);
  const { scrollY } = window;
  const parts = [el('header', {}, lineBox('h1', report.title, (t) => { report.title = t; document.title = t; }, { placeholder: 'Title' }))];
  report.blocks.forEach((b, i) => {
    parts.push(drawBlock(b));
    if (b.type !== 'result') parts.push(insertBar(i + 1));
  });
  page.replaceChildren(...parts);
  document.title = report.title || 'Battle Report Editor';
  renderOutline();
  putCursorBack();
  window.scrollTo(0, scrollY);
}

/* ---------- contents list ---------- */

function renderOutline() {
  let turn = 0;
  const { blocks } = doc.report;
  const rows = blocks.map((b, i) => {
    if (b.type === 'heading') turn++;
    const label = { setup: b.heading || 'Background', turn: `Move ${moveNumber(i)}`, heading: `${turn}. ${b.name || 'New turn'}`, map: 'Map', result: b.heading || 'Result', lists: b.heading || 'Army lists', raw: 'Custom HTML' }[b.type];
    const src = b.src || (b.lists || photosOf(b))[0]?.src;
    const words = b.type === 'map' ? b.caption : b.type === 'lists' ? b.lists.map((l) => l.name).filter(Boolean).join(', ') || (b.lists.length ? '' : 'No pictures yet') : plainText(textOf(b).join(' ')).slice(0, 60);
    const row = el('button', { type: 'button', class: `row is-${b.type}`, draggable: movable(b), onclick: () => focusBlock(b, { type: false }) },
      src ? el('img', { src: pictureUrl(src), alt: '', loading: 'lazy', draggable: false }) : b.type !== 'heading' && el('span', { class: 'row-blank' }),
      el('span', { class: 'row-text' }, el('strong', {}, label), el('span', {}, words || (b.type === 'turn' ? 'No text yet' : ''))));
    row.addEventListener('dragstart', (e) => { doc.dragging = b; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', label); });
    row.addEventListener('dragend', () => { doc.dragging = null; clearMarks(); });
    row.addEventListener('dragover', (e) => {
      if (!doc.dragging) return;
      const after = dropAfter(row, e, b);
      if (after === null) return;
      e.preventDefault();
      clearMarks();
      row.classList.add(after ? 'drop-after' : 'drop-before');
    });
    row.addEventListener('drop', (e) => {
      const block = doc.dragging;
      const after = block && dropAfter(row, e, b);
      if (!block || after === null) return;
      e.preventDefault();
      e.stopPropagation();
      const to = i + (after ? 1 : 0);
      moveTo(block, to > indexOf(block) ? to - 1 : to);
    });
    return row;
  });
  const top = doc.outline.scrollTop;
  doc.outline.replaceChildren(...rows);
  doc.outline.scrollTop = top;
}

// The background stays first and the result stays last.
function dropAfter(row, e, block) {
  if (block.type === 'setup') return true;
  if (block.type === 'result') return false;
  const box = row.getBoundingClientRect();
  return e.clientY > box.top + box.height / 2;
}

/* ---------- dropping photos on the page ---------- */

const clearMarks = () => { document.querySelector('.zones')?.remove(); document.querySelectorAll('.drop-target, .drop-before, .drop-after').forEach((n) => n.classList.remove('drop-target', 'drop-before', 'drop-after')); };
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');

function dropPlace(target) {
  const bar = target.closest?.('.insert');
  if (bar) return { node: bar, index: Number(bar.dataset.index) };
  const node = target.closest?.('.turn, .setup, .army-lists');
  const block = node && doc.report.blocks.find((b) => String(b.key) === node.dataset.key);
  return block ? { node, block } : { node: null, index: endIndex() };
}

// Shows the places over the move under the mouse, and says which one it is on: { block, beat, zone }.
function zoneAt(e) {
  const node = e.target.closest?.('.beat');
  const block = node && doc.report.blocks.find((b) => String(b.key) === node.closest('.turn')?.dataset.key);
  if (!block) return null;
  if (!node.querySelector(':scope > .zones')) { clearMarks(); node.append(zoneMap()); }
  const zone = document.elementFromPoint(e.clientX, e.clientY)?.closest('.zone');
  for (const z of node.querySelectorAll('.zone')) z.classList.toggle('is-over', z === zone);
  return { block, beat: block.beats[Number(node.dataset.beat)], zone: zone?.dataset.zone };
}

window.addEventListener('dragover', (e) => {
  const moving = doc?.carrying;
  if (!hasFiles(e) && !moving) return;
  e.preventDefault();
  if (!doc || document.querySelector('dialog[open]')) { e.dataTransfer.dropEffect = 'none'; return; }
  if (zoneAt(e)) return;
  clearMarks();
  if (moving) { e.dataTransfer.dropEffect = 'none'; return; }
  dropPlace(e.target).node?.classList.add('drop-target');
});
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) clearMarks(); });
window.addEventListener('drop', (e) => {
  const moving = doc?.carrying;
  if (!hasFiles(e) && !moving) return;
  e.preventDefault();
  if (!doc || document.querySelector('dialog[open]')) return;
  const spot = zoneAt(e);
  clearMarks();
  if (moving) {
    doc.carrying = null;
    if (spot?.zone) dropPhoto(moving, spot.block, spot.beat, spot.zone);
    return;
  }
  if (spot) { addPhotos(spot.block, [...e.dataTransfer.files], spot.zone ? spot : undefined); return; }
  const { block, index } = dropPlace(e.target);
  const files = [...e.dataTransfer.files];
  if (block) addPhotos(block, files); else addPhotoMoves(index, files);
});

/* ---------- home page card ---------- */

async function editCard() {
  await save();
  const { report, id } = doc;
  const photos = [...new Set(report.blocks.flatMap((b) => photosOf(b).map((p) => p.src)))];
  const card = doc.card || {
    title: report.title.replace(/^The War Garage:\s*/, ''), armies: '', image: photos[0] || '',
    summary: plainText(report.blocks.find((b) => b.type === 'setup')?.text[0] || ''),
  };
  if (card.image && !photos.includes(card.image)) photos.unshift(card.image);
  const title = el('input', { type: 'text', value: card.title, required: true });
  const armies = el('input', { type: 'text', value: card.armies, placeholder: 'High Elves and Skaven vs Orcs and Undead' });
  const summary = el('textarea', { rows: '3' }, card.summary);
  const pics = el('div', { class: 'pics' }, photos.map((src) => el('label', {},
    el('input', { type: 'radio', name: 'pic', value: src, checked: src === card.image }), el('img', { src: pictureUrl(src), alt: src }))));
  const choice = await dialog('Home page card', (close) => el('form', { onsubmit: (e) => { e.preventDefault(); close('save'); } },
    el('p', {}, doc.card ? 'This report is on the home page.' : 'This report is a draft. Add it to the home page when it is ready. That also links it to the battles before and after it.'),
    field('Title', title), field('Armies', armies), field('Summary', summary),
    el('div', { class: 'field' }, el('span', { class: 'field-label' }, 'Picture'), photos.length ? pics : 'Add a photo to the report first.'),
    el('div', { class: 'dialog-actions' },
      doc.card && button('Take off home page', () => close('remove')), el('span', { class: 'spacer' }), button('Cancel', () => close()),
      el('button', { class: 'btn is-primary' }, doc.card ? 'Update card' : 'Add to home page'))), { wide: true });
  if (!choice || doc?.id !== id) return;
  const image = pics.querySelector(':checked')?.value || '';
  const alt = image === doc.card?.image ? doc.card.alt : report.blocks.flatMap(photosOf).find((p) => p.src === image)?.alt || '';
  const next = choice === 'remove' ? null : { title: title.value.trim(), armies: armies.value.trim(), summary: summary.value.trim(), image, alt };
  await save();
  const { hash } = await api('PUT', `reports/${id}/card`, next);
  // The server may have rewritten this report's Previous / Next links; pick those up.
  const fresh = await api('GET', `reports/${id}`);
  Object.assign(doc, { hash, card: next });
  doc.report.pager = parseReport(fresh.html).pager;
  toast(next ? 'The home page is up to date.' : 'Taken off the home page.');
}

/* ---------- corrections from friends ---------- */

// Whether friends would see this report as it is now. Resolves with a sentence for the dialog.
async function onlineState(id, html) {
  const get = (path) => fetch(`${SITE}${path}?t=${Date.now()}`, { referrerPolicy: 'no-referrer' });
  try {
    const [page, tool] = await Promise.all([get(`reports/${id}/index.html`), get('suggest/index.html')]);
    if (!tool.ok) return ['The link will not work yet: the corrections page has to be published to your site first.', true];
    if (!page.ok) return ['The link will not work yet: this report has not been published to your site.', true];
    const plain = (t) => t.replace(/\r/g, '').trim();
    if (plain(await page.text()) !== plain(html)) return ['The published report is older than the one here. Friends will correct the published one, so publish first if you can.', true];
    return ['This report is published, so the link is ready to send.', false];
  } catch { return ['Could not check whether this report is published. Are you online?', true]; }
}

async function corrections() {
  await save();
  const { id, report } = doc;
  const link = `${SITE}suggest/?report=${id}`;
  const state = el('p', { class: 'link-state' }, 'Checking whether this report is published…');
  onlineState(id, writeReport(report)).then(([text, bad]) => { state.textContent = text; state.classList.toggle('is-bad', bad); });
  const address = el('input', { type: 'text', readonly: true, value: link, 'aria-label': 'Link for friends', onfocus: () => address.select() });
  const box = el('textarea', { rows: '6', placeholder: 'Paste the whole message here', 'aria-label': 'Message from a friend' });
  const problem = el('p', { class: 'link-state is-bad', role: 'alert', hidden: true });
  const packet = await dialog('Corrections', (close) => el('form', { onsubmit: (e) => {
    e.preventDefault();
    try {
      const found = unpack(box.value);
      if (found.report !== id) throw new Error(`Those corrections are for a different report (${found.report}). Open that one and paste them there.`);
      if (!found.changes.length) throw new Error('There are no corrections in that message.');
      close(found);
    } catch (err) { problem.textContent = err.message; problem.hidden = false; }
  } },
  el('div', { class: 'dialog-sub is-first' }, '1. Send friends this link'),
  el('div', { class: 'link-row field' }, address, button('Copy link', async () => {
    try { await navigator.clipboard.writeText(link); toast('Link copied.'); } catch { address.select(); toast('Press Ctrl+C to copy the link.'); }
  })),
  state,
  el('p', {}, 'They can correct the text there, then send you a message with their corrections in it. Nothing changes until you accept it here.'),
  el('div', { class: 'dialog-sub' }, '2. Paste what they send back'),
  el('div', { class: 'field' }, box), problem,
  el('div', { class: 'dialog-actions' }, button('Close', () => close()), el('button', { class: 'btn is-primary' }, 'Show the corrections'))), { wide: true });
  if (packet && doc?.id === id) await reviewCorrections(packet);
}

async function reviewCorrections({ name, changes }) {
  const d = doc;
  const slots = reportSlots(d.report);
  const rows = changes.map((change) => {
    const spot = locate(slots, change);
    const ready = !!spot && !spot.done;
    const tick = el('input', { type: 'checkbox', checked: ready, disabled: !ready });
    const [before, after] = marked(change);
    if (!change.after.length) after.append(el('em', {}, 'Remove this text'));
    const note = !spot ? 'This wording is no longer in your report, so it can’t be put in for you. Copy anything you want by hand.' : spot.done ? 'Already in your report.' : sameWords(change) ? 'The words are the same; only the bold, italic, links or paragraphs differ.' : '';
    return { change, tick, ready, node: el('div', { class: `correction${ready ? '' : ' is-stuck'}` },
      el('label', { class: 'check' }, tick, el('strong', {}, spot ? spot.slot.label : 'Text not found')), note && el('p', { class: 'note' }, note),
      el('div', { class: 'versions' }, el('div', {}, el('span', { class: 'field-label' }, ready ? 'Now' : 'Old text'), before), el('div', {}, el('span', { class: 'field-label' }, 'Suggested'), after))) };
  });
  const go = el('button', { class: 'btn is-primary' });
  const recount = () => {
    const n = rows.filter((r) => r.tick.checked).length;
    go.textContent = n ? `Put in ${n} ${n === 1 ? 'correction' : 'corrections'}` : 'Put in';
    go.disabled = !n;
  };
  const setAll = (on) => { for (const r of rows) if (r.ready) r.tick.checked = on; recount(); };
  recount();
  const ok = await dialog(name ? `Corrections from ${name}` : 'Corrections', (close) => el('form', { onsubmit: (e) => { e.preventDefault(); close(true); }, onchange: recount },
    el('p', {}, 'Untick anything you don’t want.'),
    el('div', { class: 'corrections' }, rows.map((r) => r.node)),
    el('div', { class: 'dialog-actions' }, button('Tick all', () => setAll(true)), button('Untick all', () => setAll(false)), el('span', { class: 'spacer' }), button('Cancel', () => close()), go)), { wide: true });
  if (!ok || doc !== d) return;
  const { report } = d;
  const state = () => JSON.stringify([report.title, report.blocks]);
  const old = state();
  const chosen = rows.filter((r) => r.tick.checked);
  const done = chosen.filter((r) => apply(reportSlots(report), r.change)).length;
  const now = state();
  render();
  changed();
  toast(`${done} ${done === 1 ? 'correction' : 'corrections'} put in.${done < chosen.length ? ` ${chosen.length - done} no longer fitted.` : ''}`, { action: 'Undo', onaction: () => {
    if (doc !== d) return;
    if (state() !== now) { toast('You have changed the report since, so that can’t be undone in one go.'); return; }
    [report.title, report.blocks] = JSON.parse(old);
    render();
    changed();
  } });
}

/* ---------- start ---------- */

const guard = (promise) => promise.catch((err) => { console.error(err); toast(err.message, { error: true }); });

async function route() {
  if (!await closeStyler()) { history.replaceState(null, '', `#/${doc.id}`); return; }
  await save();
  if (doc?.dirty) { history.replaceState(null, '', `#/${doc.id}`); return; } // the save failed: stay, so nothing is lost
  const id = location.hash.match(/^#\/([\w-]+)$/)?.[1];
  if (!id) { await showHome(); return; }
  await openReport(id);
  await refreshSources();
  render();
}

window.addEventListener('hashchange', () => guard(route()));
window.addEventListener('beforeunload', (e) => { if (doc?.dirty || doc?.saving) { save(); e.preventDefault(); } });
window.addEventListener('unhandledrejection', (e) => toast(e.reason?.message || 'Something went wrong.', { error: true }));
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && doc) { e.preventDefault(); if (!document.querySelector('dialog[open]')) save(); }
});
document.execCommand('defaultParagraphSeparator', false, 'p');
guard(route());
