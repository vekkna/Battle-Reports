// The Style panel: changes the fonts and colours of one report, showing the result on the page straight away.
//
// ../style.css lists every setting, with its original value, in the :root block at the top.
// A report keeps only the settings that differ, in its own page (see report.js).
import { button, dialog, el, field, toast } from './ui.js';

// The first two groups are files in ../fonts, so they look the same to everyone. The rest come from the visitor's own device.
const FONTS = [
  ['Medieval and fantasy', [
    ['Almendra', 'Almendra, "Palatino Linotype", Palatino, Georgia, serif'],
    ['Cinzel', 'Cinzel, "Palatino Linotype", Palatino, Georgia, serif'],
    ['MedievalSharp', 'MedievalSharp, "Palatino Linotype", Palatino, Georgia, serif'],
    ['Pirata One', '"Pirata One", "Palatino Linotype", Palatino, Georgia, serif'],
    ['Uncial Antiqua', '"Uncial Antiqua", "Palatino Linotype", Palatino, Georgia, serif']]],
  ['Sci-fi', [
    ['Audiowide', 'Audiowide, Verdana, Geneva, sans-serif'],
    ['Black Ops One', '"Black Ops One", Impact, "Arial Black", sans-serif'],
    ['Exo 2', '"Exo 2", "Trebuchet MS", Arial, sans-serif'],
    ['Orbitron', 'Orbitron, Verdana, Geneva, sans-serif']]],
  ['Everyday (can vary on phones)', [
    ['Impact', 'Impact, "Arial Narrow Bold", "Arial Black", sans-serif'],
    ['Palatino', '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif'],
    ['Arial', 'Arial, Helvetica, sans-serif'],
    ['Arial Black', '"Arial Black", "Arial Bold", Gadget, sans-serif'],
    ['Bahnschrift', 'Bahnschrift, "DIN Alternate", "Franklin Gothic Medium", sans-serif'],
    ['Cambria', 'Cambria, Georgia, serif'],
    ['Comic Sans', '"Comic Sans MS", "Comic Sans", "Chalkboard SE", cursive'],
    ['Courier', '"Courier New", Courier, monospace'],
    ['Franklin Gothic', '"Franklin Gothic Medium", "Arial Narrow", Arial, sans-serif'],
    ['Georgia', 'Georgia, "Times New Roman", serif'],
    ['Handwriting', '"Segoe Script", "Bradley Hand", "Snell Roundhand", cursive'],
    ['Segoe', '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif'],
    ['Times', '"Times New Roman", Times, serif'],
    ['Trebuchet', '"Trebuchet MS", Tahoma, sans-serif'],
    ['Verdana', 'Verdana, Geneva, sans-serif']]],
];

const SETTINGS = [
  ['Fonts', [
    ['--heading-font', 'Headings', 'font'], ['--body-font', 'Main text', 'font'], ['--label-font', 'Small labels and links', 'font'],
    ['--text-size', 'Text size', 'size', 0.8, 1.4], ['--heading-size', 'Heading size', 'size', 0.6, 1.3], ['--heading-case', 'Headings in capitals', 'capitals']]],
  ['Text colours', [
    ['--ink', 'Main text', 'color'], ['--title-ink', 'Title', 'color'], ['--turn-ink', 'Turn headings', 'color'],
    ['--box-ink', 'Intro box heading', 'color'], ['--result-ink', 'Result', 'color']]],
  ['Other colours', [
    ['--red', 'Main accent', 'color'], ['--yellow', 'Second accent', 'color'], ['--bar', 'Title and heading bars', 'color'],
    ['--paper', 'Paper', 'color'], ['--tint', 'Intro box and home page cards', 'color'], ['--page', 'Around the page', 'color']]],
];

