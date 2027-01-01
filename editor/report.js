// Reads a report's index.html into a list of blocks, and writes the blocks back as HTML
// laid out the same way as the hand-made reports.
import { frameOf, layOut, shareOf } from './place.js';

const WIDTH = 120;
const ENTITIES = { '’': '&rsquo;', '‘': '&lsquo;', '“': '&ldquo;', '”': '&rdquo;', '–': '&ndash;', '—': '&mdash;', '…': '&hellip;', '\u00a0': '&nbsp;' };
const INLINE = { STRONG: 'strong', B: 'strong', EM: 'em', I: 'em' };
const PARAGRAPH = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|SECTION|ARTICLE|PRE)$/;

// A move is a list of beats: each one is a photo (or several) with the text that belongs beside it.
export const makeBeat = (photos = [], text = []) => ({ photos, text });
export const photosOf = (b) => (b.beats ? b.beats.flatMap((beat) => beat.photos) : b.photos || []);
export const textOf = (b) => (b.beats ? b.beats.flatMap((beat) => beat.text) : b.text || []);

let nextKey = 1;
export const makeBlock = (type, fields = {}) => ({
  key: nextKey++, type,
  ...(type === 'turn' ? { beats: [makeBeat()] } : {}),
  ...(type === 'lists' ? { heading: 'Army Lists', lists: [] } : {}),
  ...(type === 'map' ? { tag: 'figure', src: '', alt: '', caption: '' } : {}),
  ...fields,
});

