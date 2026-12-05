'use strict';
/* Nova updater: manifest-based, no paid hosting, no embedded tokens.
   Feed: <NOVA_UPDATE_URL>/latest.json  { version, url, sha256, notes, mandatory }
   Works with any static host (GitHub Releases assets, Cloudflare R2, Pages, S3).
   The installer it launches is our own NSIS Setup, which replaces the files in place. */
const { app, dialog, shell } = require('electron');
const https = require('https');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const FEED = process.env.NOVA_UPDATE_URL || '';
const CHECK_DELAY_MS = 20 * 1000;

function cmp(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function get(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'Nova/' + app.getVersion() } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return get(res.headers.location).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('timeout')));
  });
}

async function fetchManifest() {
  if (!FEED) return null;
  const res = await get(FEED.replace(/\/+$/, '') + '/latest.json');
  const chunks = [];
  for await (const c of res) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function download(url, dest) {
  const res = await get(url);
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    res.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    res.on('error', reject);
  });
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function check(win, opts) {
  const silent = opts && opts.silent;
  let m;
  try { m = await fetchManifest(); } catch (e) {
    if (!silent && win) dialog.showMessageBox(win, { type: 'warning', message: 'Could not check for updates', detail: String(e.message || e) });
    return null;
  }
  if (!m || !m.version || !m.url) return null;
  if (cmp(m.version, app.getVersion()) <= 0) {
    if (!silent && win) dialog.showMessageBox(win, { type: 'info', message: 'Nova is up to date', detail: 'Version ' + app.getVersion() });
    return null;
  }
  const answer = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Download and install', 'Later'],
    defaultId: 0,
    cancelId: 1,
    message: 'Nova ' + m.version + ' is available',
    detail: (m.notes || 'A newer version is ready.') + '\n\nNova will close while it installs, then reopen.'
  });
  if (answer.response !== 0) return null;

  const dest = path.join(os.tmpdir(), 'Nova-Setup-' + m.version + '.exe');
  try {
    await download(m.url, dest);
    if (m.sha256 && sha256(dest).toLowerCase() !== String(m.sha256).toLowerCase()) {
      fs.unlinkSync(dest);
      throw new Error('Downloaded file failed its integrity check');
    }
    spawn(dest, ['/S'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 800);
    return m.version;
  } catch (e) {
    dialog.showMessageBox(win, { type: 'error', message: 'Update failed', detail: String(e.message || e) });
    return null;
  }
}

function init(win) {
  if (!FEED) return;
  app.whenReady().then(() => {
    setTimeout(() => { check(win, { silent: true }).catch(() => {}); }, CHECK_DELAY_MS);
  });
}

module.exports = { init, check };
