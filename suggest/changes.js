// Corrections to a report's text: finding them, packing them into a message, and putting them into the report.
// Shared by the friends' page (suggest.js) and the editor.
//
// A "slot" is one piece of text: { kind: 'text' | 'line', at, label, get(), set(paragraphs) }.
// A "change" is { kind, at, before: [paragraphs], after: [paragraphs] }. It is found again by its old wording,
// so it still works if other parts of the report have been edited in the meantime.
import { photosOf, plainText, readParagraphs } from '../editor/report.js';

const START = '[[WARGARAGE:';
const LIMIT = 500; // more changes than anyone would send

/* ---------- comparing ---------- */

// Lines up two lists. Returns runs of { same, a: [...], b: [...] }.
export function compare(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
  const runs = [];
  const add = (same, p, q) => {
    const last = runs.at(-1);
    if (last?.same === same) { last.a.push(...p); last.b.push(...q); } else runs.push({ same, a: [...p], b: [...q] });
  };
  if (head) add(true, a.slice(0, head), b.slice(0, head));
  if (x.length * y.length > 4e6) add(false, x, y);
  else {
    const best = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i][j] = x[i] === y[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) add(true, [x[i++]], [y[j++]]);
      else if (j >= y.length || (i < x.length && best[i + 1][j] >= best[i][j + 1])) add(false, [x[i++]], []);
      else add(false, [], [y[j++]]);
    }
  }
  if (tail) add(true, a.slice(a.length - tail), b.slice(b.length - tail));
  return runs;
}

// The changes that turn `before` into `after` within one slot, each as small as possible.
export function changesIn({ kind, at }, before, after) {
  const runs = compare(before, after);
  return runs.flatMap((run, n) => {
    if (run.same) return [];
    if (run.a.length === run.b.length) return run.a.map((p, i) => ({ kind, at, before: [p], after: [run.b[i]] }));
    if (run.a.length) return [{ kind, at, before: run.a, after: run.b }];
    // Only new paragraphs: keep a neighbour with them, to show where they go.
    const [above, below] = [runs[n - 1]?.a.at(-1), runs[n + 1]?.a[0]];
    if (above !== undefined) return [{ kind, at, before: [above], after: [above, ...run.b] }];
    if (below !== undefined) return [{ kind, at, before: [below], after: [...run.b, below] }];
    return [{ kind, at, before: [], after: run.b }];
  });
}

/* ---------- finding and applying ---------- */

function find(slots, { kind, at }, wanted) {
  const all = slots.filter((s) => s.kind === kind).sort((a, b) => (b.at === at) - (a.at === at));
  for (const slot of all) {
    const now = slot.get();
    if (!wanted.length) { if (slot.at === at && !now.length) return { slot, index: 0 }; continue; }
    const index = now.findIndex((_, i) => wanted.every((p, n) => now[i + n] === p));
    if (index >= 0) return { slot, index };
  }
  return null;
}

// Where a change belongs now: { slot, index }, { slot, done: true } if it has been made already, or null if the text is gone.
export function locate(slots, change) {
  const made = () => { const spot = change.after.length ? find(slots, change, change.after) : null; return spot && { slot: spot.slot, done: true }; };
  // When one wording contains the other, look for the longer one first.
  return change.after.length > change.before.length ? made() || find(slots, change, change.before) : find(slots, change, change.before) || made();
}

export function apply(slots, change) {
  const spot = locate(slots, change);
  if (!spot || spot.done) return false;
  const next = [...spot.slot.get()];
  next.splice(spot.index, change.before.length, ...change.after);
  spot.slot.set(next);
  return true;
}

// Every piece of text in a report, in page order.
export function reportSlots(report) {
  const slots = [];
  const line = (label, holder, key) => slots.push({ kind: 'line', at: '', label, get: () => [holder[key]], set: ([v]) => { holder[key] = v; } });
  const text = (label, holder) => slots.push({ kind: 'text', at: photosOf(holder)[0]?.src || '', label, get: () => holder.text, set: (v) => { holder.text = v; } });
  let [turn, move] = [0, 0];
  line('Title', report, 'title');
  for (const b of report.blocks) {
    if (b.type === 'heading') { turn++; move = 0; line('Turn heading', b, 'name'); }
    if (b.type === 'setup') { line('First heading', b, 'heading'); text('Introduction', b); }
    if (b.type === 'turn') {
      const name = `Move ${turn ? `${turn}.` : ''}${++move}`;
      b.beats.forEach((beat, i) => text(b.beats.length > 1 ? `${name}, photo ${i + 1}` : name, beat));
    }
    if (b.type === 'map' && b.caption) line('Map caption', b, 'caption');
    if (b.type === 'lists') { line('Army lists heading', b, 'heading'); for (const l of b.lists) if (l.name) line('Army list name', l, 'name'); }
    if (b.type === 'result') { line('Result heading', b, 'heading'); text('Result', b); }
  }
  return slots;
}