// Each look starts from the original and changes these.
const LOOKS = [
  ['Original', {}],
  ['Parchment', { '--page': '#b79f74', '--paper': '#f4e7c5', '--tint': '#e8d5a4', '--ink': '#33210f', '--red': '#7d2a1a', '--yellow': '#d9a441', '--bar': '#3b2413', '--title-ink': '#f8ecd0', '--turn-ink': '#f8ecd0', '--box-ink': '#f8ecd0', '--result-ink': '#f8ecd0', '--heading-font': 'Georgia, "Times New Roman", serif' }],
  ['Night battle', { '--page': '#0e1014', '--paper': '#1d2027', '--tint': '#2a2f39', '--ink': '#e9e6dd', '--red': '#e8604a', '--yellow': '#f0b429', '--bar': '#08090b' }],
  ['Greenskin', { '--page': '#a9b394', '--paper': '#f5f6ea', '--tint': '#dfe5c8', '--ink': '#1a2112', '--red': '#3f7a2c', '--yellow': '#e3b505', '--bar': '#1c2a14' }],
  ['Winter', { '--page': '#b9c8d4', '--paper': '#f7fafc', '--tint': '#dfe9f0', '--ink': '#14212c', '--red': '#24608f', '--yellow': '#a9d6ee', '--bar': '#12283a', '--heading-font': 'Bahnschrift, "DIN Alternate", "Franklin Gothic Medium", sans-serif' }],
];

// Text and the colour behind it.
const PAIRS = [['--ink', '--paper', 'main text on the paper'], ['--ink', '--tint', 'main text in the boxes'], ['--title-ink', '--bar', 'title'], ['--turn-ink', '--bar', 'turn headings'],
  ['--box-ink', '--red', 'intro box heading'], ['--result-ink', '--bar', 'result'], ['--yellow', '--bar', 'second accent on the bars'], ['--red', '--tint', 'army names on the home page']];

