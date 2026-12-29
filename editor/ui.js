// Small helpers shared by the report editor and the map editor.

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list' && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export const button = (label, onclick, props = {}) => el('button', { type: 'button', class: 'btn', onclick, ...props }, label);

export async function api(method, url, body) {
  let res;
  const raw = body instanceof Blob;
  try {
    res = await fetch(`/api/${url}`, {
      method,
      headers: { 'x-battle-editor': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error('The editor is not running. Open "Battle Report Editor.bat" again, then retry.');
  }
  const data = await res.json().catch(() => ({ error: 'Open this page with "Battle Report Editor.bat".' }));
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

export function toast(message, { action, onaction, error, sticky } = {}) {
  const node = el('div', { class: `toast${error ? ' is-error' : ''}` }, el('span', {}, message));
  const close = () => node.remove();
  if (action) node.append(button(action, () => { close(); onaction(); }));
  if (error) node.append(button('Close', close));
  document.getElementById('toasts').append(node);
  if (!sticky && !error) setTimeout(close, action ? 9000 : 3500);
  return { close, set: (text) => { node.firstChild.textContent = text; } };
}

// Shows a dialog. `build(close)` returns its contents. Resolves with whatever is passed to close().
export function dialog(title, build, { wide } = {}) {
  return new Promise((resolve) => {
    const box = el('dialog', { class: `dialog${wide ? ' is-wide' : ''}`, 'aria-label': title });
    const close = (value) => { box.close(); box.remove(); resolve(value); };
    box.addEventListener('cancel', (e) => { e.preventDefault(); close(undefined); });
    box.append(el('div', { class: 'dialog-title' }, title), el('div', { class: 'dialog-body' }, build(close)));
    document.body.append(box);
    box.showModal();
  });
}

export const field = (label, input, hint) => el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), input, hint && el('span', { class: 'field-hint' }, hint));

export function pickFiles(multiple) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept: 'image/*', multiple, hidden: true });
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}
