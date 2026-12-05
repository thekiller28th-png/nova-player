'use strict';
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { Xtream, request } = require('./lib/xtream');
const { Store } = require('./lib/store');
const { Epg } = require('./lib/epg');
const tmdb = require('./lib/tmdb');

/* TMDB key order: environment (CI and testing), then the key the user saved in
   Settings, then one baked into the package at build time so an installed app
   works with no setup step. */
function bakedTmdbKey() {
  const candidates = [
    process.env.NOVA_TMDB_KEY_FILE,
    process.resourcesPath ? path.join(process.resourcesPath, 'tmdb-key.txt') : null,
    path.join(__dirname, 'tmdb-key.txt')
  ].filter(Boolean);
  for (const f of candidates) {
    try {
      const v = fs.readFileSync(f, 'utf8').trim();
      if (v && !/^PLACEHOLDER/i.test(v)) return v;
    } catch (e) {}
  }
  return '';
}
function tmdbKey() {
  return process.env.NOVA_TMDB_KEY || store.getSecret('tmdbKey') || bakedTmdbKey();
}

/* Optional loopback origin. YouTube's embed is stricter about a real http(s)
   origin than about a file:// page, so the self-test can serve the renderer from
   127.0.0.1 on a random port with a random path token. Bound to loopback only,
   and every request without the token is refused. */