/* ---------- the message ---------- */

export function pack({ report, title, name, changes }) {
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, report, name, changes }));
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  const code = btoa(raw);
  const n = changes.length;
  return `${n} ${n === 1 ? 'correction' : 'corrections'} to ${title}${name ? ` from ${name}` : ''}\n\n`
    + 'To use this: copy this whole message, open the report in the Battle Report Editor, click Corrections and paste it in.\n\n'
    + `${START}${code.length}:\n${code.match(/.{1,60}/g).join('\n')}\n]]`;
}

const strings = (v) => Array.isArray(v) && v.length <= LIMIT && v.every((s) => typeof s === 'string');

// The message comes from outside, so nothing in it is trusted: only plain words, bold and italic get through,
// and links only if they were already in the text being replaced.
function clean(change) {
  if (!change || !['text', 'line'].includes(change.kind) || typeof change.at !== 'string' || !strings(change.before) || !strings(change.after)) return null;
  const { kind, at, before } = change;
  if (kind === 'line') {
    const after = change.after.map((s) => s.replace(/\s+/g, ' ').trim());
    return before.length === 1 && after.length === 1 && after[0] ? { kind, at, before, after } : null;
  }
  const parse = (html) => new DOMParser().parseFromString(html, 'text/html').body;
  const links = new Set(before.flatMap((html) => [...parse(html).querySelectorAll('a')].map((a) => a.getAttribute('href'))));
  const after = change.after.flatMap((html) => {
    const body = parse(html);
    for (const a of body.querySelectorAll('a')) if (!links.has(a.getAttribute('href'))) a.replaceWith(...a.childNodes);
    for (const n of body.querySelectorAll('script, style, template, iframe, noscript, textarea, title')) n.remove();
    return readParagraphs(body);
  });
  return { kind, at, before, after };
}

export function unpack(message) {
  const start = message.lastIndexOf(START);
  if (start < 0) throw new Error('There are no corrections in that text. Copy the whole message you were sent, from the first line to the last.');
  const [, size, rest] = message.slice(start + START.length).match(/^\s*(\d+)\s*:([\s\S]*)$/) || [];
  const code = (rest || '').split(']]')[0].replace(/[^A-Za-z0-9+/=]/g, ''); // email adds line breaks and ">" marks
  let data;
  try {
    if (code.length !== Number(size)) throw new Error();
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(code), (c) => c.charCodeAt(0))));
  } catch { throw new Error('Part of that message is missing or has been altered. Copy all of it, right to the end, or ask for it to be sent again.'); }
  if (data?.v !== 1 || typeof data.report !== 'string' || !Array.isArray(data.changes)) throw new Error('Those corrections could not be read. Ask for them to be sent again.');
  return {
    report: data.report,
    name: typeof data.name === 'string' ? data.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '',
    changes: data.changes.slice(0, LIMIT).map(clean).filter((c) => c && JSON.stringify(c.before) !== JSON.stringify(c.after)),
  };
}

/* ---------- showing a change ---------- */

// Headings are stored as plain words, paragraphs as HTML.
const words = (kind, paragraphs) => paragraphs.map((p) => (kind === 'line' ? p : plainText(p))).join('\n\n').split(/(\s+)/).filter(Boolean);

// Two versions of the text with the differing words marked. Returns [before, after] as DOM nodes.
export function marked(change) {
  const runs = compare(words(change.kind, change.before), words(change.kind, change.after));
  // A lone space between two changed words reads better as part of the change.
  for (let i = runs.length - 2; i > 0; i--) {
    if (runs[i].same && !runs[i].a.join('').trim() && !runs[i].a.join('').includes('\n')) {
      const [l, m, r] = runs.slice(i - 1, i + 2);
      runs.splice(i - 1, 3, { same: false, a: [...l.a, ...m.a, ...r.a], b: [...l.b, ...m.b, ...r.b] });
      i--;
    }
  }
  return ['a', 'b'].map((side) => {
    const node = document.createElement('div');
    for (const run of runs) {
      const text = run[side].join('');
      if (!text) continue;
      if (run.same) node.append(text);
      else { const mark = document.createElement(side === 'a' ? 'del' : 'ins'); mark.textContent = text; node.append(mark); }
    }
    return node;
  });
}
export const sameWords = (change) => words(change.kind, change.before).join('') === words(change.kind, change.after).join('');
