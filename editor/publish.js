// The Publish button: shows what is new, uploads it, then waits until it can be seen on the site.
import { api, button, dialog, el, toast } from './ui.js';

export const SITE = 'https://vekkna.github.io/Battle-Reports/'; // where the finished site is published
const PATIENCE = 5 * 60 * 1000;

const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Whether the site already shows the version that was uploaded.
async function isLive({ file, sha1 }) {
  try {
    const res = await fetch(`${SITE}${file.split('/').map(encodeURIComponent).join('/')}?t=${Date.now()}`, { referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!res.ok) return false;
    const sum = new Uint8Array(await crypto.subtle.digest('SHA-1', await res.arrayBuffer()));
    return [...sum].map((b) => b.toString(16).padStart(2, '0')).join('') === sha1;
  } catch { return false; }
}

const ask = (go) => api('POST', 'publish', { go }).catch((err) => {
  throw err.status === 404 ? new Error('Publishing needs the newest version of the editor. Close the Battle Report Editor window, open it again, then press Publish.') : err;
});

function list({ reports, added, removed, bytes, home, other }) {
  const size = bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return el('ul', { class: 'publish-list' }, [
    ...reports.map((r) => `${r.title}${r.listed ? '' : ' (not on the home page yet, so people can only open it with its link)'}`),
    added && many(added, 'new or changed picture'),
    removed && `${many(removed, 'picture')} taken off the site`,
    home && 'The home page',
    other && many(other, 'other site file'),
  ].filter(Boolean).map((text) => el('li', {}, text)), el('li', {}, `About ${size} in all`));
}

// `id` is the open report, if there is one, so the link at the end goes to it.
export async function publish(id) {
  const body = el('div', { 'aria-live': 'polite' }, el('p', {}, 'Looking for changes…'));
  const actions = el('div', { class: 'dialog-actions' });
  let open = true;
  let close;
  const closing = dialog('Publish', (end) => { close = end; return [body, actions]; }).then(() => { open = false; });
  const show = (content, buttons) => { body.replaceChildren(...content); actions.replaceChildren(...buttons); actions.querySelector('.is-primary')?.focus(); };
  const shut = (label = 'Close') => button(label, () => close());
  const fail = (err) => {
    if (!open) { toast(err.message, { error: true }); return; }
    show([el('p', { class: 'link-state is-bad', role: 'alert' }, err.message)], [shut(), button('Try again', () => { close(); publish(id); }, { class: 'btn is-primary' })]);
  };
  const visit = () => el('a', { class: 'btn is-primary', href: `${SITE}${id ? `reports/${id}/index.html` : ''}?t=${Date.now()}`, target: '_blank', rel: 'noreferrer' }, 'See it on the site');

  const nothing = () => show([el('p', { class: 'link-state' }, 'Everything is already published. There is nothing new to upload.')], [shut(), visit()]);

  const send = async () => {
    show([el('p', {}, 'Uploading… This can take a few minutes if there are lots of photos.')], []);
    let sent;
    try { sent = await ask(true); } catch (err) { fail(err); return; }
    const done = (live) => {
      const text = live ? 'Published. The new version is on the site now.' : 'Uploaded. The site usually shows it within a few minutes.';
      if (open) show([el('p', { class: 'link-state' }, text)], [shut(), visit()]); else toast(text);
    };
    if (!sent.count && open) { nothing(); return; }
    if (!sent.check) { done(false); return; }
    show([el('p', {}, 'Uploaded. Waiting for the site to update, which usually takes a minute or two…'), el('p', { class: 'note' }, 'You can close this and carry on. You will be told when it is ready.')], [shut()]);
    const start = Date.now();
    while (Date.now() - start < PATIENCE) {
      if (await isLive(sent.check)) { done(true); return; }
      await wait(5000);
    }
    done(false);
  };

  show([el('p', {}, 'Looking for changes…')], [shut('Cancel')]);
  try {
    const found = await ask(false);
    if (!open) return;
    if (!found.count) nothing();
    else show([el('p', {}, 'This will go on your public site:'), list(found)], [shut('Cancel'), button('Publish now', send, { class: 'btn is-primary' })]);
  } catch (err) { if (open) fail(err); }
  await closing;
}