let loopback = null;
function startLoopback(cb) {
  const token = crypto.randomBytes(16).toString('hex');
  const root = path.join(__dirname, 'renderer');
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (!u.pathname.startsWith('/' + token + '/')) { res.writeHead(403); return res.end('forbidden'); }
    const rel = decodeURIComponent(u.pathname.slice(token.length + 2)) || 'index.html';
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end('forbidden'); }
    fs.readFile(file, (e, buf) => {
      if (e) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  srv.listen(0, '127.0.0.1', () => { loopback = { srv, token, port: srv.address().port }; cb(loopback); });
}

let win = null;
let store = null;
let epg = null;
let session = null;
const TEST = process.env.NOVA_TEST === '1';

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1040, minHeight: 660,
    frame: false, show: false, backgroundColor: '#07080a', title: 'Nova',
    icon: path.join(__dirname, 'renderer', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, webSecurity: false,
      spellcheck: false, backgroundThrottling: false
    }
  });
  /* The renderer is a file:// page, so it sends no Referer, and YouTube's
     embedded player rejects that with error 153. Give its requests a stable
     origin so trailers can play inside the window. */
  try {
    const ses = win.webContents.session;
    if (!ses.__novaReferer) {
      ses.__novaReferer = true;
      ses.webRequest.onBeforeSendHeaders(
        { urls: ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*', '*://*.googlevideo.com/*'] },
        (details, cb) => {
          details.requestHeaders['Referer'] = 'https://nova.local/';
          details.requestHeaders['Origin'] = 'https://nova.local';
          cb({ requestHeaders: details.requestHeaders });
        }
      );
    }
  } catch (e) {}

  const useLoopback = process.env.NOVA_ORIGIN === 'loopback' || process.env.NOVA_SELFTEST_ORIGIN === 'loopback';
  if (useLoopback) {
    startLoopback((lb) => {
      win.loadURL('http://127.0.0.1:' + lb.port + '/' + lb.token + '/index.html');
    });
  } else {
    if (process.env.NOVA_UA_CHROME === '1') {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    try { win.webContents.setUserAgent(chrome); win.webContents.session.setUserAgent(chrome, 'en-US,en;q=0.9'); } catch (e) {}
  }
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  }
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

if (process.env.NOVA_NO_GPU === '1') app.disableHardwareAcceleration();

app.whenReady().then(() => {
  store = new Store();
  if (process.env.NOVA_SERVER && process.env.NOVA_USERNAME && process.env.NOVA_PASSWORD) {
    // provisioning from the environment (used by the automated test rig and by scripted installs)
    store.setCreds({ server: process.env.NOVA_SERVER, username: process.env.NOVA_USERNAME, password: process.env.NOVA_PASSWORD });
  }
  epg = new Epg(app.getPath('userData'));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

function ensureSession() {
  if (!session) {
    const creds = store.getCreds();
    if (!creds) throw new Error('Not signed in');
    session = { xtream: new Xtream(creds.server, creds.username, creds.password), userInfo: null, serverInfo: null };
  }
  return session;
}

function publicUserInfo(ui) {
  if (!ui) return null;
  const exp = ui.exp_date && Number(ui.exp_date) > 0 ? new Date(Number(ui.exp_date) * 1000) : null;
  return {
    username: ui.username,
    status: ui.status,
    isTrial: String(ui.is_trial) === '1',
    expDate: exp ? exp.toISOString() : null,
    createdAt: ui.created_at ? new Date(Number(ui.created_at) * 1000).toISOString() : null,
    maxConnections: ui.max_connections,
    activeConnections: ui.active_cons,
    allowedFormats: ui.allowed_output_formats || []
  };
}

ipcMain.handle('win:action', (_e, action) => {
  if (!win) return null;
  if (action === 'min') win.minimize();
  else if (action === 'max') { win.isMaximized() ? win.unmaximize() : win.maximize(); }
  else if (action === 'close') win.close();
  return { maximized: win.isMaximized() };
});

ipcMain.handle('auth:connect', async (_e, { server, username, password, remember }) => {
  const xt = new Xtream(server, username, password);
  const data = await xt.auth();
  session = { xtream: xt, userInfo: data.user_info, serverInfo: data.server_info };
  if (remember !== false) store.setCreds({ server: xt.server, username: xt.username, password: xt.password });
  epg.refresh(xt.epgUrl()).then(r => { if (win) win.webContents.send('epg:ready', r); }).catch(() => {});
  return { ok: true, user: publicUserInfo(data.user_info), server: data.server_info, server_url: xt.server };
});

ipcMain.handle('auth:auto', async () => {
  const creds = store.getCreds();
  if (!creds) return { ok: false };
  try {
    const xt = new Xtream(creds.server, creds.username, creds.password);
    const data = await xt.auth();
    session = { xtream: xt, userInfo: data.user_info, serverInfo: data.server_info };
    epg.refresh(xt.epgUrl()).then(r => { if (win) win.webContents.send('epg:ready', r); }).catch(() => {});
    return { ok: true, user: publicUserInfo(data.user_info), server: data.server_info, server_url: xt.server };
  } catch (e) {
    return { ok: false, error: e.message, server_url: creds.server, username: creds.username };
  }
});

ipcMain.handle('auth:logout', async () => { store.clearCreds(); session = null; return { ok: true }; });
ipcMain.handle('auth:user', async () => session ? { user: publicUserInfo(session.userInfo), server: session.serverInfo } : null);

ipcMain.handle('xtream:call', async (_e, { action, params }) => ensureSession().xtream.call(action, params || {}));
ipcMain.handle('stream:url', async (_e, { kind, id, ext }) => ensureSession().xtream.streamUrl(kind, id, ext));

function srtToVtt(srt) {
  const body = srt.replace(/\r+/g, '').replace(/^\d+\s*$/gm, '').trim();
  return 'WEBVTT\n\n' + body.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2') + '\n';
}
ipcMain.handle('subs:fetch', async (_e, { url }) => {
  const r = await request(url, { timeout: 20000 });
  let text = r.body.toString('utf8').replace(/^\uFEFF/, '');
  if (!/^\s*WEBVTT/.test(text)) text = srtToVtt(text);
  return text;
});

ipcMain.handle('epg:now-next', async (_e, { channelId }) => channelId ? epg.nowNext(String(channelId)) : { now: null, next: null });
ipcMain.handle('epg:window', async (_e, { channelIds, from, to }) => {
  const out = {};
  // the renderer works in seconds; the guide store keeps milliseconds
  const f = Number(from) < 1e11 ? Number(from) * 1000 : Number(from);
  const t = Number(to) < 1e11 ? Number(to) * 1000 : Number(to);
  for (const id of channelIds || []) out[id] = epg.get(String(id), f, t);
  return out;
});
ipcMain.handle('epg:status', async () => ({ fresh: epg.isFresh(), ts: epg.data.ts, channels: Object.keys(epg.data.channels).length }));
ipcMain.handle('epg:refresh', async () => epg.refresh(ensureSession().xtream.epgUrl()));

ipcMain.handle('lib:get', async () => store.getLibrary());
ipcMain.handle('lib:set', async (_e, lib) => { store.setLibrary(lib); return true; });
ipcMain.handle('settings:get', async () => {
  const s = Object.assign({}, store.getSettings());
  s.tmdbKeySet = store.hasSecret('tmdbKey');
  return s;                       // the key itself never leaves the main process
});
ipcMain.handle('settings:set', async (_e, s) => {
  const patch = Object.assign({}, s || {});
  if ('tmdbKey' in patch) { store.setSecret('tmdbKey', patch.tmdbKey); delete patch.tmdbKey; }
  store.setSettings(patch);
  const out = Object.assign({}, store.getSettings());
  out.tmdbKeySet = store.hasSecret('tmdbKey');
  return out;
});
ipcMain.handle('trailer:find', async (_e, item) => {
  const key = tmdbKey();
  if (!key) return { available: false, reason: 'no-key' };
  if (!item || !item.name) return { available: true, trailer: null };
  // corroborate against the provider's own record for this exact title
  let meta = { kind: item.kind, name: item.name, released: item.released, added: item.added };
  try {
    const s0 = ensureSession();
    if (item.kind === 'movie') {
      const r = await s0.xtream.call('get_vod_info', { vod_id: item.id });
      const d = (r && r.info) || {};
      meta = { kind: 'movie', name: d.name || item.name, released: d.releasedate || d.release_date || item.released, runtime: d.duration || '', cast: d.cast || d.actors || '', director: d.director || '' };
    } else if (item.kind === 'series') {
      const r = await s0.xtream.call('get_series_info', { series_id: item.id });
      const d = (r && r.info) || {};
      meta = { kind: 'series', name: d.name || item.name, released: d.releaseDate || d.releasedate || item.released, runtime: d.episode_run_time || '', cast: d.cast || '', director: d.director || '' };
    }
  } catch (e) { /* provider metadata unavailable: no corroboration, no trailer */ }
  try {
    const hit = await tmdb.lookup(key, meta);
    return hit ? { available: true, trailer: hit } : { available: true, trailer: null };
  } catch (e) {
    return { available: true, trailer: null, error: e.message };
  }
});
ipcMain.handle('trailer:test', async () => {
  const key = tmdbKey();
  if (!key) return { ok: false, error: 'No key set.' };
  try { await tmdb.verify(key); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message || 'The key was refused.' }; }
});
ipcMain.handle('app:info', async () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
ipcMain.handle('open:external', async (_e, url) => { if (/^https?:/.test(url)) shell.openExternal(url); });
ipcMain.handle('app:quit', async () => app.quit());

/* Self-test: NOVA_SELFTEST=trailer mounts one known video id in the embedded
   player and reports whether it reached a playing state. Written to stdout and
   to a file so a Windows CI run can prove trailer playback on real hardware. */
async function runSelfTest() {
  const id = process.env.NOVA_SELFTEST_VIDEO || 'aqz-KE-bpKQ';
  const t0 = Date.now();
  let line;
  let ok = false;
  try {
    const r = await win.webContents.executeJavaScript(`(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;z-index:99999;background:#000';
      document.body.appendChild(host);
      return await Trailer.selfTest(host, ${JSON.stringify(id)});
    })()`, true);
    ok = !!(r && r.playing);
    line = 'NOVA SELFTEST trailer video=' + id + ' playing=' + (ok ? 'yes' : 'no')
      + ' state=' + (r && r.state) + ' time=' + (r && r.time) + ' error=' + (r && r.error)
      + ' stage=' + (r && r.stage) + ' states=' + JSON.stringify((r && r.states) || []) + ' iframes=' + (r && r.iframes) + ' origin=' + (process.env.NOVA_SELFTEST_ORIGIN || process.env.NOVA_ORIGIN || 'file')
      + ' ms=' + (Date.now() - t0);
  } catch (e) {
    line = 'NOVA SELFTEST trailer video=' + id + ' playing=no error=' + (e && e.message) + ' ms=' + (Date.now() - t0);
  }
  console.log(line);
  try {
    const f = path.join(app.getPath('userData'), 'selftest-trailer.txt');
    fs.writeFileSync(f, line + '\n');
    console.log('NOVA SELFTEST written to ' + f);
  } catch (e) {}
  app.exit(ok ? 0 : 1);
}

// Test hook: an external driver script can be loaded after the window exists (used by the automated playback check).
if (process.env.NOVA_SELFTEST === 'trailer') {
  let fired = false;
  const tick = setInterval(() => {
    if (fired) return;
    if (win && win.webContents && !win.webContents.isLoading()) {
      fired = true;
      clearInterval(tick);
      setTimeout(() => runSelfTest(), 2500);
    }
  }, 400);
  setTimeout(() => {
    if (fired) return;
    fired = true;
    clearInterval(tick);
    console.log('NOVA SELFTEST trailer playing=no error=no-window');
    app.exit(1);
  }, 25000);
}

if (process.env.NOVA_E2E_DRIVER) {
  try { require(process.env.NOVA_E2E_DRIVER); } catch (e) { console.error('e2e driver failed:', e && e.message); }
}
