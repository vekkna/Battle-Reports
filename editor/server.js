// Battle Report Editor: a small local server with no dependencies.
// It serves this folder to the browser and writes reports straight into reports/battle-NN/.
// Start it with "Battle Report Editor.bat", or: node editor/server.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const uploader = require('./upload.cjs');

const ROOT = path.resolve(process.env.BATTLE_ROOT || path.join(__dirname, '..'));
const EDITOR = __dirname;
const REPORTS = path.join(ROOT, 'reports');
const HOME = path.join(ROOT, 'index.html');
const PORT = Number(process.env.PORT) || 8123;
const URL_BASE = `http://localhost:${PORT}/`;
const MAX_BODY = 60 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

/* ---------- helpers ---------- */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const read = (file) => fs.readFileSync(file, 'utf8');
const hash = (text) => crypto.createHash('sha1').update(text).digest('hex');
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unescapeHtml = (s) => s.replace(/&#39;|&apos;|&rsquo;/g, "'").replace(/&ndash;/g, '–').replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const plain = (html) => unescapeHtml(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

// Write to a temporary file first, so a crash can never leave half a report behind.
function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function reportDir(id) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw new HttpError(400, 'Bad report name');
  const dir = path.join(REPORTS, id);
  if (!fs.existsSync(path.join(dir, 'index.html'))) throw new HttpError(404, 'No such report');
  return dir;
}

function reportIds() {
  return fs.readdirSync(REPORTS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && fs.existsSync(path.join(REPORTS, d.name, 'index.html')))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/* ---------- home page cards ---------- */

const CARD = /[ \t]*<a class="card" href="reports\/([^/"]+)\/index\.html">[\s\S]*?<\/a>[ \t]*\r?\n?/g;