const root = document.documentElement;
const settingsIn = (css = '') => Object.fromEntries([...css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

const brightness = (hex) => {
  const [r, g, b] = [1, 3, 5].map((k) => { const c = parseInt(hex.slice(k, k + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [brightness(a), brightness(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
const onTop = (color) => (contrast(color, '#000000') > contrast(color, '#ffffff') ? '#000000' : '#ffffff');

// Colours that follow from the chosen ones, so nothing disappears into its background.
const WIDE = /^"?(Audiowide|Orbitron|Uncial Antiqua)/; // fonts whose headings need to be smaller on a phone
const follow = (s) => ({ ...s, '--phone-heading': WIDE.test(s['--heading-font']) ? '0.8' : '1', '--badge-ink': onTop(s['--yellow']), '--page-ink': onTop(s['--page']), '--line': brightness(s['--paper']) < 0.2 ? s['--ink'] : '#000000' });

let current = null; // the open panel

// Shows a report's style on this page. {} is the original look.
export function showStyle(style) {
  for (const name of [...root.style].filter((n) => n.startsWith('--'))) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(style)) root.style.setProperty(name, value);
}

// Closes the panel if it is open. Resolves to false if the user would rather keep editing.
export const closeStyler = async ({ ask = true } = {}) => !current || (await current.leave(ask));

export async function openStyler(style, onsave) {
  if (current) { current.focus(); return; }
  current = { focus: () => {}, leave: async () => true };
  try { await build(style, onsave); } catch (err) { current = null; toast(err.message, { error: true }); }
}

async function build(style, onsave) {
  const res = await fetch('/style.css', { cache: 'no-store' });
  if (!res.ok) throw new Error('style.css could not be opened.');
  const css = await res.text();
  for (const [, list] of FONTS.slice(0, 2)) for (const [name] of list) document.fonts.load(`1em "${name}"`).catch(() => {}); // ready for the lists
  const original = settingsIn(css.match(/:root\s*\{([^}]*)\}/)?.[1]);
  const saved = follow({ ...original, ...style });
  let now = { ...saved };
  const differs = () => Object.keys(now).some((k) => now[k] !== saved[k]);
  const leaving = (e) => { if (differs()) e.preventDefault(); };
  const changes = (all) => Object.fromEntries(Object.entries(all).filter(([k, v]) => k in original && v !== original[k]));

  const warning = el('p', { class: 'link-state is-bad', role: 'status', hidden: true });
  const body = el('div', { class: 'styler-body' });
  const show = () => {
    now = follow(now);
    for (const [k, v] of Object.entries(now)) root.style.setProperty(k, v);
    const faint = PAIRS.filter(([a, b]) => contrast(now[a], now[b]) < 3).map((p) => p[2]);
    warning.hidden = !faint.length;
    warning.textContent = `Hard to read: ${faint.join(', ')}. Pick colours that differ more.`;
  };
  const set = (key, value) => { now = { ...now, [key]: value }; show(); };

  const inputs = {
    font: (key) => {
      const option = ([name, stack]) => { const o = el('option', { value: stack }, name); o.style.fontFamily = stack; return o; };
      const known = FONTS.some(([, list]) => list.some(([, stack]) => stack === now[key]));
      const node = el('select', { onchange: () => { set(key, node.value); node.style.fontFamily = node.value; } },
        !known && option(['Current', now[key]]), FONTS.map(([label, list]) => el('optgroup', { label }, list.map(option))));
      node.value = now[key];
      node.style.fontFamily = now[key];
      return node;
    },
    size: (key, min, max) => {
      const node = el('input', { type: 'range', min: String(min), max: String(max), step: '0.05', oninput: () => set(key, node.value) });
      node.value = now[key];
      return node;
    },
    color: (key) => {
      const node = el('input', { type: 'color', oninput: () => set(key, node.value) });
      node.value = now[key];
      return node;
    },
  };
  const draw = () => {
    const top = body.scrollTop;
    body.replaceChildren(
      el('div', { class: 'group-title' }, 'Ready-made looks'),
      el('div', { class: 'looks' }, LOOKS.map(([name, changes]) => {
        const look = { ...original, ...changes };
        const chip = el('button', { type: 'button', class: 'look', onclick: () => { now = look; show(); draw(); } }, el('span', {}, name));
        Object.assign(chip.style, { background: look['--bar'], color: look['--title-ink'], borderColor: look['--red'], fontFamily: look['--heading-font'] });
        return chip;
      })),
      ...SETTINGS.flatMap(([title, rows]) => [el('div', { class: 'group-title' }, title), ...rows.map(([key, label, kind, ...range]) => {
        if (kind === 'capitals') {
          const tick = el('input', { type: 'checkbox', checked: now[key] === 'uppercase', onchange: () => set(key, tick.checked ? 'uppercase' : 'none') });
          return el('label', { class: 'check' }, tick, label);
        }
        return kind === 'color' ? el('label', { class: 'colour-row' }, inputs.color(key), label) : field(label, inputs[kind](key, ...range));
      })]));
    body.scrollTop = top;
  };
  draw();
  show();

  const close = () => {
    showStyle(changes(saved));
    window.removeEventListener('beforeunload', leaving);
    document.body.classList.remove('is-styling');
    panel.remove();
    current = null;
  };
  const leave = async (ask) => {
    if (ask && differs() && !await dialog('Close without saving the style?', (end) => [el('p', {}, 'The report goes back to how it looked before.'),
      el('div', { class: 'dialog-actions' }, button('Keep editing', () => end(false)), button('Close without saving', () => end(true), { class: 'btn is-primary' }))])) return false;
    if (current) close();
    return true;
  };
  const save = () => {
    Object.assign(saved, now);
    close();
    onsave(changes(saved));
    toast('Style saved for this report.');
  };
  const panel = el('aside', { class: 'styler', 'aria-label': 'Style', tabindex: '-1' },
    el('div', { class: 'dialog-title' }, 'Style'), body, warning,
    el('div', { class: 'styler-actions' }, button('Cancel', () => leave(true)), button('Save style', save, { class: 'btn is-primary' })));
  window.addEventListener('beforeunload', leaving);
  document.body.classList.add('is-styling');
  document.body.append(panel);
  current = { focus: () => panel.focus(), leave };
  panel.focus();
}
