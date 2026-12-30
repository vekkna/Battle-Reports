// Shows a published report with its text open for editing. Nothing here can change the site:
// the corrections go into a message, which the friend sends to the author.
import { button, dialog, el, field, toast } from '../editor/ui.js';
import { readLine, readParagraphs } from '../editor/report.js';
import { apply, changesIn, pack } from './changes.js';

const app = document.getElementById('app');
const id = new URLSearchParams(location.search).get('report') || '';
const draftKey = `corrections:${id}`;
const LINES = 'header h1, .setup > h2, .turn-heading, .map-caption, .army-lists > h2, .lists figcaption, footer > h2';

// This visitor's unsent corrections. Some browsers block storage; the page still works without it.
const draft = {
  load() { try { return JSON.parse(localStorage.getItem(draftKey)) || {}; } catch { return {}; } },
  save(value) { try { localStorage.setItem(draftKey, JSON.stringify(value)); } catch { /* not kept */ } },
};

const notice = (title, text) => app.replaceChildren(el('main', { class: 'report' }, el('header', {}, el('h1', {}, title)), el('p', { class: 'notice' }, text)));

async function load() {
  if (!/^[\w-]+$/.test(id)) { notice('Link not complete', 'Part of this link is missing. Ask for it to be sent again.'); return; }
  const base = new URL(`../reports/${id}/`, location.href);
  const res = await fetch(new URL('index.html', base), { cache: 'no-cache' });
  const page = res.ok && new DOMParser().parseFromString(await res.text(), 'text/html');
  const main = page && page.querySelector('main.report');
  if (!main) { notice('Report not found', 'This report is not online yet, or it has been moved. Ask whoever sent you the link.'); return; }
  const style = page.querySelector('#report-style'); // the report's own fonts and colours
  if (style) document.head.append(document.adoptNode(style));
  open(document.adoptNode(main), base);
}

/* ---------- making the text editable ---------- */

function open(main, base) {
  main.querySelector('.pager')?.remove();
  for (const link of main.querySelectorAll('.lists a')) link.replaceWith(...link.childNodes);
  const at = (node) => node.closest('.beat, .turn, .setup')?.querySelector('img')?.dataset.src || '';
  for (const img of main.querySelectorAll('img')) {
    img.dataset.src = img.getAttribute('src');
    img.src = new URL(img.getAttribute('src'), base);
  }
  const title = readLine(main.querySelector('h1'));
  const saved = draft.load();
  let name = saved.name || '';
  const slots = [];
  const count = el('span', { class: 'status', role: 'status' });
  const send = button('Send corrections', () => share(), { class: 'btn is-primary' });
  const reset = button('Start again', async () => {
    const sure = await dialog('Start again?', (close) => [el('p', {}, 'This removes every correction you have made on this page.'),
      el('div', { class: 'dialog-actions' }, button('Keep them', () => close(false)), button('Remove them', () => close(true), { class: 'btn is-primary' }))]);
    if (!sure) return;
    for (const slot of slots) slot.set(slot.before);
    update();
  });

  const changes = () => slots.flatMap((slot) => changesIn(slot, slot.before, slot.get()));
  function update() {
    const list = changes();
    for (const slot of slots) slot.box.classList.toggle('is-changed', JSON.stringify(slot.before) !== JSON.stringify(slot.get()));
    count.textContent = list.length ? `${list.length} ${list.length === 1 ? 'correction' : 'corrections'} so far` : '';
    send.disabled = reset.disabled = !list.length;
    draft.save({ name, changes: list });
  }

  const addText = (box, where) => {
    const slot = {
      kind: 'text', at: where, box, get: () => readParagraphs(box),
      set: (paragraphs) => { box.innerHTML = (paragraphs.length ? paragraphs : ['<br>']).map((p) => `<p${slot.intro}>${p}</p>`).join(''); },
      intro: box.querySelector('p.intro') ? ' class="intro"' : '',
    };
    slot.before = slot.get();
    slots.push(slot);
    box.setAttribute('contenteditable', 'true');
    box.addEventListener('input', () => {
      if (!box.querySelector('p')) { // everything was deleted: keep one paragraph so the styling survives
        const rest = box.textContent;
        slot.set([]);
        if (rest) box.firstChild.textContent = rest;
        getSelection().selectAllChildren(box.firstChild);
        getSelection().collapseToEnd();
      }
      update();
    });
    box.addEventListener('paste', (e) => {
      e.preventDefault();
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n\s*\n+/g, '\n').trim());
    });
  };
  const addLine = (box) => {
    const before = readLine(box);
    // A heading can be reworded but not removed, so an empty one counts as unchanged.
    slots.push({ kind: 'line', at: '', box, before: [before], get: () => [readLine(box) || before], set: ([v]) => { box.textContent = v; } });
    box.setAttribute('contenteditable', 'plaintext-only');
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); box.blur(); } });
    box.addEventListener('blur', () => { if (!readLine(box)) box.textContent = before; });
    box.addEventListener('input', update);
  };

  for (const node of main.querySelectorAll(`${LINES}, .turn .caption, .setup, footer`)) {
    if (node.matches('.setup, footer')) {
      const texts = [...node.querySelectorAll(':scope > p')];
      if (!texts.length) continue;
      const box = el('div', { class: 'prose' });
      texts[0].before(box);
      box.append(...texts);
      addText(box, at(node));
    } else if (node.matches('.caption')) addText(node, at(node));
    else if (node.matches('.turn-heading')) { // the number in front is drawn by the heading itself, so edit just the words
      const box = el('span', {}, readLine(node));
      node.replaceChildren(box);
      addLine(box);
    } else if (readLine(node)) addLine(node);
  }
  for (const { box, kind } of slots) {
    box.setAttribute('role', 'textbox');
    if (kind === 'text') box.setAttribute('aria-multiline', 'true');
    box.setAttribute('aria-label', kind === 'text' ? 'Text' : 'Heading');
    box.spellcheck = true;
  }

  for (const change of Array.isArray(saved.changes) ? saved.changes : []) apply(slots, change);

  async function share() {
    const who = el('input', { type: 'text', value: name, autocomplete: 'name', maxlength: '60' });
    const message = el('textarea', { class: 'message', readonly: true, 'aria-label': 'Message to send' });
    const fill = () => { name = who.value.trim(); message.value = pack({ report: id, title, name, changes: changes() }); };
    who.addEventListener('input', () => { fill(); update(); });
    fill();
    const copy = async () => {
      try { await navigator.clipboard.writeText(message.value); } catch { message.select(); document.execCommand('copy'); }
      toast('Copied. Now paste it into an email or chat to whoever sent you the link.');
    };
    const pass = async () => { try { await navigator.share({ text: message.value }); } catch (err) { if (err.name !== 'AbortError') await copy(); } };
    await dialog('Send your corrections', (close) => [
      field('Your name', who),
      el('p', {}, 'Send this message to whoever gave you the link, by email or chat. They decide what goes on the site. The jumble of letters is your corrections, so send all of it.'),
      message,
      el('div', { class: 'dialog-actions' }, button('Close', () => close()),
        navigator.share && button('Share…', pass), button('Copy message', copy, { class: 'btn is-primary' }))]);
  }

  document.execCommand('defaultParagraphSeparator', false, 'p');
  document.title = `Corrections: ${title}`;
  app.replaceChildren(el('div', { class: 'topbar' }, el('p', {}, 'Click or tap any text to correct it.'), count, el('span', { class: 'spacer' }), reset, send), main);
  update();
}

load().catch((err) => { console.error(err); notice('Something went wrong', 'The report could not be opened. Check your connection and refresh the page.'); });