function readCards() {
  const cards = {};
  for (const [html, id] of read(HOME).matchAll(CARD)) {
    const pick = (re) => (html.match(re) || [, ''])[1];
    cards[id] = {
      title: plain(pick(/<h2>([\s\S]*?)<\/h2>/)),
      armies: plain(pick(/<p class="meta">([\s\S]*?)<\/p>/)),
      summary: plain(pick(/<p>([\s\S]*?)<\/p>/)),
      image: unescapeHtml(pick(/<img src="reports\/[^/"]+\/([^"]*)"/)),
      alt: unescapeHtml(pick(/<img [^>]*alt="([^"]*)"/)),
    };
  }
  return cards;
}

function cardHtml(id, card) {
  const lines = [
    `<a class="card" href="reports/${id}/index.html">`,
    card.image && `  <img src="reports/${id}/${escapeHtml(card.image)}" alt="${escapeHtml(card.alt || '')}">`,
    '  <div class="card-text">',
    `    <h2>${escapeHtml(card.title)}</h2>`,
    card.armies && `    <p class="meta">${escapeHtml(card.armies)}</p>`,
    card.summary && `    <p>${escapeHtml(card.summary)}</p>`,
    '  </div>',
    '</a>',
  ];
  return lines.filter(Boolean).map((l) => `        ${l}\n`).join('');
}

// card === null takes the report off the home page.
function setCard(id, card) {
  let html = read(HOME);
  const crlf = html.includes('\r\n');
  html = html.replace(/\r\n/g, '\n');
  let found = false;
  html = html.replace(CARD, (old, cardId) => {
    if (cardId !== id) return old;
    found = true;
    return card ? cardHtml(id, card) : '';
  });
  if (card && !found) {
    const open = /<section class="cards">[ \t]*\n?/;
    if (!open.test(html)) throw new HttpError(500, 'Could not find <section class="cards"> in index.html');
    html = html.replace(open, (m) => `${m.trimEnd()}\n${cardHtml(id, card)}`); // newest first
  }
  write(HOME, crlf ? html.replace(/\n/g, '\r\n') : html);
  // The neighbours' Previous / Next links depend on what is on the home page.
  for (const other of reportIds()) {
    const file = path.join(REPORTS, other, 'index.html');
    const before = read(file);
    const after = withPager(other, before);
    if (after !== before) write(file, after);
  }
}

/* ---------- previous / next links ---------- */

function withPager(id, html) {
  const listed = readCards();
  const ids = reportIds();
  const at = ids.indexOf(id);
  const prev = ids.slice(0, at).reverse().find((x) => listed[x]);
  const next = ids.slice(at + 1).find((x) => listed[x]);
  return html.replace(/<nav class="pager">[\s\S]*?<\/nav>/, (old) => {
    const href = (cls) => (old.replace(/<!--[\s\S]*?-->/g, '').match(new RegExp(`class="${cls}" href="\\.\\./([^/"]+)/`)) || [])[1];
    if (/class="all"/.test(old) && href('prev') === prev && href('next') === next) return old;
    return [
      '<nav class="pager">',
      prev && `        <a class="prev" href="../${prev}/index.html">&larr; Previous battle</a>`,
      '        <a class="all" href="../../index.html">All battle reports</a>',
      next && `        <a class="next" href="../${next}/index.html">Next battle &rarr;</a>`,
      '      </nav>',
    ].filter(Boolean).join('\n');
  });
}

/* ---------- reports ---------- */

function listReports() {
  const cards = readCards();
  return reportIds().map((id) => {
    const html = read(path.join(REPORTS, id, 'index.html'));
    const main = html.slice(Math.max(0, html.indexOf('<main')));
    const card = cards[id];
    return {
      id,
      listed: !!card,
      title: card?.title || plain((main.match(/<h1>([\s\S]*?)<\/h1>/) || [, id])[1]),
      armies: card?.armies || '',
      image: card?.image || unescapeHtml((main.match(/<img src="([^"]+)"/) || [, ''])[1]),
      moves: (main.match(/<section class="turn">/g) || []).length,
    };
  });
}

function createReport() {
  const numbers = fs.readdirSync(REPORTS).map((n) => Number((n.match(/^battle-(\d+)$/) || [])[1]) || 0);
  const n = Math.max(0, ...numbers) + 1;
  const id = `battle-${String(n).padStart(2, '0')}`;
  const title = `The War Garage: Battle Report ${n}`;
  const main = `<main class="report">
      <header>
        <h1>${title}</h1>
      </header>
      <section class="setup">
        <h2>Background</h2>
        <p class="intro"></p>
      </section>
      <footer>
        <h2>Result</h2>
        <p></p>
      </footer>
      <nav class="pager">
      </nav>
    </main>`;
  const html = read(path.join(REPORTS, '_template', 'index.html')).replace(/\r\n/g, '\n')
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`)
    .replace(/<main class="report">[\s\S]*<\/main>/, main);
  write(path.join(REPORTS, id, 'index.html'), withPager(id, html));
  fs.mkdirSync(path.join(REPORTS, id, 'images'), { recursive: true });
  return { id };
}

// Maps that can be opened in the map editor. Older ones exist only as SVG drawings.
function listMaps(id) {
  const dir = path.join(REPORTS, id, 'maps');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir);
  const names = new Set(files.filter((f) => /\.(json|svg)$/.test(f) && !f.startsWith('old-')).map((f) => f.replace(/\.\w+$/, '')));
  return [...names].sort().map((name) => ({
    report: id,
    name,
    source: `maps/${name}${files.includes(`${name}.json`) ? '.json' : '.svg'}`,
    image: fs.existsSync(path.join(REPORTS, id, 'images', `${name}.png`)) ? `images/${name}.png` : `maps/${name}.svg`,
  }));
}

// The pictures a report shows, and the one on its home page card.
function picturesOf(id) {
  const html = read(path.join(REPORTS, id, 'index.html'));
  const shown = [...html.matchAll(/<(?:img|a)\b[^>]*?\b(?:src|href)="((?:images|maps)\/[^"]+)"/g)].map((m) => unescapeHtml(m[1]));
  return [...new Set([...shown, readCards()[id]?.image].filter(Boolean))];
}

// Only the pictures a report shows go to GitHub. The originals behind cropped photos, and spare photos, stay on this computer.
function writeUploadList(id) {
  const names = picturesOf(id).filter((p) => p.startsWith('images/')).map((p) => p.slice('images/'.length)).sort();
  const file = path.join(REPORTS, id, 'images', '.gitignore');
  const text = ['# Written by the Battle Report Editor each time the report is saved.', '# Only the pictures used in the report are uploaded to GitHub.', '/*', '!/.gitignore',
    ...names.map((n) => `!/${n.replace(/[\\[\]*? ]/g, '\\$&')}`), ''].join('\n');
  if (!fs.existsSync(file) || read(file).replace(/\r/g, '') !== text) write(file, text);
}

function saveImage(id, original, data) {
  const ext = data[0] === 0xff && data[1] === 0xd8 ? '.jpg' : data.toString('latin1', 1, 4) === 'PNG' ? '.png' : null;
  if (!ext) throw new HttpError(400, 'That file is not a picture the editor can use');
  const stem = path.parse(original).name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'photo';
  const dir = path.join(reportDir(id), 'images');
  let name = stem + ext;
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${stem}-${i}${ext}`;
  write(path.join(dir, name), data);
  return { src: `images/${name}` };
}

function saveMap(id, body) {
  const dir = reportDir(id);
  let { name } = body;
  if (name) {
    if (!/^[a-z0-9][a-z0-9-]*$/i.test(name)) throw new HttpError(400, 'Bad map name');
  } else {
    const taken = (n) => ['maps/' + n + '.json', 'maps/' + n + '.svg', 'images/' + n + '.png'].some((f) => fs.existsSync(path.join(dir, f)));
    let n = 1;
    do { name = `map-${String(n++).padStart(2, '0')}`; } while (taken(name));
  }
  write(path.join(dir, 'maps', `${name}.json`), JSON.stringify(body.map, null, 1));
  write(path.join(dir, 'maps', `${name}.svg`), body.svg);
  write(path.join(dir, 'images', `${name}.png`), Buffer.from(body.png, 'base64'));
  return { name, src: `images/${name}.png` };
}

/* ---------- publishing ---------- */

const publish = uploader(ROOT, {
  reports: listReports,
  pictures: () => listReports().flatMap(({ id, title }) => picturesOf(id).map((p) => ({ title, file: `reports/${id}/${p}` }))),
  refresh: () => { for (const id of reportIds()) if (fs.existsSync(path.join(REPORTS, id, 'images', '.gitignore'))) writeUploadList(id); },
});

/* ---------- routes ---------- */

async function api(req, parts, query, body) {
  const json = () => JSON.parse(body.toString('utf8'));
  const [what, id, sub] = parts;
  const route = `${req.method} ${what}${id ? '/:id' : ''}${sub ? `/${sub}` : ''}`;
  switch (route) {
    case 'GET ping': return { app: 'battle-report-editor' };
    case 'GET reports': return listReports();
    case 'POST reports': return createReport();
    case 'POST publish': return publish(json().go === true);
    case 'GET maps': return reportIds().reverse().flatMap(listMaps);
    case 'GET reports/:id': {
      const html = read(path.join(reportDir(id), 'index.html'));
      return { html, hash: hash(html), card: readCards()[id] || null };
    }
    case 'PUT reports/:id': {
      const file = path.join(reportDir(id), 'index.html');
      const { html, hash: base } = json();
      if (typeof html !== 'string' || !html.includes('<main class="report">')) throw new HttpError(400, 'Not a report');
      if (base && base !== hash(read(file))) throw new HttpError(409, 'This report was changed outside the editor');
      const out = withPager(id, html);
      write(file, out);
      writeUploadList(id);
      return { hash: hash(out) };
    }
    case 'POST reports/:id/images': return saveImage(id, query.get('name') || '', body);
    case 'POST reports/:id/maps': return saveMap(id, json());
    case 'PUT reports/:id/card': {
      reportDir(id);
      setCard(id, json());
      writeUploadList(id);
      return { hash: hash(read(path.join(REPORTS, id, 'index.html'))) };
    }
    default: throw new HttpError(404, 'Not found');
  }
}

function sendFile(res, urlPath) {
  const inEditor = urlPath === '/editor' || urlPath.startsWith('/editor/');
  const base = inEditor ? EDITOR : ROOT;
  let file = path.join(base, inEditor ? urlPath.slice('/editor'.length) : urlPath);
  const rel = path.relative(base, file);
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel.split(path.sep).some((p) => p.startsWith('.'))) throw new HttpError(404, 'Not found');
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) throw new HttpError(404, 'Not found');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'That file is too big')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    // Only this computer's own editor page may talk to the server, not other websites open in the browser.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) throw new HttpError(403, 'Forbidden');
    const url = new URL(req.url, URL_BASE);
    const urlPath = decodeURIComponent(url.pathname);
    if (urlPath.startsWith('/api/')) {
      if (req.method !== 'GET' && req.headers['x-battle-editor'] !== '1') throw new HttpError(403, 'Forbidden');
      const result = await api(req, urlPath.slice(5).split('/'), url.searchParams, await readBody(req));
      res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    } else if (urlPath === '/editor') {
      res.writeHead(302, { Location: '/editor/' });
      res.end();
    } else {
      sendFile(res, urlPath);
    }
  } catch (err) {
    const status = err.status || (err instanceof URIError || err instanceof SyntaxError ? 400 : 500);
    if (status === 500) console.error(err);
    res.writeHead(status, { 'Content-Type': TYPES['.json'] });
    res.end(JSON.stringify({ error: err.message }));
  }
});

function openBrowser() {
  if (process.argv.includes('--no-open')) return;
  const url = `${URL_BASE}editor/`;
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
}

server.on('error', async (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  const other = await fetch(`${URL_BASE}api/ping`).then((r) => r.json()).catch(() => null);
  if (other?.app === 'battle-report-editor') {
    console.log('The editor is already running. Opening it in your browser.');
    openBrowser();
  } else {
    console.error(`Port ${PORT} is being used by another program. Close it, or set PORT to another number.`);
    process.exitCode = 1;
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Battle Report Editor is running at ${URL_BASE}editor/\n\n  Keep this window open while you work. Close it when you are done.\n`);
  openBrowser();
});