const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escapeAttr = (s) => escapeText(s).replace(/"/g, '&quot;');
const entities = (html) => html.replace(/[’‘“”–—…\u00a0]/g, (c) => ENTITIES[c]);
export const plainText = (html) => new DOMParser().parseFromString(html, 'text/html').body.textContent;

/* ---------- text ---------- */

// Inline HTML of a node, keeping only bold, italic, links and line breaks.
function inline(node) {
  if (node.nodeType === Node.TEXT_NODE) return escapeText(node.data.replace(/[\s\u00a0]+/g, ' '));
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  if (node.tagName === 'BR') return '<br>';
  const inner = [...node.childNodes].map(inline).join('');
  if (INLINE[node.tagName] && inner.trim()) return `<${INLINE[node.tagName]}>${inner}</${INLINE[node.tagName]}>`;
  if (node.tagName === 'A' && /^(https?:|mailto:|\.|\/|#|[\w-]+[./])/i.test(node.getAttribute('href') || '') && !/^(javascript|data):/i.test(node.getAttribute('href'))) {
    return `<a href="${escapeAttr(node.getAttribute('href'))}">${inner}</a>`;
  }
  return inner;
}

const tidy = (html) => html.replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');

// The paragraphs inside an element, as inline HTML strings.
export function readParagraphs(root) {
  const out = [];
  let run = '';
  const flush = () => { if (tidy(run)) out.push(tidy(run)); run = ''; };
  for (const node of root.childNodes) {
    if (node.nodeType === Node.ELEMENT_NODE && PARAGRAPH.test(node.tagName)) {
      flush();
      out.push(...readParagraphs(node));
    } else run += inline(node);
  }
  flush();
  return out;
}

export const readLine = (el) => el.textContent.replace(/\s+/g, ' ').trim();

/* ---------- reading ---------- */

export const listAlt = (name) => (name ? `Army list: ${name}` : 'Army list');
// A cropped picture remembers its original: data-crop="left top width height images/original.jpg".
// One with marks or erased parts also keeps those: data-clean is the whole photo after erasing, data-marks the arrows and
// so on, placed in pixels of the original. Its data-crop is then "0 0 1 1 images/original.jpg" if it is not cropped.
function photo(img) {
  const crop = (img.getAttribute('data-crop') || '').match(/^([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) (\S.*)$/);
  let marks;
  try { marks = JSON.parse(img.getAttribute('data-marks')); } catch { /* damaged: show the photo as it is */ }
  const clean = img.getAttribute('data-clean');
  return {
    src: img.getAttribute('src') || '', alt: img.getAttribute('alt') || '',
    ...(crop ? { crop: { box: crop.slice(1, 5).map(Number), from: crop[5] } } : {}),
    ...(crop && clean ? { clean } : {}),
    ...(crop && Array.isArray(marks) && marks.length ? { marks } : {}),
  };
}

// See place.js for what the places and sizes mean.
function readPlace(img, row) {
  const has = (node, names) => names.find((n) => node?.classList.contains(`is-${n}`));
  const size = (node, name) => Number((node.getAttribute('style') || '').match(new RegExp(`${name}:\\s*([\\d.]+)`))?.[1]) || 0;
  const group = img.closest('.photos');
  const side = has(row, ['left', 'right', 'both']);
  const end = side === 'both' && has(group, ['end']);
  const inRow = has(group, ['over', 'under', 'wide']);
  const place = inRow || (side === 'both' ? (end ? 'right' : 'left') : side);
  const w = inRow ? size(img, '--w') : size(row, end ? '--photo-end' : '--photo') / 100;
  return { ...(place ? { place } : {}), ...(w > 0 && w <= 1 ? { w } : {}) };
}
const readBeat = (el) => makeBeat([...el.querySelectorAll('img')].map((img) => ({ ...photo(img), ...readPlace(img, el) })), [...el.querySelectorAll('.caption')].flatMap(readParagraphs));
// Whether a move, or one beat of it, holds only what this editor can write back.
const isBeat = (el) => [...el.children].every((c) => c.matches('img, .photos, .caption, .words')) && [...el.querySelectorAll('.words > *')].every((c) => c.matches('.photos, .caption'));

function readBlock(el) {
  const only = (selector) => [...el.children].every((c) => c.matches(selector));
  if (el.matches('section.setup') && only('h2, p, img')) {
    return makeBlock('setup', {
      heading: readLine(el.querySelector('h2') || el.ownerDocument.createElement('h2')),
      text: [...el.querySelectorAll('p')].flatMap(readParagraphs),
      photos: [...el.querySelectorAll('img')].map(photo),
    });
  }
  if (el.matches('.turn-heading') && only('strong, b, em, i')) return makeBlock('heading', { name: readLine(el) });
  if (el.matches('section.turn') && isBeat(el)) return makeBlock('turn', { beats: [readBeat(el)] });
  if (el.matches('section.turn') && only('.beat') && [...el.children].every(isBeat)) {
    return makeBlock('turn', { beats: [...el.children].map(readBeat) });
  }
  if (el.matches('.map') && only('img, .map-caption') && el.querySelectorAll('img').length === 1) {
    const caption = el.querySelector('.map-caption');
    return makeBlock('map', { tag: el.tagName.toLowerCase(), ...photo(el.querySelector('img')), caption: caption ? readLine(caption) : '' });
  }
  if (el.matches('.army-lists') && only('h2, .lists') && [...el.querySelectorAll('.lists > *')].every((f) => f.matches('figure') && f.querySelectorAll('img').length === 1)) {
    return makeBlock('lists', {
      heading: readLine(el.querySelector('h2') || el.ownerDocument.createElement('h2')),
      lists: [...el.querySelectorAll('figure')].map((f) => ({ ...photo(f.querySelector('img')), name: readLine(f.querySelector('figcaption') || f.ownerDocument.createElement('p')) })),
    });
  }
  if (el.matches('footer') && only('h2, p')) {
    return makeBlock('result', { heading: readLine(el.querySelector('h2') || el.ownerDocument.createElement('h2')), text: [...el.querySelectorAll('p')].flatMap(readParagraphs) });
  }
  return makeBlock('raw', { html: el.outerHTML }); // hand-written extras are kept exactly as they are
}

// A report's own fonts and colours are kept in its head, as settings that replace the ones at the top of style.css.
const STYLE = /    <style id="report-style">[\s\S]*?<\/style>\n/;
const isSetting = ([name, value]) => /^--[a-z-]+$/.test(name) && /^[\w\s#.,"%-]{1,200}$/.test(value);
const readStyle = (head) => Object.fromEntries([...(head.match(STYLE)?.[0] || '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]).filter(isSetting));
function writeStyle(head, style) {
  const lines = Object.entries(style).filter(isSetting).map(([name, value]) => `        ${name}: ${value};\n`);
  const block = lines.length ? `    <style id="report-style">\n      :root {\n${lines.join('')}      }\n    </style>\n` : '';
  return head.replace(STYLE, '').replace(/^[ \t]*<\/head>/m, (end) => block + end);
}

export function parseReport(html) {
  const text = html.replace(/\r\n/g, '\n');
  const start = text.indexOf('<main class="report">');
  const end = text.lastIndexOf('</main>') + '</main>'.length;
  const main = new DOMParser().parseFromString(text, 'text/html').querySelector('main.report');
  const pager = text.slice(start, end).match(/<nav class="pager">[\s\S]*?<\/nav>/);
  const report = {
    before: text.slice(0, start), after: text.slice(end), crlf: html.includes('\r\n'),
    pager: pager ? pager[0] : '<nav class="pager">\n      </nav>',
    title: '', style: readStyle(text.slice(0, start)), blocks: [],
  };
  for (const el of main.children) {
    if (el.matches('header') && !report.title) report.title = readLine(el.querySelector('h1') || el);
    else if (!el.matches('nav.pager')) report.blocks.push(readBlock(el));
  }
  return report;
}

/* ---------- writing ---------- */

function wrap(html, indent) {
  const words = entities(html).replace(/<[^>]*>/g, (tag) => tag.replace(/ /g, '\u0001')).split(/ +/);
  const lines = [];
  let line = ' '.repeat(indent) + words.shift();
  for (const word of words) {
    if (line.length + 1 + word.length > WIDTH) { lines.push(line); line = ' '.repeat(indent + 2) + word; } else line += ` ${word}`;
  }
  return [...lines, line].join('\n').replace(/\u0001/g, ' ');
}

const imgTag = ({ src, alt, crop, clean, marks }, indent, w) => `${' '.repeat(indent)}<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"${crop ? ` data-crop="${escapeAttr([...crop.box, crop.from].join(' '))}"` : ''}${clean ? ` data-clean="${escapeAttr(clean)}"` : ''}${marks?.length ? ` data-marks="${escapeAttr(JSON.stringify(marks))}"` : ''}${w ? ` style="--w: ${Math.round(w * 100) / 100}"` : ''}>`;
const paragraphs = (text, indent, open = '<p>') => (text.length ? text : ['']).map((t) => wrap(`${open}${t}</p>`, indent));

function writeBeat(beat, indent, isFirst) {
  const pad = ' '.repeat(indent);
  const { main, end, over, under, wide } = layOut(beat);
  const column = (photos, cls) => (photos.length ? [`${pad}<div class="photos${cls}">`, ...photos.map((p) => imgTag(p, indent + 2)), `${pad}</div>`] : []);
  const row = (photos, cls, n) => (photos.length ? [`${' '.repeat(n)}<div class="photos ${cls}" style="--each: ${shareOf(photos)}">`, ...photos.map((p) => imgTag(p, n + 2, p.w)), `${' '.repeat(n)}</div>`] : []);
  const caption = (n) => [`${' '.repeat(n)}<div class="caption${isFirst ? '' : ' is-more'}">`, ...paragraphs(beat.text, n + 2), `${' '.repeat(n)}</div>`];
  return [
    ...(main.length > 1 ? column(main, '') : main.map((p) => imgTag(p, indent))),
    ...(over.length || under.length ? [`${pad}<div class="words">`, ...row(over, 'is-over', indent + 2), ...caption(indent + 2), ...row(under, 'is-under', indent + 2), `${pad}</div>`] : caption(indent)),
    ...column(end, ' is-end'), ...row(wide, 'is-wide', indent)];
}

const openTag = (tag, cls, beat) => {
  const frame = frameOf(beat);
  return `<${tag} class="${cls}${frame.cls ? ` ${frame.cls}` : ''}"${frame.style ? ` style="${frame.style}"` : ''}>`;
};

function writeBlock(b) {
  switch (b.type) {
    case 'setup': return [
      '      <section class="setup">', wrap(`<h2>${escapeText(b.heading)}</h2>`, 8), ...paragraphs(b.text, 8, '<p class="intro">'),
      ...b.photos.map((p) => imgTag(p, 8)), '      </section>'];
    case 'heading': return [wrap(`<h2 class="turn-heading">${escapeText(b.name)}</h2>`, 6)];
    case 'turn': return [
      ...(b.beats.length === 1 ? [`      ${openTag('section', 'turn', b.beats[0])}`, ...writeBeat(b.beats[0], 8, true)]
        : ['      <section class="turn">', ...b.beats.flatMap((beat, i) => [`        ${openTag('div', 'beat', beat)}`, ...writeBeat(beat, 10, i === 0), '        </div>'])]),
      '      </section>'];
    case 'map': return !b.src ? [] : [
      `      <${b.tag} class="map">`, imgTag(b, 8),
      ...(b.caption ? [wrap(`<${b.tag === 'figure' ? 'figcaption' : 'p'} class="map-caption">${escapeText(b.caption)}</${b.tag === 'figure' ? 'figcaption' : 'p'}>`, 8)] : []),
      `      </${b.tag}>`];
    case 'lists': return !b.lists.length ? [] : [ // each picture links to itself, so a click shows it full size
      '      <aside class="army-lists">', wrap(`<h2>${escapeText(b.heading)}</h2>`, 8), '        <div class="lists">',
      ...b.lists.flatMap((l) => ['          <figure>', `            <a href="${escapeAttr(l.src)}">${imgTag(l, 0)}</a>`,
        ...(l.name ? [wrap(`<figcaption>${escapeText(l.name)}</figcaption>`, 12)] : []), '          </figure>']),
      '        </div>', '      </aside>'];
    case 'result': return ['      <footer>', wrap(`<h2>${escapeText(b.heading)}</h2>`, 8), ...paragraphs(b.text, 8), '      </footer>'];
    default: return [`      ${b.html}`];
  }
}

// Placed photos need the style.css that came with them, so ask for it by number in case a visitor's browser has kept an older one.
const withNewStyles = (head, blocks) => (blocks.some((b) => photosOf(b).some((p) => p.place || p.w)) ? head.replace(/style\.css\?v=[0-4]"/, 'style.css?v=5"') : head);

export function writeReport(report) {
  const title = wrap(escapeText(report.title), 0).replace(/\n\s*/g, ' ');
  const html = [
    writeStyle(withNewStyles(report.before, report.blocks), report.style).replace(/<title>[\s\S]*?<\/title>/, () => `<title>${title}</title>`) + '<main class="report">',
    '      <header>', `        <h1>${title}</h1>`, '      </header>',
    ...report.blocks.flatMap(writeBlock),
    `      ${report.pager}`,
    `    </main>${report.after}`,
  ].join('\n');
  return report.crlf ? html.replace(/\n/g, '\r\n') : html;
}
