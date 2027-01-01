// Publishing: sends the site to GitHub with git, the same way it was done by hand.
'use strict';
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Only these are ever uploaded, so a stray file left in the folder stays private.
const PATHS = ['index.html', 'style.css', 'reports', 'suggest', 'fonts', 'editor', 'Battle Report Editor.bat'];
const TOO_BIG = 95 * 1024 * 1024; // GitHub refuses files over 100 MB

const problem = (message) => Object.assign(new Error(message), { status: 409 });

module.exports = function uploader(root, { reports, pictures, refresh }) {
  const git = (args, { wait = 30, raw = false } = {}) => new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd: root, timeout: wait * 1000, maxBuffer: 64 * 1024 * 1024, encoding: raw ? 'buffer' : 'utf8', windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    }, (err, out, errors) => (err ? reject(explain(err, String(errors))) : resolve(out)));
  });
  const list = (text) => text.split('\0').filter(Boolean);

  function explain(err, errors) {
    if (err.code === 'ENOENT') return problem('Git was not found on this computer. It is needed for publishing.');
    if (/Could not resolve host|unable to access|Failed to connect|Connection (was|timed)|Recv failure/i.test(errors) && !/ 40[13]/.test(errors)) return problem('GitHub could not be reached. Check your internet connection and try again.');
    if (/Authentication failed|could not read Username|Permission .* denied| 40[13]\b/i.test(errors)) return problem('GitHub did not accept your sign-in. Upload once the way you did before, so it can ask you to sign in, then try again here.');
    if (/\[rejected\]|non-fast-forward|fetch first/i.test(errors)) return behind();
    if (/index\.lock/.test(errors)) return problem('Another program is using git in this folder. Wait a moment and try again.');
    if (err.killed) return problem('That took too long. Check your internet connection and try again. Nothing is lost.');
    console.error(errors || err);
    return problem(`Git reported a problem: ${(errors.match(/^(?:fatal|error): .*/m) || [errors.trim().split('\n').pop() || err.message])[0]}`);
  }
  const behind = () => problem('The site on GitHub has changes that are not on this computer, so nothing was uploaded. Bring those down first (in GitHub Desktop: Fetch, then Pull), then publish again.');

  // Works out what would be uploaded, without uploading anything.
  async function look() {
    if (!fs.existsSync(path.join(root, '.git'))) throw problem('This folder is not connected to GitHub.');
    const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    if (branch !== 'main') throw problem(`This folder is on "${branch}" instead of "main", so publishing is switched off.`);
    refresh();
    await git(['fetch', '--quiet', 'origin', 'main'], { wait: 60 });
    if (Number(await git(['rev-list', '--count', 'HEAD..origin/main']))) throw behind();

    const missing = pictures().filter((p) => !fs.existsSync(path.join(root, p.file)));
    if (missing.length) throw problem(`${missing[0].title} uses a picture that is not in its folder: ${path.posix.basename(missing[0].file)}. Put it back or take it out of the report, then publish.`);

    const known = [];
    for (const p of PATHS) if (fs.existsSync(path.join(root, p)) || (await git(['ls-files', '-z', '--', p]))) known.push(p);
    const waiting = list(await git(['diff', '--name-only', '--no-renames', '-z', 'origin/main..HEAD'])); // saved to git, but never uploaded
    const status = list(await git(['status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--', ...known])).map((line) => line.slice(3));
    const files = [...new Set([...waiting, ...status])];
    const size = (f) => { try { return fs.statSync(path.join(root, f)).size; } catch { return -1; } }; // -1: removed
    const big = files.find((f) => size(f) > TOO_BIG);
    if (big) throw problem(`${big} is too big for GitHub, which allows 100 MB for each file.`);

    const images = files.filter((f) => /^reports\/[^/]+\/images\/[^/]+\.\w+$/.test(f) && !f.endsWith('.gitignore'));
    const touched = new Set(files.map((f) => f.match(/^reports\/([^/]+)\//)?.[1]));
    return {
      known, commits: Number(await git(['rev-list', '--count', 'origin/main..HEAD'])), dirty: status.length > 0,
      summary: {
        count: files.length,
        reports: reports().filter((r) => touched.has(r.id)).map(({ id, title, listed }) => ({ id, title, listed })),
        added: images.filter((f) => size(f) >= 0).length,
        removed: images.filter((f) => size(f) < 0).length,
        bytes: files.reduce((sum, f) => sum + Math.max(0, size(f)), 0),
        home: files.includes('index.html'),
        other: files.filter((f) => !f.startsWith('reports/') && f !== 'index.html').length,
      },
    };
  }

  async function send() {
    const { known, commits, dirty, summary } = await look();
    if (!dirty && !commits) return { ...summary, count: 0, check: null };
    if (dirty) {
      await git(['add', '-A', '--', ...known], { wait: 120 });
      const inside = new Set(list(await git(['ls-files', '-z'])));
      const left = pictures().find((p) => !inside.has(p.file));
      if (left) throw problem(`A picture in ${left.title} would have been left out: ${path.posix.basename(left.file)}. Nothing was uploaded.`);
      const names = summary.reports.map((r) => r.title).join(', ');
      if (await git(['diff', '--cached', '--name-only', '--', ...known])) await git(['commit', '--quiet', '-m', names ? `Publish ${names}` : 'Publish site changes', '--', ...known], { wait: 120 });
    }
    if (!Number(await git(['rev-list', '--count', 'origin/main..HEAD']))) return { ...summary, count: 0, check: null }; // only line endings differed
    // A text file that is about to change, so the page can tell when the new version is showing.
    const changed = list(await git(['diff', '--name-only', '--diff-filter=AM', '--no-renames', '-z', 'origin/main..HEAD'])).filter((f) => !f.split('/').some((part) => /^[._]/.test(part)));
    const file = [/^reports\/[^/]+\/index\.html$/, /^index\.html$/, /\.(css|js|html)$/, /./].map((kind) => changed.find((f) => kind.test(f))).find(Boolean);
    const check = file ? { file, sha1: crypto.createHash('sha1').update(await git(['show', `HEAD:${file}`], { raw: true })).digest('hex') } : null;
    await git(['push', '--quiet', 'origin', 'HEAD:main'], { wait: 580 });
    return { ...summary, check };
  }

  let busy = null;
  return async (go) => {
    if (busy) throw problem('Publishing is already under way.');
    busy = go ? send() : look().then((r) => r.summary);
    try { return await busy; } finally { busy = null; }
  };
};
