'use strict';
const { app, BrowserWindow, ipcMain, shell, clipboard, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { Xtream, request, normalizeServer, altScheme, looksLikePlaylist, probeCall } = require('./lib/xtream');
const m3u = require('./lib/m3u');
const { Store } = require('./lib/store');
const { Epg } = require('./lib/epg');
const { Catalog } = require('./lib/catalog');
const tmdb = require('./lib/tmdb');
const imdb = require('./lib/imdb');
const imdbRating = require('./lib/imdb-rating-gql.js');
const shelf = require('./lib/ratings-shelf');
const { Remuxer, binPath } = require('./lib/remux');

/* IMDb answers 202 with a ~2KB challenge page to a plain GET from some
   networks. A real Chromium reads the same payload, so when the fast path is
   refused the resolver asks one hidden window for the __NEXT_DATA__ text.
   The window uses a persistent session partition: the challenge cookie is
   written once and outlives a single title, so the second film does not pay
   for the challenge again. It polls for the payload every 250ms instead of
   waiting for did-finish-load, because the challenge page finishes loading
   before the real document does. */
const RENDER_PARTITION = 'persist:nova-trailer-render';

/* One rendered page as HTML. Used by the Turkish catalogue, which needs the
   document, and by IMDb, which needs the __NEXT_DATA__ script inside it. */
/* The reader wants text inside the HTML, nothing else. Images, media, fonts and
   ad or analytics requests are cancelled before they start, in the reader's
   session only. The document, its scripts and its XHR are left alone: the
   challenge needs its script and the payload arrives over the page's own fetch,
   so blocking those would be both broken and evasive. */
const READER_BLOCKED_HOSTS = /(^|\.)(doubleclick|googlesyndication|googleadservices|amazon-adsystem|sharethrough|scorecardresearch|taboola|outbrain|criteo|adnxs|moatads|serving-sys|2mdn|adsafeprotected)\./i;
let readerBlockerInstalled = false;
function installReaderBlocker() {
  if (readerBlockerInstalled) return;
  readerBlockerInstalled = true;
  try {
    const ses = require('electron').session.fromPartition(RENDER_PARTITION);
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
      const t = details.resourceType;
      if (t === 'image' || t === 'media' || t === 'font') return cb({ cancel: true });
      try { if (READER_BLOCKED_HOSTS.test(new URL(details.url).hostname)) return cb({ cancel: true }); } catch (e) {}
      cb({ cancel: false });
    });
  } catch (e) {}
}

async function renderPageHtml(url, timeoutMs) {
  installReaderBlocker();
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      partition: RENDER_PARTITION, offscreen: true, sandbox: true,
      contextIsolation: true, nodeIntegration: false,
      /* Throttled like any hidden page: the reader is the least urgent thing
         the app does and it should not hold a core while someone is browsing.
         The poll that watches for the payload runs in the main process, so the
         throttling that slows the page's own timers does not slow our read. */
      backgroundThrottling: true
    }
  });
  const budget = Math.max(700, timeoutMs || 4000);
  try {
    win.loadURL(url).catch(() => {});
    const until = Date.now() + budget;
    let html = '';
    while (Date.now() < until) {
      html = await win.webContents.executeJavaScript(
        'document.documentElement ? document.documentElement.outerHTML : ""'
      ).catch(() => '');
      if (html && html.indexOf('id="__NEXT_DATA__"') !== -1) return html;
      await new Promise((r) => setTimeout(r, 250));
    }
    return html;                       /* best effort; the caller parses or misses */
  } finally { try { win.destroy(); } catch (e) {} }
}

/* One page load per launch clears IMDb's challenge for the whole session, after
   which any title's page comes back as a plain fetch in about a second instead
   of a render's five and a half. It runs once, well after the home view has
   painted, off the critical path, and silently: a warm-up that fails changes
   nothing a viewer can see, and it is never retried later in the session. */
let imdbWarmStarted = false;
/* The warm-up's cost is the challenge page's own script: measured at seven to
   eight seconds above half a core, and blocking stylesheets on top of images and
   media did not move it, because it is script time. Scripts cannot be touched
   without breaking the page. What can be done is not to spend it while he is
   looking at the app: the warm-up waits for the window to lose focus. */
/* Focus is the whole condition. A window he is looking at is a window whose
   sheet, picker or grid a pegged core would be felt in, and a window he has
   left cannot stutter no matter what runs behind it. Reading the DOM to guess
   at "busy" was the old rule and it deferred the warm-up for as long as he was
   doing anything at all, which is most of a session. */
async function appIsBusy(win) {
  try { return win.isFocused(); } catch (e) { return false; }
}

async function warmImdbSession(win) {
  if (imdbWarmStarted) return;
  /* Waits for the first moment the window is not focused, however long that
     takes. There is nothing to lose by waiting: the warm-up exists so a title
     read is fast, and giving up because he was reading a sheet is the one thing
     it must not do. */
  while (!imdbWarmStarted) {
    if (!win || win.isDestroyed()) return;
    if (!(await appIsBusy(win))) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (imdbWarmStarted) return;
  imdbWarmStarted = true;
  const url = 'https://www.imdb.com/title/tt0111161/videogallery/';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const html = await renderPageHtml(url, attempt === 0 ? 20000 : 25000);
      if (html && html.indexOf('id="__NEXT_DATA__"') !== -1) return;
    } catch (e) { /* silent by design */ }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 3000));
  }
}

/* The same stack the browser uses. A bare node TLS client is what gets the
   challenge in the first place, so the fast path rides Chromium's. */
function electronFetch(url, timeoutMs) {
  /* The same session the page reader uses. net.fetch would ride the default
     session, which no page load ever warms, so every IMDb fetch would pay the
     challenge even when a render had just cleared it in the reader's session. */
  const ses = require('electron').session.fromPartition(RENDER_PARTITION);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs || 8000);
  return ses.fetch(url, {
    signal: ctl.signal,
    headers: { 'accept-language': 'en-US,en;q=0.9' }
  }).then(async (res) => {
    const body = await res.text();
    if (res.status >= 400) { const e = new Error('http ' + res.status); e.status = res.status; throw e; }
    return body;
  }).finally(() => clearTimeout(t));
}

imdb.__setDeps({
  fetchText: electronFetch,
  fetchJson: async (url, t) => JSON.parse(await electronFetch(url, t)),
  browserPayload: async (url, timeoutMs) => {
    const html = await renderPageHtml(url, timeoutMs);
    const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html || '');
    return m ? m[1] : '';
  }
});

const popular = require('./lib/popular');
const relatedTitles = require('./lib/related');
const chartsSvc = require('./lib/charts');

/* Test rigs and the launch-time measurement run against a throwaway profile so
   a "second launch" can be measured without touching the real one. */
if (process.env.NOVA_USERDATA) { try { app.setPath('userData', process.env.NOVA_USERDATA); } catch (e) {} }
const BOOT_T0 = Date.now();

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
/* TMDB wants a two-letter region where it takes one; take it from the same
   locale the rest of the app formats dates with. */
function localeRegion() {
  const loc = (app.getLocale && app.getLocale()) || 'en-US';
  const m = /[-_]([A-Za-z]{2})$/.exec(loc);
  if (m) return m[1].toUpperCase();
  try { const r = new Intl.Locale(loc).region; if (r) return r; } catch (e) {}
  return 'US';
}
function localeLanguage() {
  const loc = (app.getLocale && app.getLocale()) || 'en-US';
  return /^[a-z]{2}(-[A-Z]{2})?$/.test(loc) ? loc : 'en-US';
}

function tmdbKey() {
  return process.env.NOVA_TMDB_KEY || store.getSecret('tmdbKey') || bakedTmdbKey();
}

/* Optional loopback origin. YouTube's embed is stricter about a real http(s)
   origin than about a file:// page, so the self-test can serve the renderer from
   127.0.0.1 on a random port with a random path token. Bound to loopback only,
   and every request without the token is refused. */
let loopback = null;
/* The converter the app carries for the one case no address can fix: a panel
   that serves a show as a container Chromium will not open. Resolved by an
   explicit path inside the app and nowhere else, so a build that lost it says
   so instead of borrowing the one on the machine's PATH. */
const remuxer = new Remuxer({ bin: binPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, dir: __dirname }) });

/* The one loopback route that is not a file. The token is already checked by
   the caller, and the key names a process this app started, so nothing outside
   what was started for this player is reachable. */
function serveRemux(req, res, key) {
  const e = remuxer.get(key);
  if (!e || e.exited) { res.writeHead(404); return res.end('no stream'); }
  res.writeHead(200, { 'content-type': 'video/mp4', 'cache-control': 'no-store', 'accept-ranges': 'none' });
  /* The player moving on or closing ends the request, and the request ending
     is what kills the process. One owner, so a converter can never outlive the
     stream it was started for. */
  let done = false;
  const stop = () => { if (done) return; done = true; remuxer.stop(key); };
  req.on('close', stop);
  res.on('close', stop);
  res.on('error', stop);
  e.child.stdout.pipe(res);
  e.child.stdout.on('error', () => { try { res.end(); } catch (err) {} });
}
function startLoopback(cb) {
  const token = crypto.randomBytes(16).toString('hex');
  /* The app's own directory, not just renderer/: the page loads
     ../lib/match.js and ../lib/dedupe.js, which under file:// reach outside
     renderer/, and a server rooted at renderer/ answers those with 403. Nothing
     outside this directory is reachable, and nothing is served without the
     per-launch token. */
  const root = __dirname;
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (!u.pathname.startsWith('/' + token + '/')) { res.writeHead(403); return res.end('forbidden'); }
    const rel = decodeURIComponent(u.pathname.slice(token.length + 2)) || 'renderer/index.html';
    if (rel.indexOf('remux/') === 0) return serveRemux(req, res, rel.slice('remux/'.length).replace(/\.mp4$/, ''));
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

/* Trailer self-test: count what the embedded player actually fetched and what
   came back. A run that stalls at BUFFERING with zero googlevideo requests has
   a different cause from one that gets 200s and still will not play. */
let netLog = null;
function startNetLog(ses) {
  netLog = { yt: { ok: 0, err: 0, codes: {} }, gv: { ok: 0, err: 0, codes: {} }, bad: [] };
  const bucket = (u) => (/googlevideo\.com/.test(u) ? 'gv' : /(youtube\.com|ytimg\.com|youtube-nocookie\.com)/.test(u) ? 'yt' : null);
  try {
    ses.webRequest.onCompleted((d) => {
      const b = bucket(d.url); if (!b) return;
      netLog[b].ok++;
      const c = String(d.statusCode);
      netLog[b].codes[c] = (netLog[b].codes[c] || 0) + 1;
      if (d.statusCode >= 400 && netLog.bad.length < 6) netLog.bad.push(d.statusCode + ' ' + String(d.url).slice(0, 170));
    });
    ses.webRequest.onErrorOccurred((d) => { const b = bucket(d.url); if (b) netLog[b].err++; });
  } catch (e) {}
}
function netSummary() {
  if (!netLog) return 'net=off';
  const f = (b) => b.ok + '/' + b.err + (Object.keys(b.codes).length ? JSON.stringify(b.codes) : '');
  return 'net=yt:' + f(netLog.yt) + ' gv:' + f(netLog.gv)
    + (netLog.bad.length ? ' bad=' + JSON.stringify(netLog.bad) : ' bad=none');
}

let win = null;
/* The origin the UI is served from, set when the loopback server is up. */
let uiOrigin = '';
let store = null;
let epg = null;
let catalog = null;
let popularSvc = null;
let session = null;
let syncState = { running: false, phase: 'idle', section: null, count: 0, total: 0, error: null };
const TEST = process.env.NOVA_TEST === '1';

function createWindow() {
  /* The window opens inside the space it actually has. A fixed 1440x900 on a
     1366x768 laptop is taller than the work area, so the taskbar cut the second
     row off the bottom of the app. Everything here is measured against the work
     area (the screen minus the taskbar), never the full screen. */
  const wa = screen.getPrimaryDisplay().workAreaSize;
  const roomW = Math.max(480, wa.width - 24);
  const roomH = Math.max(360, wa.height - 24);
  const wantW = Math.min(1440, roomW);
  const wantH = Math.min(900, roomH);
  win = new BrowserWindow({
    width: wantW, height: wantH,
    minWidth: Math.min(880, roomW), minHeight: Math.min(540, roomH),
    frame: false, show: false, backgroundColor: '#07080a', title: 'Cinema',
    icon: path.join(__dirname, 'renderer', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, webSecurity: false,
      spellcheck: false, backgroundThrottling: false
    }
  });
  /* Frameless windows are not centred for us, and a window that opens at the
     screen's top-left edge leaves the bottom under the taskbar. Centre it in
     the work area, which is the rectangle the window can actually occupy. */
  try {
    const wa2 = screen.getPrimaryDisplay().workArea;
    win.setBounds({
      x: Math.round(wa2.x + (wa2.width - wantW) / 2),
      y: Math.round(wa2.y + (wa2.height - wantH) / 2),
      width: wantW, height: wantH
    });
  } catch (e) {}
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
          /* The embed is asked to use the page's own origin; these headers have
             to say the same thing or the player answers one and refuses the
             other. Before the loopback server exists this is the file page, and
             there is nothing truthful to send, so nothing is sent. */
          /* With the UI on a real origin the browser sends a truthful Referer
             and the embed is told the same origin, so nothing needs faking. A
             forged Origin on the player's own fetches is what makes a working
             embed fail, so it is only used for the file:// fallback, which has
             no origin of its own to offer. */
          if (!uiOrigin) {
            details.requestHeaders['Referer'] = 'https://nova.local/';
            details.requestHeaders['Origin'] = 'https://nova.local';
          }
          cb({ requestHeaders: details.requestHeaders });
        }
      );
    }
  } catch (e) {}

  if (process.env.NOVA_SELFTEST === 'trailer') startNetLog(win.webContents.session);
  const useLoopback = process.env.NOVA_ORIGIN === 'loopback' || process.env.NOVA_SELFTEST_ORIGIN === 'loopback';
  if (useLoopback) {
    startLoopback((lb) => {
      win.loadURL('http://127.0.0.1:' + lb.port + '/' + lb.token + '/renderer/index.html');
    });
  } else {
    if (process.env.NOVA_UA_CHROME === '1') {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    try { win.webContents.setUserAgent(chrome); win.webContents.session.setUserAgent(chrome, 'en-US,en;q=0.9'); } catch (e) {}
  }
  /* The UI is served from a loopback origin rather than file://. The page and
     the YouTube embed have to agree on an origin or the player refuses, and
     file:// can never agree with anything. The server is bound to 127.0.0.1 on
     a port the OS picks, it answers only under a per-launch token, and it will
     only ever read files under renderer/. If it fails to start, the window
     falls back to the file:// page exactly as before. */
  startLoopback((lb) => {
    try {
      uiOrigin = 'http://127.0.0.1:' + lb.port;
      win.loadURL(uiOrigin + '/' + lb.token + '/renderer/index.html');
    } catch (e) { win.loadFile(path.join(__dirname, 'renderer', 'index.html')); }
  });
  setTimeout(() => { if (!win.webContents.getURL()) win.loadFile(path.join(__dirname, 'renderer', 'index.html')); }, 4000);
  }
  /* Warm IMDb once the home view has had time to paint. Ten seconds past the
     document load is comfortably after the shelves, the hero and the ratings
     calls; nothing the viewer is looking at waits on this, and a failure here
     is never surfaced. */
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => { warmImdbSession(win); }, 10000);
  });

  /* Show on first paint of the document, not on the first painted frame: the
     shell is a solid near-black and the sync screen fills it immediately, so
     waiting for a full frame just delays the window appearing. */
  win.webContents.once('dom-ready', () => { if (!win.isVisible()) win.show(); });
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => tellWindowState());
  win.on('unmaximize', () => tellWindowState());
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
  catalog = new Catalog(path.join(app.getPath('userData'), 'catalog'));
  /* The Top 10 row: TMDB popularity matched onto the local catalogue. It
     answers from disk and refreshes in the background, so the home screen
     never waits on the network for it. */
  popularSvc = popular.createService({
    userDataDir: app.getPath('userData'),
    /* Shipped with the app so the row is populated at launch, offline, on the
       very first run. A refresh replaces it with a live list. */
    bundledFile: path.join(__dirname, 'lib', 'data', 'trending.json'),
    getKey: tmdbKey,
    getRegion: localeRegion,
    getLanguage: localeLanguage,
    getCatalogue: () => {
      const c = credsKey();
      if (!c) return { vod: [], series: [] };
      return {
        vod: catalog.readSection(c.key, 'vod') || [],
        series: catalog.readSection(c.key, 'series') || []
      };
    },
    onUpdate: (row) => {
      for (const w of BrowserWindow.getAllWindows()) {
        try { w.webContents.send('popular:updated', row); } catch (e) {}
      }
    }
  });
  popularSvc.startTimer();
  /* IMDb ratings. No index ships and nothing is downloaded in bulk: a shelf is
     one GraphQL call, a title the provider only names is resolved through IMDb's
     own suggestion endpoint first, and the answers are cached for 30 days with
     stale-while-revalidate in userData. */
  imdbRating.configure({ dir: path.join(app.getPath('userData'), 'imdb-ratings') });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

/* ---------------- M3U playlists ----------------
   A provider that hands out a playlist link needs no panel calls: the account
   travels inside the link. Same catalogue files, same screens. */
async function readPlaylist(server) {
  const src = String(server || '');
  const text = /^#EXTM3U/i.test(src) ? src : (await request(src, { timeout: 45000 })).body.toString('utf8');
  const p = m3u.parse(text);
  if (!p.channels.length) throw new Error('That playlist has no channels in it');
  return p;
}
function writePlaylistCatalog(key, p) {
  const meta = catalog.readMeta(key) || {};
  meta.counts = { live: p.channels.length, vod: 0, series: 0, cats: p.cats.length };
  meta.complete = { cats: true, live: true, vod: true, series: true };
  meta.completeAll = true;
  meta.epg = false;
  meta.playlist = true;
  meta.startedAt = meta.startedAt || Date.now();
  meta.syncedAt = Date.now();
  meta.error = null;
  catalog.writeMeta(key, meta);
  fs.writeFileSync(catalog.file(key, 'live', 'json'), JSON.stringify(p.channels));
  fs.writeFileSync(catalog.file(key, 'cats', 'json'), JSON.stringify({ live: p.cats, vod: [], series: [] }));
  return meta;
}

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

/* ---------------- catalogue ---------------- */
function credsKey() {
  const creds = store.getCreds();
  if (!creds) return null;
  const key = looksLikePlaylist(creds.server) ? catalog.key('m3u', creds.username || 'playlist') : catalog.key(creds.server, creds.username);
  return { creds, key };
}

ipcMain.handle('catalog:open', async (_e, arg) => {
  const c = credsKey();
  if (!c) return { ok: false, reason: 'no-creds' };
  const meta = catalog.readMeta(c.key);
  if (!meta) return { ok: false, reason: 'empty', server_url: c.creds.server, username: c.creds.username };
  const t0 = Date.now();
  const home = catalog.home(c.key, (arg && arg.ids) || []);
  return { ok: true, key: c.key, meta, home, server_url: c.creds.server, username: c.creds.username, ms: Date.now() - t0 };
});

ipcMain.handle('catalog:all', async (_e, { section }) => {
  const c = credsKey();
  if (!c) return { section, count: 0, items: [], ms: 0 };
  const t0 = Date.now();
  const items = catalog.readSection(c.key, section) || [];
  return { section, count: items.length, items, ms: Date.now() - t0 };
});

ipcMain.handle('catalog:cats', async () => {
  const c = credsKey();
  if (!c) return { live: [], vod: [], series: [] };
  return catalog.readSection(c.key, 'cats') || { live: [], vod: [], series: [] };
});

ipcMain.handle('catalog:status', async () => {
  const c = credsKey();
  return { running: syncState.running, state: syncState, meta: c ? catalog.readMeta(c.key) : null };
});

ipcMain.handle('catalog:index-get', async () => {
  const c = credsKey();
  return c ? catalog.readIndex(c.key) : null;
});
ipcMain.handle('catalog:index-put', async (_e, data) => {
  const c = credsKey();
  return c ? catalog.writeIndex(c.key, data) : false;
});

ipcMain.handle('catalog:sync', async () => {
  if (syncState.running) return { started: false, running: true };
  const creds = store.getCreds();
  if (!creds) return { started: false, error: 'Not signed in' };
  if (looksLikePlaylist(creds.server)) {
    syncState = { running: true, phase: 'playlist', section: null, count: 0, total: 0, error: null, startedAt: Date.now() };
    try {
      const p = await readPlaylist(creds.server);
      const meta = writePlaylistCatalog(catalog.key('m3u', creds.username || 'playlist'), p);
      session = { playlist: true, urls: new Map(p.channels.map((c) => [c.id, c.url])), userInfo: { username: creds.username, status: 'Active' }, serverInfo: null };
      syncState = { running: false, phase: 'done', section: null, count: p.channels.length, total: p.channels.length, counts: meta.counts, complete: true, error: null, startedAt: syncState.startedAt };
      return { started: true, playlist: true, meta };
    } catch (e) {
      syncState = { running: false, phase: 'error', section: null, count: 0, total: 0, error: e.message, startedAt: syncState.startedAt };
      return { started: true, error: e.message };
    }
  }
  syncState = { running: true, phase: 'auth', section: null, count: 0, total: 0, error: null, startedAt: Date.now() };
  const send = () => { if (win && !win.isDestroyed()) win.webContents.send('catalog:progress', Object.assign({}, syncState)); };
  send();
  const xt = new Xtream(creds.server, creds.username, creds.password);
  const key = catalog.key(xt.server, xt.username);
  const emit = (p) => { Object.assign(syncState, p); send(); };
  (async () => {
    try {
      const data = (await xt.authWithFallback()).data;
      session = { xtream: xt, userInfo: data.user_info, serverInfo: data.server_info };
      if (win && !win.isDestroyed()) win.webContents.send('auth:ready', { ok: true, user: publicUserInfo(data.user_info), server: data.server_info, server_url: xt.server });

      emit({ phase: 'sync', section: 'cats' });
      const meta = await catalog.sync(xt, key, emit);
      emit({ phase: 'done', complete: !!meta.completeAll, counts: meta.counts, epg: !!meta.epg, error: meta.error || null });
    } catch (e) {
      emit({ phase: 'error', error: e.message || 'Sync failed' });
    } finally {
      syncState.running = false;
      send();
    }
  })();
  return { started: true };
});

ipcMain.handle('boot:mark', async (_e, { name }) => {
  console.log('NOVA T ' + name + ' ' + (Date.now() - BOOT_T0));
  return true;
});

/* The unmaximized bounds are remembered here and restored exactly, because
   unmaximize() alone does not always put a frameless window back where it was.
   He runs the app at about 1000x600, so that size has to come back untouched. */
let normalBounds = null;
function tellWindowState() {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.send('win:state', { maximized: win.isMaximized() }); } catch (e) {}
}
ipcMain.handle('win:action', (_e, action) => {
  console.log('NOVA T win-action ' + action + ' ' + (Date.now() - BOOT_T0));
  if (!win) return null;
  if (action === 'min') win.minimize();
  else if (action === 'max') {
    if (win.isMaximized()) {
      win.unmaximize();
      if (normalBounds) win.setBounds(normalBounds);
    } else {
      const b = win.getBounds();
      if (b.width > 0 && b.height > 0) normalBounds = b;
      win.maximize();
    }
    tellWindowState();
  } else if (action === 'close') win.close();
  return { maximized: win.isMaximized(), bounds: win.getBounds() };
});

/* Dragging a maximized frameless window. Windows restores a normal window as
   soon as it is dragged; a frameless one gets no such treatment, so the drag
   starts on a maximized window and stays maximized. This restores it at the
   moment the drag begins and puts the window under the cursor at the same
   relative point across it, which is what the system does for a framed
   window. One message, no cursor polling, so nothing can fight the drag. */
ipcMain.on('win:restoreAt', (_e, relX) => {
  if (!win || win.isDestroyed() || !win.isMaximized()) return;
  try {
    const cursor = screen.getCursorScreenPoint();
    const b = normalBounds || win.getNormalBounds();
    const rel = Math.min(1, Math.max(0, Number(relX) || 0.5));
    /* Defensive on purpose: this runs on a real drag, so the restored window
       must never be zero-sized or end up off screen, whatever the stored
       bounds say. */
    const width = Math.max(360, Math.min(Number(b.width) || 1000, 8000));
    const height = Math.max(240, Math.min(Number(b.height) || 600, 8000));
    const area = screen.getDisplayNearestPoint(cursor).workArea;
    let x = Math.round(cursor.x - rel * width);
    let y = Math.round(cursor.y - 18);
    x = Math.min(Math.max(x, area.x - width + 160), area.x + area.width - 160);
    y = Math.min(Math.max(y, area.y), area.y + area.height - 80);
    win.unmaximize();
    win.setBounds({ x, y, width, height });
    normalBounds = { x, y, width, height };
    tellWindowState();
  } catch (e) {}
});

ipcMain.handle('auth:connect', async (_e, { server, username, password, remember }) => {
  const fail = async (e) => {
    /* Keep the details so the diagnostics can ask the same server the same
       questions, and hand the verdict back with the failure. */
    try { store.setCreds({ server: String(server || '').trim(), username: username || '', password: password || '' }); } catch (e2) {}
    lastDiag = await diagReport();
    return { ok: false, error: e.message || 'Could not connect', diag: lastDiag };
  };
  try {
    if (looksLikePlaylist(server)) {
      const p = await readPlaylist(server);
      session = { playlist: true, urls: new Map(p.channels.map((c) => [c.id, c.url])), userInfo: { username: username || 'playlist', status: 'Active' }, serverInfo: null };
      if (remember !== false) store.setCreds({ server: String(server).trim(), username: username || 'playlist', password: password || '' });
      return { ok: true, playlist: true, user: publicUserInfo(session.userInfo), server: null, server_url: 'M3U playlist', channels: p.channels.length };
    }
    const xt = new Xtream(server, username, password);
    const data = (await xt.authWithFallback()).data;
    session = { xtream: xt, userInfo: data.user_info, serverInfo: data.server_info };
    if (remember !== false) store.setCreds({ server: xt.server, username: xt.username, password: xt.password });
    /* One run at connect, kept for Settings and for the empty screen. */
    diagReport().then((d) => { lastDiag = d; }).catch(() => {});
    return { ok: true, user: publicUserInfo(data.user_info), server: data.server_info, server_url: xt.server };
  } catch (e) {
    return fail(e);
  }
});

ipcMain.handle('auth:auto', async () => {
  const creds = store.getCreds();
  if (!creds) return { ok: false };
  if (looksLikePlaylist(creds.server)) {
    try {
      const p = await readPlaylist(creds.server);
      session = { playlist: true, urls: new Map(p.channels.map((c) => [c.id, c.url])), userInfo: { username: creds.username, status: 'Active' }, serverInfo: null };
      writePlaylistCatalog(catalog.key('m3u', creds.username || 'playlist'), p);
      return { ok: true, playlist: true, user: publicUserInfo(session.userInfo), server: null, server_url: 'M3U playlist', channels: p.channels.length };
    } catch (e) {
      return { ok: false, error: e.message, server_url: creds.server, username: creds.username };
    }
  }
  try {
    const xt = new Xtream(creds.server, creds.username, creds.password);
    const data = (await xt.authWithFallback()).data;
    session = { xtream: xt, userInfo: data.user_info, serverInfo: data.server_info };
    if (xt.server !== creds.server) store.setCreds({ server: xt.server, username: creds.username, password: creds.password });
    return { ok: true, user: publicUserInfo(data.user_info), server: data.server_info, server_url: xt.server };
  } catch (e) {
    return { ok: false, error: e.message, server_url: creds.server, username: creds.username };
  }
});

ipcMain.handle('auth:logout', async () => { store.clearCreds(); session = null; return { ok: true }; });
ipcMain.handle('auth:user', async () => session ? { user: publicUserInfo(session.userInfo), server: session.serverInfo } : null);

/* Episodes and film details are fetched when a title is opened, then kept on
   disk. Xtream serves episodes per series, so walking 15,888 series during a
   sync would take hours and hammer the provider; opening one costs one call,
   and opening it again costs none. */
/* A payload with nothing usable in it is not a seven-day answer. An empty
   episode map cached once keeps a working show broken until the cache ages
   out, which is exactly how a fix that worked on the day looks like it never
   landed. Only a payload carrying what the screen needs is kept, and the file
   name carries a schema number so an older build's entry is never read by a
   newer one. */
function infoCacheUsable(kind, r) {
  if (!r || typeof r !== 'object') return false;
  if (kind === 's') return !!(r.episodes && Object.keys(r.episodes).length);
  if (kind === 'v') return !!(r.movie_data || r.info);
  return true;
}
function infoCacheFile(kind, id) {
  const safe = String(id).replace(/[^0-9A-Za-z_-]/g, '');
  return path.join(app.getPath('userData'), 'info-cache', 'v2-' + kind + '-' + safe + '.json');
}
async function cachedInfo(kind, id, action, params) {
  const f = infoCacheFile(kind, id);
  try {
    const st = fs.statSync(f);
    if (Date.now() - st.mtimeMs < 7 * 86400e3) return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {}
  const r = await ensureSession().xtream.call(action, params);
  if (infoCacheUsable(kind, r)) {
    try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(r)); } catch (e) {}
  }
  return r;
}
ipcMain.handle('info:series', async (_e, { id }) => cachedInfo('s', id, 'get_series_info', { series_id: id }));
ipcMain.handle('info:vod', async (_e, { id }) => cachedInfo('v', id, 'get_vod_info', { vod_id: id }));

ipcMain.handle('xtream:call', async (_e, { action, params }) => ensureSession().xtream.call(action, params || {}));
/* The provider's own address for a title, lifted out of the handler so the
   trailer chain can build the same address for the film's own window. */
async function streamUrlFor(kind, id, ext) {
  const s = ensureSession();
  if (s.playlist) {
    const u = s.urls.get(String(id));
    if (!u) throw new Error('That channel is not in the playlist');
    return u;
  }
  return s.xtream.streamUrl(kind, id, ext);
}
ipcMain.handle('stream:url', async (_e, { kind, id, ext }) => streamUrlFor(kind, id, ext));
/* What the provider answers for a stream address. The player asks once, only
   after a failure it cannot explain by itself: a video element's error 4 covers
   both a title the panel no longer has and a format this build cannot decode,
   and the status is what separates them. */
/* An address carries the account in its path as well as in its query string,
   and a panel echoes it back in its error bodies. Anything that leaves this
   process for a screen or a clipboard goes through this first. */
function redactCreds(s) {
  return String(s == null ? '' : s)
    .replace(/(password=)[^&\s"']*/gi, '$1***')
    .replace(/("password"\s*:\s*")[^"]*(")/gi, '$1***$2')
    .replace(/\/(live|movie|series|timeshift)\/([^\/\s"']+)\/([^\/\s"']+)\//gi, '/$1/***/***/');
}

ipcMain.handle('stream:probe', async (_e, url) => {
  /* What the provider answered, not only its status: the content type and the
     first line of its body are what separate a title the panel dropped from a
     container it will not serve, and both are scrubbed of the account before
     they leave this process. */
  const out = { status: 0, type: '', bytes: 0, error: '' };
  if (!url) return out;
  try {
    const r = await request(String(url), { method: 'GET', timeout: 8000, headers: { Range: 'bytes=0-0' } });
    out.status = Number(r && r.status) || 0;
    out.type = String((r && r.headers && r.headers['content-type']) || '').split(';')[0];
    out.bytes = r && r.body ? r.body.length : 0;
    if (out.status >= 400 && r && r.body) out.error = redactCreds(r.body.toString('utf8').slice(0, 200)).replace(/\s+/g, ' ').trim();
  } catch (e) { out.error = String((e && e.message) || e).slice(0, 200); }
  return out;
});

function srtToVtt(srt) {
  const body = srt.replace(/\r+/g, '').replace(/^\d+\s*$/gm, '').trim();
  return 'WEBVTT\n\n' + body.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2') + '\n';
}
/* The last resort for a container this player cannot open. It is asked for
   only after a failure that says the bytes arrived and could not be used, and
   it answers with a loopback address the engine already in the page can play.
   Every answer carries the binary that was used, so a failure report can say
   which one it was rather than leaving the gate to guess. */
ipcMain.handle('stream:remux', async (_e, req) => {
  const r = req || {};
  if (!loopback) return { ok: false, reason: 'the app is still starting', bin: remuxer.bin };
  const at = Math.max(0, Math.round(Number(r.at) || 0));
  const key = crypto.randomBytes(8).toString('hex');
  let input = r.url || '';
  if (!input) {
    try { input = await streamUrlFor(r.kind || 'movie', r.id, r.ext); }
    catch (e) { return { ok: false, reason: e.message, bin: remuxer.bin }; }
  }
  const started = await remuxer.start(key, { input: input, at: at });
  if (!started.ok) return { ok: false, reason: started.reason || 'the converter could not start', bin: remuxer.bin, at: at };
  return { ok: true, url: 'http://127.0.0.1:' + loopback.port + '/' + loopback.token + '/remux/' + key + '.mp4', mode: started.mode, reason: started.reason, bin: started.bin, at: at, duration: (started.info && started.info.duration) || 0 };
});
ipcMain.handle('stream:remux-stop', async () => remuxer.stopAll());
ipcMain.handle('remux:info', async () => remuxer.info());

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
/* Programme data for 10,000 channels is mostly never looked at, so it is
   fetched per channel as cards come on screen and cached for five minutes. */
const epgShort = new Map();
function b64(v) {
  const s0 = String(v == null ? '' : v);
  if (!/^[A-Za-z0-9+/=]{8,}$/.test(s0)) return s0;
  try { const t = Buffer.from(s0, 'base64').toString('utf8'); return /[\x00-\x08]/.test(t) ? s0 : t; } catch (e) { return s0; }
}
ipcMain.handle('epg:short', async (_e, { ids }) => {
  const out = {};
  const now = Date.now();
  const want = [];
  for (const id of ids || []) {
    const k = String(id);
    const c = epgShort.get(k);
    if (c && now - c.ts < 5 * 60 * 1000) out[k] = c.list; else want.push(k);
  }
  const s0 = session;
  if (s0 && want.length) {
    await Promise.all(want.slice(0, 48).map(async (id) => {
      try {
        const r = await s0.xtream.call('get_short_epg', { stream_id: id, limit: 8 });
        const list = ((r && r.epg_listings) || []).map(p => ({
          start: Number(p.start_timestamp) || Math.round(new Date(p.start).getTime() / 1000) || 0,
          stop: Number(p.stop_timestamp) || Math.round(new Date(p.end).getTime() / 1000) || 0,
          title: b64(p.title),
          desc: b64(p.description)
        })).filter(p => p.start);
        epgShort.set(id, { ts: now, list });
        out[id] = list;
      } catch (e) { out[id] = []; }
    }));
  }
  return out;
});
ipcMain.handle('epg:status', async () => ({ fresh: true, ts: 0, channels: epgShort.size, mode: 'on demand' }));
ipcMain.handle('epg:refresh', async () => { epgShort.clear(); return { ok: true }; });

ipcMain.handle('lib:get', async () => store.getLibrary());
ipcMain.handle('lib:set', async (_e, lib) => { store.setLibrary(lib); return true; });
ipcMain.handle('settings:get', async () => {
  const s = Object.assign({}, store.getSettings());
  s.tmdbKeySet = store.hasSecret('tmdbKey');
  /* Whether a saved login survives a restart, and why not when it cannot. */
  s.persistence = store.persistence();
  return s;                       // the key itself never leaves the main process
});
ipcMain.handle('settings:set', async (_e, s) => {
  const patch = Object.assign({}, s || {});
  if ('tmdbKey' in patch) { store.setSecret('tmdbKey', patch.tmdbKey); delete patch.tmdbKey; }
  store.setSettings(patch);
  const out = Object.assign({}, store.getSettings());
  out.tmdbKeySet = store.hasSecret('tmdbKey');
  out.persistence = store.persistence();
  return out;
});
/* A YouTube id can arrive as a bare id or as a full watch/short URL. */
function ytId(v) {
  const t = String(v || '').trim();
  if (!t) return '';
  const m = t.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(t) ? t : '';
}
ipcMain.handle('popular:get', async () => {
  const fallback = { ok: false, driving: 'rating', label: 'Top 10 on your server', sub: 'Ranked by rating', items: [], matched: 0, rate: 0 };
  try { return popularSvc ? popularSvc.get() : fallback; } catch (e) { return fallback; }
});
ipcMain.handle('popular:refresh', async () => {
  try { return popularSvc ? await popularSvc.refresh(true) : null; } catch (e) { return null; }
});
/* The billboard's chart: TMDB's top-rated films and series, ranked, with each
   entry's own vote count kept so the renderer can decide how far to trust it.
   The lookup against his catalogue happens in the renderer, where the catalogue
   already sits and where the row that comes out is the panel's own object. This
   only answers the chart question, and says why when it cannot. */
ipcMain.handle('hero:charts', async () => {
  const key = tmdbKey();
  if (!key) { console.log('[hero] charts unavailable reason=no-key'); return { ok: false, reason: 'no-key', entries: [] }; }
  try {
    const r = await chartsSvc.charts({ key, language: localeLanguage() });
    console.log('[hero] charts ' + (r.ok ? 'entries=' + r.entries.length : 'unavailable reason=' + r.reason));
    return r;
  } catch (e) {
    console.log('[hero] charts unavailable reason=' + ((e && e.message) || 'error'));
    return { ok: false, reason: 'unreachable', entries: [] };
  }
});
/* Which path put the title on the billboard is decided in the renderer, because
   the catalogue is there. This is how that decision reaches the app's own log,
   so nobody has to infer it from the picture. */
ipcMain.handle('hero:report', (_e, line) => {
  console.log('[hero] ' + String(line == null ? '' : line).slice(0, 400));
  return true;
});
/* One call for the sheet. Always answers with something playable: the chain
   ends at the film's own thirty seconds, so there is no "no trailer" branch
   left for the UI to invent. Signed URLs never reach a log. */
const trailerSources = require('./lib/trailer-sources');
async function trailerResolve(item) {
  const it = item || {};
  /* A season page must never be answered by the show's own trailer, which is
     what the gallery chain would hand back. So it declines here and the sheet
     falls through to trailer:find, which asks TMDB per season. Every other
     caller is untouched: this branch needs a series and a season, and nothing
     else carries one. */
  if (it.kind === 'series' && Number(it.season) > 0) {
    return { ok: false, source: 'none', reason: 'season', url: '', ext: '', title: it.name || '', videoId: '' };
  }
  const r = await trailerSources.resolveAny({
    kind: it.kind, name: it.name, year: it.year || it.released,
    runtime: it.runtime || it.duration, id: it.id, ext: it.ext, tconst: it.tconst || it.imdbId
  }, { deadlineMs: 4000, render: renderPageHtml });
  if (r && r.ok && r.clip && !r.url) {
    /* The film's own window: the address is the provider's, built exactly as
       the player builds it. */
    try {
      const ext = it.ext || (it.kind === 'live' ? 'm3u8' : 'mp4');
      r.url = await streamUrlFor(it.kind || 'movie', it.id, ext);
      r.ext = ext;
    } catch (e) { r.url = ''; }
  }
  return r;
}
ipcMain.handle('trailer:resolve', async (_e, item) => {
  const out = await trailerResolve(item);
  /* The picker's page is warmed while the trailer plays, so opening the picker
     a second later does not start a page load with the panel already on screen.
     Nothing awaits this: the trailer is the thing being waited for. */
  if (out && out.tconst) { try { imdb.galleryPropsFor(out.tconst, { deadlineMs: 20000 }); } catch (e) {} }
  return out;
});
ipcMain.handle('trailer:resolve-refresh', async (_e, item) => {
  /* The IMDb entry for this title is dropped so the page is read again. */
  try { require('./lib/imdb').invalidate(item && (item.tconst || item.imdbId)); } catch (e) {}
  return trailerResolve(item);
});
ipcMain.handle('trailer:find', async (_e, item) => {
  if (!item) return { available: true, trailer: null };
  /* The catalogue row can carry the id itself. That costs no provider call and
     no matching, and it is for this exact film, so it goes before everything. */
  const rowId = ytId(item.youtube || item.youtube_trailer || '');
  if (rowId) return { available: true, trailer: { key: rowId, source: 'provider', tier: 'trailer' } };
  /* The provider's own record comes first. A youtube_trailer from his panel is
     for this exact film, so it cannot be the wrong title, and it needs no
     TMDB key and no matching. */
  let provider = null, meta = { kind: item.kind, name: item.name, released: item.released, added: item.added };
  try {
    const s0 = ensureSession();
    if (item.kind === 'movie') {
      const r = await s0.xtream.call('get_vod_info', { vod_id: item.id });
      const d = (r && r.info) || {};
      const pid = ytId(d.youtube_trailer || d.trailer || d.youtube_trailer_code || d.trailer_url);
      if (pid) provider = pid;
      meta = { kind: 'movie', name: d.name || item.name, released: d.releasedate || d.release_date || item.released, runtime: d.duration || '', cast: d.cast || d.actors || '', director: d.director || '' };
    } else if (item.kind === 'series') {
      const r = await s0.xtream.call('get_series_info', { series_id: item.id });
      const d = (r && r.info) || {};
      const pid = ytId(d.youtube_trailer || d.trailer || d.youtube_trailer_code);
      if (pid) provider = pid;
      meta = { kind: 'series', name: d.name || item.name, released: d.releaseDate || d.releasedate || item.released, runtime: d.episode_run_time || '', cast: d.cast || '', director: d.director || '' };
    }
  } catch (e) { /* provider metadata unavailable: fall through to TMDB */ }
  if (provider) return { available: true, trailer: { key: provider, source: 'provider', tier: 'trailer' } };
  /* Reached from a season sheet: the gallery declined, so this is where the
     season's own trailer is asked for, and where an honest miss is returned
     when TMDB has nothing for that season. */
  if (item.kind === 'series' && Number(item.season) > 0) {
    const skey = tmdbKey();
    if (skey) {
      try {
        const hit = await tmdb.seasonVideos(skey, meta, item.season, { language: localeLanguage() });
        if (hit) return { available: true, trailer: Object.assign({ source: 'tmdb-season' }, hit) };
      } catch (e) { /* fall through to the honest miss */ }
    }
    return { available: false, reason: 'no-season-trailer' };
  }
  const key = tmdbKey();
  if (!key) return { available: false, reason: 'no-key' };
  try {
    /* His language first inside each tier, then English, then anything. */
    const hit = await tmdb.lookup(key, meta, { language: localeLanguage() });
    /* Which tier answered is logged, not guessed: official trailer, plain
       trailer, official teaser, plain teaser, in his language first. */
    if (hit) console.log('[trailer] ' + meta.kind + ' "' + meta.name + '" tier=' + hit.tier + ' lang=' + (hit.language || '-') + ' official=' + !!hit.official);
    return hit ? { available: true, trailer: Object.assign({ source: 'tmdb' }, hit) } : { available: true, trailer: null };
  } catch (e) {
    return { available: true, trailer: null, error: e.message };
  }
});
/* Cast for the detail page. The provider's own cast wins whenever it sends
   one; only when it sends none does TMDB answer, and that answer is cached per
   title in lib/tmdb.js so a title costs one lookup. */
ipcMain.handle('tmdb:backdrop', async (_e, item) => {
  const key = tmdbKey();
  if (!key) return null;
  try { return await tmdb.backdrop(key, item || {}); } catch (e) { return null; }
});
/* Title logos. One lookup per title, cached in lib/tmdb.js, and only on a
   confident match: exact title, the same year, and a corroborating field when
   the name is ambiguous. No key means no logo, which is why the text title is
   always the thing that paints first. */
ipcMain.handle('tmdb:logo', async (_e, item) => {
  const key = tmdbKey();
  if (!key) return null;
  try { return await tmdb.logo(key, item || {}); } catch (e) { return null; }
});
ipcMain.handle('tmdb:actor', async (_e, name) => {
  const key = tmdbKey();
  if (!key) return { ok: false, reason: 'no-key' };
  try {
    const p = await tmdb.person(key, String(name || ''));
    return p ? { ok: true, person: p } : { ok: true, person: null };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('tmdb:credits', async (_e, item) => {
  const it = item || {};
  const providerCast = String(it.cast || '').split(/[,;|]/).map((x) => x.trim()).filter(Boolean);
  const director = String(it.director || '');
  /* The provider sends names and nothing else - no face, no character - so it
     no longer answers first and ends the lookup. TMDB's credits are what carry
     a face and a role; the provider's list is the fallback for a machine with
     no key, and `source` says which one this is so nothing pretends to be the
     other. */
  const key = tmdbKey();
  if (key) {
    try {
      const r = await tmdb.credits(key, { kind: it.kind, name: it.name, released: it.released, year: it.year });
      if (r && Array.isArray(r.cast) && r.cast.length) {
        return { source: 'tmdb', director: r.director || director, cast: r.cast, tmdbId: r.tmdbId };
      }
    } catch (e) { /* fall through to the provider's names */ }
  }
  if (providerCast.length) {
    return { source: 'provider', director, cast: providerCast.slice(0, 12).map((n) => ({ name: n, character: '', profile: '' })) };
  }
  return { source: 'none', director, cast: [], reason: key ? 'no-match' : 'no-key' };
});
/* "More like this". TMDB's own answer for the title on screen, cached per
   title in lib/related.js. The renderer resolves these against his catalogue
   and paints the row before this ever answers, so a slow round trip costs the
   row nothing. */
ipcMain.handle('tmdb:related', async (_e, item) => {
  const it = item || {};
  const key = tmdbKey();
  if (!key) return { found: false, entries: [], reason: 'no-key' };
  try {
    const r = await relatedTitles.related(key, {
      kind: it.kind === 'series' ? 'series' : 'movie',
      name: String(it.name || ''),
      released: it.released || it.releaseDate || '',
      year: it.year
    });
    return Object.assign({ ok: true }, r);
  } catch (e) {
    return { ok: false, found: false, entries: [], error: e.message };
  }
});
/* ---------------- the trailer picker ----------------
   Every video IMDb states for a title, grouped: the show itself first, then
   each season ascending, and inside a group the source's own order. Page one
   and the pages after it are the same pagination request the site makes, sent
   with the site's own headers on this session so its cookies ride along;
   nothing here reads a page in a browser.

   Pacing, retries and stop reasons live in lib/trailer-gallery.js, whose
   budget (12 s, 8 pages) is deliberately separate from the play chain's 4 s:
   the picker opens on the first page and the rows fill in behind it.

   The answer is cached per show for a week, and a walk that stopped early
   resumes from its cursor instead of starting again. A capped or errored walk
   gets one background retry, twenty seconds after the sheet is up, merged into
   the cache: the list the viewer is looking at is never rebuilt under their
   cursor. */
const G = require('./lib/trailer-gallery.js');
const galleryDir = path.join(app.getPath('userData'), 'gallery');
const galleryRetry = new Set();
/* The ids this app has already resolved, kept across restarts: a title resolved
   once is never resolved again, which is the cold read the picker pays for. */
try { imdb.loadIndex(path.join(app.getPath('userData'), 'imdb-ids.json')); } catch (e) {}
/* The playback URLs a title has already been given, each with its own Expires:
   a title played once is played again for a day without a page read. */
try { imdb.loadUrlStore(path.join(app.getPath('userData'), 'imdb-urls.json')); } catch (e) {}
app.on('will-quit', () => { try { remuxer.stopAll(); } catch (e) {} try { imdb.saveIndex(); imdb.saveUrlStore(); } catch (e) {} });

function pageOfNodes(nodes, total) {
  return { contentData: { data: { title: { videoStrip: {
    edges: nodes.map((n) => ({ node: n })),
    total: total == null ? null : total,
    pageInfo: null
  } } } } };
}

async function galleryFetchPage(showTconst, cursor) {
  /* The renderer partition by name: `session` in this file is the provider
     session, not Electron's module. */
  const ses = require('electron').session.fromPartition(RENDER_PARTITION);
  const res = await ses.fetch(G.galleryUrl(showTconst, { cursor: cursor, first: 50 }), { headers: G.GALLERY_HEADERS });
  if (!res.ok) { const e = new Error('http ' + res.status); e.status = res.status; throw e; }
  return G.galleryPage(await res.json());
}

async function walkGallery(showTconst, start) {
  const s = start || {};
  const nodes = Array.isArray(s.nodes) ? s.nodes.slice() : [];
  const seen = new Set(nodes.map((n) => n && n.id).filter(Boolean));
  /* Paging needs a cursor the title page carried; without one there is nothing
     to walk from and the first-page request is rejected as bad input. The page
     read for that cursor is the first page of the list, so its videos go into
     the answer too: reading fifty videos for a cursor and then throwing them
     away is how a walk over a three-video strip returned twenty-four of
     seventy-four and called it finished. */
  if (!s.cursor) {
    try {
      const page = await readGalleryPage(showTconst);
      if (page.info && page.info.endCursor) s.cursor = page.info.endCursor;
      for (const n of page.nodes) {
        const id = n && n.id;
        if (id && !seen.has(id)) { seen.add(id); nodes.push(n); }
      }
    } catch (e) {}
  }
  if (!s.cursor) return { nodes: nodes, cursor: null, total: null, complete: false, stop: 'no-cursor' };
  const walked = await G.paginate({
    startCursor: s.cursor || null,
    maxPages: 8,
    budgetMs: 12000,
    fetchPage: (cursor) => galleryFetchPage(showTconst, cursor)
  });
  for (const n of walked.nodes) {
    const id = n && n.id;
    if (id && !seen.has(id)) { seen.add(id); nodes.push(n); }
  }
  return { nodes: nodes, cursor: walked.cursor, total: walked.total, complete: walked.complete, stop: walked.stop };
}

function nodesFromCache(entry) {
  const out = [];
  for (const page of (entry && entry.pages) || []) for (const n of G.videoNodes(page)) out.push(n);
  return out;
}

/* A gallery with no videos in it is never written to the cache: the only thing
   a remembered empty gallery can do is answer a later open with "No trailers"
   before reading anything at all. */
function saveGallery(showTconst, nodes, cursor, total, complete, stop) {
  if (!Array.isArray(nodes) || !nodes.length) return false;
  G.saveCache({ dir: galleryDir, tconst: showTconst, entry: {
    pages: [pageOfNodes(nodes, total)], cursor: cursor || null, total: total == null ? null : total,
    complete: complete === true, stop: stop || null, pagesFetched: 1
  } });
  return true;
}

/* One retry per show, well after the sheet is on screen. It only ever writes
   the cache; nothing is pushed into a picker that is already open. */
function scheduleGalleryRetry(showTconst) {
  if (galleryRetry.has(showTconst)) return;
  galleryRetry.add(showTconst);
  const t = setTimeout(async () => {
    try {
      const hit = G.loadCache({ dir: galleryDir, tconst: showTconst });
      if (!hit.usable || hit.entry.complete) return;
      const w = await walkGallery(showTconst, { nodes: nodesFromCache(hit.entry), cursor: hit.cursor });
      saveGallery(showTconst, w.nodes, w.cursor, w.total, w.complete, w.stop);
    } catch (e) { /* a retry that fails is not an error the viewer sees */ }
    finally { galleryRetry.delete(showTconst); }
  }, 20000);
  if (t.unref) t.unref();
}

/* Phase one: the title's own page, which carries the newest videos and plants
   the session cookies the paging needs. Phase two: the rest of the pages, at
   the pacing lib/trailer-gallery.js sets. The picker asks for phase one, paints,
   then asks for phase two and fills in: nothing waits fifteen seconds for a
   list that is already useful after one. */
/* Page one of the picker: the videogallery page's own payload, fifty videos and
   the cursor to page from. See lib/imdb.js galleryPropsFor for why the title
   page's twelve-item strip is not this.

   The deadline is fitted to the read: twelve cold reads, one per title, first
   read of a session (four films and four series), took 0.66 s to 3.75 s, and
   the slowest read taken while a 5.6 s title page read was in flight took
   4.6 s. Fifteen seconds is a ceiling above that worst case, not a wait: the
   panel paints from the title page's strip while it runs. It is a ceiling, not
   a fix: the short list was never the clock, it was a walk that called twenty
   four of seventy four videos finished. */
const GALLERY_READ_MS = 15000;
async function readGalleryProps(tconst) {
  const t0 = Date.now();
  let pp = null;
  try { pp = await imdb.galleryPropsFor(tconst, { deadlineMs: GALLERY_READ_MS }); } catch (e) { pp = null; }
  /* One counts-only line per read: what a cold gallery page costs is a fact the
     next person to touch this deadline needs, and it is not visible from a
     panel that paints from the title page while it waits. */
  const info = pp ? G.pageInfo(pp) : null;
  const nodes = pp ? G.videoNodes(pp) : [];
  console.log('[imdb] gallery tconst=' + String(tconst) + ' ms=' + (Date.now() - t0) +
    ' status=' + (pp ? 'ok' : 'none') + ' videos=' + nodes.length +
    ' total=' + (info && info.total != null ? info.total : '-') +
    ' cursor=' + (info && info.endCursor ? 'yes' : 'no'));
  return pp;
}

/* One gallery page, and the check that a page claiming to be the whole list is
   telling the truth. A degraded read states a small total and carries nothing
   after it, which reads exactly like a title that has three videos: it is read
   once more, and only a second read that agrees is allowed to call the list
   finished. A second read that is bigger is the page to believe; a second read
   that never comes back is not a reason to claim the list is whole. */
async function readGalleryPage(show) {
  const first = await readGalleryProps(show);
  const info = first ? G.pageInfo(first) : { total: null, endCursor: null };
  const nodes = first ? G.videoNodes(first) : [];
  if (!first || !G.claimsWhole(info, nodes)) return { pp: first, nodes: nodes, info: info, unverified: false };
  const again = await readGalleryProps(show);
  const second = again ? { nodes: G.videoNodes(again), info: G.pageInfo(again) } : null;
  const bigger = !!second && G.isBigger({ nodes: nodes, info: info }, second);
  /* One line, counts only: a thin page that stays thin is a fact about the
     read, and the next person to look at a short list needs to see it. */
  console.log('[imdb] thin-page tconst=' + show + ' first=' + nodes.length + '/' + (info.total == null ? '-' : info.total) +
    ' second=' + (second ? second.nodes.length + '/' + (second.info.total == null ? '-' : second.info.total) : 'none') +
    ' status=' + (!second ? 'unverified' : (bigger ? 'bigger' : 'agreed')));
  if (bigger) return { pp: again, nodes: second.nodes, info: second.info, unverified: false };
  return { pp: first, nodes: nodes, info: info, unverified: !second };
}

async function readTitlePageProps(tconst) {
  /* The page the trailer chain already read for this title, if it did: the
     picker must not start a second ten-second read of a page that is in memory.
     A cold open with no trailer played yet does pay for one read. */
  try {
    const pp = await imdb.pagePropsFor(tconst, { deadlineMs: 6000 });
    if (pp) return pp;
  } catch (e) {}
  const html = await renderPageHtml('https://www.imdb.com/title/' + tconst + '/', 6000);
  const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html || '');
  if (!m) return null;
  try { const nd = JSON.parse(m[1]); return (nd && nd.props && nd.props.pageProps) || null; } catch (e) { return null; }
}

function galleryAnswer(showTconst, nodes, complete, stop, extra) {
  const gallery = G.buildGallery(Object.assign({
    pages: [pageOfNodes(nodes, null)],
    showTconst: showTconst,
    complete: complete
  }, extra || {}));
  return Object.assign({ ok: true, tconst: showTconst, complete: complete, stop: stop || null, more: !complete }, gallery);
}

/* The picker is opened from a sheet the viewer has been looking at for seconds,
   so the page it needs is fetched when the sheet opens. One title, never a shelf
   and never a hover. Nothing awaits it and a failure is invisible. */
/* A name that produced no tconst is two different things, and only one of them
   is a statement about the title. When every lookup attempt threw, the answer
   is "could not reach IMDb", not "no match". */
function lookupFailReason() {
  try {
    const why = imdb.lookupReason();
    if (why === 'unreachable') return 'unreachable';
    if (why === 'no-name') return 'no-name';
    return 'no-match';
  } catch (e) { return 'no-match'; }
}

ipcMain.handle('trailer:gallery-prefetch', async (_e, req) => {
  const r = req || {};
  let show = String(r.tconst || '');
  if (!/^tt\d+$/.test(show)) {
    if (!r.name) return { ok: false };
    try { show = await imdb.findTconst(r.name, r.year || 0, 4000, 2); } catch (e) { show = ''; }
  }
  if (!/^tt\d+$/.test(show)) return { ok: false, reason: lookupFailReason() };
  try {
    if (G.loadCache({ dir: galleryDir, tconst: show }).usable) return { ok: true, cached: true, tconst: show };
    await imdb.galleryPropsFor(show, { deadlineMs: 15000 });
  } catch (e) { return { ok: false, reason: 'error', tconst: show }; }
  return { ok: true, tconst: show };
});

ipcMain.handle('trailer:gallery', async (_e, req) => {
  const r = req || {};
  let show = String(r.showTconst || r.tconst || '');
  if (!/^tt\d+$/.test(show)) {
    try { show = await imdb.findTconst(r.name || '', r.year || 0, 4000, 2); } catch (e) { show = ''; }
  }
  if (!/^tt\d+$/.test(show)) return { ok: false, reason: lookupFailReason() };
  const extra = { seasonCount: r.seasonCount, seasonTconsts: r.seasonTconsts };

  if (r.continue !== true) {
    /* Phase one: what the cache already has, or the title page's own strip. */
    const hit = G.loadCache({ dir: galleryDir, tconst: show });
    if (hit.usable) {
      return Object.assign(galleryAnswer(show, nodesFromCache(hit.entry), hit.entry.complete === true, hit.entry.stop, extra), { cached: true });
    }
    /* Paint from what is already in memory before waiting on a page: the
       gallery payload when a prefetch has it, otherwise the twelve videos the
       title page the trailer chain read carries. A panel that shows rows in
       its first second reads as a picker that is working; the grouped list
       replaces this as soon as the gallery arrives. */
    const early = imdb.cachedGalleryProps(show) || imdb.cachedTitleProps(show);
    if (early) {
      const earlyNodes = G.videoNodes(early);
      if (earlyNodes.length) {
        if (extra.seasonCount == null) extra.seasonCount = G.seasonCount(early);
        const info0 = G.pageInfo(early);
        return Object.assign(galleryAnswer(show, earlyNodes, false, 'partial', extra),
          { cached: true, preview: imdb.cachedGalleryProps(show) ? false : true, fromPage: true, earlyCursor: info0.endCursor || null });
      }
    }
    const page = await readGalleryPage(show);
    let pp = page.pp;
    const nodes = page.nodes;
    const info = page.info;
    const unverified = page.unverified;
    /* The same page states how many seasons the show has, which is what lets a
       season row say "none" instead of "still looking". No second read. */
    if (extra.seasonCount == null && pp) extra.seasonCount = G.seasonCount(pp);
    if (extra.seasonCount == null) {
      /* The gallery page does not list the show's seasons; the title page the
         trailer chain read does, and it is already in memory when a trailer has
         played. Without it the season rows say they are still looking. */
      const tp = imdb.cachedTitleProps(show);
      if (tp) extra.seasonCount = G.seasonCount(tp);
    }
    /* A page that lists as many videos as it says exist is the whole gallery:
       asking for a walk on top of that is twelve seconds spent to learn nothing,
       and a walk that then fails must never be able to call a finished list
       partial. The page's own total travels with the answer for the same reason,
       and a page that never came back says so instead of looking finished. */
    const stated = info.total == null ? null : Number(info.total);
    const reached = stated != null && nodes.length >= stated && !unverified;
    saveGallery(show, nodes, info.endCursor, info.total, reached, reached ? 'complete' : (unverified ? 'thin-page' : 'partial'));
    const first = galleryAnswer(show, nodes, reached, pp ? (reached ? 'complete' : (unverified ? 'thin-page' : 'partial')) : 'no-page',
      Object.assign({}, extra, { imdbTotal: info.total }));
    first.fromPage = !!pp;
    first.verified = !unverified;
    return first;
  }

  /* Phase two: walk the rest from where the cache stopped, then answer again. */
  const hit = G.loadCache({ dir: galleryDir, tconst: show });
  const start = hit.usable ? { nodes: nodesFromCache(hit.entry), cursor: hit.cursor } : { nodes: [], cursor: null };
  /* A walk can add pages to a gallery; it can never take one back. A gallery
     that was already complete stays complete even when this walk runs out of
     budget or fails outright, and a walk that did not state a total keeps the
     one the cached entry carried. */
  const wasComplete = hit.usable === true && hit.entry.complete === true;
  let w = null;
  try { w = await walkGallery(show, start); } catch (e) { w = null; }
  if (!w) {
    return Object.assign(galleryAnswer(show, start.nodes, wasComplete, wasComplete ? 'complete' : 'error', extra),
      { cached: hit.usable === true, walkFailed: true });
  }
  /* A walk is complete only when it also reached the total the source stated:
     a cached "complete" and a cursorless page cannot outvote the count. */
  const reachedTotal = w.total == null || w.nodes.length >= w.total;
  const complete = (wasComplete || w.complete) && reachedTotal;
  const total = w.total != null ? w.total : (hit.usable ? hit.entry.total : null);
  if (!wasComplete) saveGallery(show, w.nodes, w.cursor, w.total, complete, complete ? 'complete' : w.stop);
  if (!complete) scheduleGalleryRetry(show);
  return Object.assign(galleryAnswer(show, w.nodes, complete, complete ? 'complete' : w.stop,
    Object.assign({}, extra, { imdbTotal: total })), {
    cached: hit.usable === true, walkedPages: w.nodes.length
  });
});

/* One named video, for a row the viewer picked. The page payload carries only
   the newest handful, so an older one answers not-in-page with the video's own
   IMDb address: the picker offers that rather than playing a different video. */
ipcMain.handle('trailer:video', async (_e, req) => {
  const r = req || {};
  const id = String(r.videoId || '');
  if (!/^vi\d+$/.test(id)) return { ok: false, reason: 'bad-id' };
  let v = null;
  try { v = await imdb.resolveVideo({ tconst: r.tconst || '', name: r.name || '', year: r.year || 0 }, id); } catch (e) { v = null; }
  if (v && v.ok && v.url) return v;
  return { ok: false, reason: (v && v.reason) || 'not-in-page', url: 'https://www.imdb.com/video/' + id + '/' };
});

/* How many seasons a show states it has. A season row may only say "no
   trailers" once the walk is complete, and that needs the count, which lives on
   the title's own page. The picker asks for it after its first paint. */
ipcMain.handle('trailer:seasons', async (_e, req) => {
  const r = req || {};
  let tconst = String(r.tconst || '');
  if (!/^tt\d+$/.test(tconst)) {
    try { tconst = await imdb.findTconst(r.name || '', r.year || 0, 4000, 2); } catch (e) { tconst = ''; }
  }
  if (!/^tt\d+$/.test(tconst)) return { ok: false, reason: 'no-match' };
  try {
    const html = await renderPageHtml('https://www.imdb.com/title/' + tconst + '/', 6000);
    const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html || '');
    if (!m) return { ok: false, reason: 'no-page', tconst: tconst };
    const nd = JSON.parse(m[1]);
    const n = G.seasonCount(nd.props && nd.props.pageProps);
    return { ok: n != null, tconst: tconst, seasonCount: n };
  } catch (e) { return { ok: false, reason: 'error', tconst: tconst }; }
});

/* The real trailer's own address, for the browser offer under the film's clip.
   One gallery page, not a walk: the offer needs the newest trailer, not the
   whole list. */
ipcMain.handle('trailer:youtube', async (_e, item) => {
  const it = item || {};
  let tconst = String(it.tconst || it.imdbId || '').trim();
  if (!/^tt\d+$/.test(tconst)) {
    try { tconst = await imdb.findTconst(it.name || '', it.year || it.released || 0, 4000, 2); } catch (e) { tconst = ''; }
  }
  if (!/^tt\d+$/.test(tconst)) return { ok: false, reason: 'no-match' };
  /* Page one comes from the videogallery page's own payload. The pagination
     endpoint rejects a null cursor, which is why asking it for page one
     answered no-gallery for every title and the offer did nothing. */
  let pp = null;
  try { pp = imdb.cachedGalleryProps(tconst) || await imdb.galleryPropsFor(tconst, { deadlineMs: 9000 }); } catch (e) { pp = null; }
  const nodes = pp ? G.videoNodes(pp) : [];
  if (!nodes.length) return { ok: false, reason: 'no-gallery', tconst: tconst };
  const trailers = nodes.filter((n) => G.kindOf(n) === 'trailer');
  const pick = trailers[0] || nodes.filter((n) => G.kindOf(n) === 'teaser')[0] || null;
  if (!pick || !pick.id) return { ok: false, reason: 'no-trailer', tconst: tconst };
  /* The video's own IMDb page. The id here is IMDb's (vi...), which is not a
     YouTube id: a youtube.com/watch?v=vi... link opens a page that does not
     exist, which is worse than no button at all. */
  return { ok: true, tconst: tconst, videoId: pick.id, url: 'https://www.imdb.com/video/' + pick.id + '/' };
});

ipcMain.handle('trailer:test', async () => {
  const key = tmdbKey();
  if (!key) return { ok: false, error: 'No key set.' };
  try { await tmdb.verify(key); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message || 'The key was refused.' }; }
});
/* ---------------- IMDb ratings ----------------
   One source for the featured block and the shelves: the GraphQL endpoint the
   trailer gallery already talks to, which answers a whole shelf in one request.
   The hero asks by title, the shelves ask by the batch. A title that cannot be
   placed answers ok:false and draws nothing: blank rather than wrong. */
const NO_RATING = { ok: false, reason: 'no-rating', source: 'imdb' };
ipcMain.handle('ratings:status', () => ({ state: 'live', source: 'imdb', ready: true, cache: imdbRating.CACHE_FILE }));
ipcMain.handle('ratings:lookup', (_e, item) => imdbRating.ratingForItem(item));
ipcMain.handle('ratings:lookup-many', (_e, items) => shelf.forShelf(items));
ipcMain.handle('ratings:featured', (_e, item) => imdbRating.ratingForItem(item));

/* ---------------- connection diagnostics ----------------
   The four calls the sync makes, run one at a time and reported in a form a
   person can read back to their provider. Passwords never reach the output. */
ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text == null ? '' : text)); return true; });

let lastDiag = null;
/* The same join the renderer does, so the diagnostics test the URL the grid
   actually requests. */
function artUrl(base, raw) {
  let v = String(raw == null ? '' : raw).trim().replace(/^["']+|["']+$/g, '').replace(/\\/g, '/');
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (/^\/\//.test(v)) return String(base).split('://')[0] + ':' + v;
  if (/^\//.test(v)) return String(base).replace(/\/+$/, '') + v;
  return String(base).replace(/\/+$/, '') + '/' + v.replace(/^(\.\/)+/, '');
}

async function diagReport() {
  const creds = store.getCreds();
  if (!creds) return { ok: false, error: 'Not signed in', calls: [], notes: [] };
  const typed = String(creds.server || '');
  const notes = [];
  let used = typed;
  try { used = normalizeServer(typed); }
  catch (e) { return { ok: false, error: e.message, calls: [], notes: [{ label: 'Server address', value: typed }] }; }

  notes.push({ label: 'Address as typed', value: typed });
  notes.push({ label: 'Address used', value: used });
  notes.push({ label: 'Username', value: creds.username || '(none)' });
  notes.push({ label: 'Password', value: '*** (never printed)' });

  const calls = [];
  if (looksLikePlaylist(typed)) {
    notes.push({ label: 'Mode', value: 'M3U playlist - the panel API is not used' });
    if (/^#EXTM3U/i.test(typed)) {
      const p = m3u.parse(typed);
      calls.push({ label: 'pasted playlist text', url: '(pasted, not a URL)', status: 200, bytes: typed.length, gzip: false, type: 'text/plain', items: p.channels.length, keys: ['#EXTM3U'], head: typed.slice(0, 300), error: p.channels.length ? null : 'No channels in it', ms: 0 });
    } else {
      const r = await probeCall('playlist', used);
      try {
        const full = await request(used, { timeout: 45000 });
        const text = full.body.toString('utf8');
        r.items = m3u.parse(text).channels.length;
        r.head = text.slice(0, 300);
        if (!/^#EXTM3U/i.test(text.trim())) r.error = 'That address answered, but not with an M3U playlist';
      } catch (e) { if (!r.error) r.error = e.message; }
      calls.push(r);
    }
    const c = calls[0];
    const verdict = c.error ? 'The playlist could not be read: ' + c.error + '.' : 'The playlist answered with ' + c.items + ' entries.';
    return { ok: true, verdict, calls, notes, at: Date.now() };
  }

  /* Try the address as typed, then the other scheme. Panels move between http
     and https, and the one that answers is the one the app should keep. */
  const q = (base, extra) => `${base}/player_api.php?username=${encodeURIComponent(creds.username || '')}&password=${encodeURIComponent(creds.password || '')}${extra ? '&' + extra : ''}`;
  const alt = altScheme(used);
  const bases = alt ? [used, alt] : [used];
  let winner = null;
  for (const base of bases) {
    const r = await probeCall(base === used ? 'player_api.php (no action)' : 'player_api.php on ' + base.split('//')[0] + '// (fallback)', q(base, ''), { keepData: true });
    calls.push(r);
    const ui = r.data && r.data.user_info;
    const usable = !r.error && r.status === 200 && ui && String(ui.auth) !== '0';
    if (usable) { winner = base; break; }
    /* Only a dead connection, a page where data should be, or a server fault
       is worth trying the other scheme for. A 404 or a rejected login answers
       the same way over https. */
    const worthRetry = r.status === null || (r.status >= 500) || /HTML|Not JSON|TLS|refused|resolve|reset|time/i.test(String(r.error || ''));
    if (!worthRetry) break;
  }
  if (winner && winner !== used) {
    notes.push({ label: 'Working address', value: winner });
    notes.push({ label: 'Note', value: used + ' did not answer; ' + winner + ' did. The app will use and remember that one.' });
  } else if (winner) {
    notes.push({ label: 'Working address', value: winner });
  }

  if (winner) {
    calls.push(await probeCall('get_live_categories', q(winner, 'action=get_live_categories')));
    calls.push(await probeCall('get_live_streams', q(winner, 'action=get_live_streams')));
    const vodProbe = await probeCall('get_vod_streams', q(winner, 'action=get_vod_streams'), { keepData: true });
    calls.push(vodProbe);
    const seriesProbe = await probeCall('get_series', q(winner, 'action=get_series'), { keepData: true });
    calls.push(seriesProbe);

    /* Artwork, checked the way the grid checks it. Three questions answered in
       one look: does the provider put artwork on the rows at all, which field
       carries it, and does that URL answer with an image or with a page. */
    const rows = Array.isArray(vodProbe.data) ? vodProbe.data : [];
    const FIELDS = ['stream_icon', 'movie_image', 'cover', 'cover_big', 'backdrop_path'];
    const fieldCount = {};
    let withArt = 0;
    for (const m of rows.slice(0, 200)) {
      if (!m) continue;
      let hit = null;
      for (const f of FIELDS) { if (m[f] && String(m[f]).trim()) { hit = f; break; } }
      if (hit) { withArt++; fieldCount[hit] = (fieldCount[hit] || 0) + 1; }
    }
    if (rows.length) {
      notes.push({ label: 'Artwork on films', value: withArt + ' of ' + Math.min(200, rows.length) + ' rows carry a path' + (Object.keys(fieldCount).length ? ' (' + Object.entries(fieldCount).map(([k, v]) => k + ' ' + v).join(', ') + ')' : '') });
    }
    const firstWithArt = rows.find((m) => m && FIELDS.some((f) => m[f] && String(m[f]).trim()));
    if (firstWithArt) {
      const field = FIELDS.find((f) => firstWithArt[f] && String(firstWithArt[f]).trim());
      const raw = String(firstWithArt[field]).trim();
      notes.push({ label: 'Artwork field', value: field + ' = ' + raw.slice(0, 120) });
      const art = await probeCall('artwork (' + (firstWithArt.name || 'first film') + ')', artUrl(winner, raw));
      if (art.status === 200 && /^image\//i.test(String(art.type || ''))) {
        /* an image is the answer we wanted, not a failure to be JSON */
        art.error = null;
        art.head = '';
        art.items = null;
      } else if (art.status === 200) {
        art.error = 'answered with ' + (art.type || 'no content type') + ', not an image';
      }
      calls.push(art);
    } else if (rows.length) {
      calls.push({ label: 'artwork', url: '(none)', status: 0, bytes: 0, type: 'no artwork field on any row', items: null, error: 'every artwork field was empty', ms: 0 });
    }
  }
  calls.forEach((c) => { delete c.data; });

  const auth = calls[0];
  const okJson = (c) => c && !c.error && c.status === 200;
  let verdict;
  if (!winner) {
    const c = auth;
    if (c.status === null) verdict = 'The server could not be reached at all (' + (c.error || 'no answer') + '). Check the address and the port.';
    else if (/html/i.test(c.type || '') || /^\s*</.test(c.head || '')) verdict = 'The provider returned a web page, not data (HTTP ' + c.status + '). That address is answering with an error page rather than the API: usually a CDN or firewall block, a wrong path, or the provider website instead of the panel. Nothing was downloaded.';
    else if (c.status === 404) verdict = 'The server answered 404: that address has no player_api.php. Try the plain host and port.';
    else if (c.status === 401 || c.status === 403) verdict = 'The server refused the request (HTTP ' + c.status + ') before it looked at the account. That is usually a firewall, a CDN block or a country restriction on the provider side.';
    else if (c.error) verdict = 'The server answered, but not with readable data: ' + c.error + '.';
    else verdict = 'The server answered HTTP ' + c.status + ' with no usable account data.';
    const ui = (auth.data && auth.data.user_info) || null;
    if (ui && (String(ui.auth) === '0')) verdict = 'The server is reachable but rejected the username or password.';
  } else {
    const ui = auth.data ? auth.data.user_info : null;
    const live = calls.find((c) => c.label === 'get_live_streams');
    const vod = calls.find((c) => c.label === 'get_vod_streams');
    const ser = calls.find((c) => c.label === 'get_series');
    const parts = [live, vod, ser].filter((c) => c && c.items);
    const total = parts.reduce((n, c) => n + c.items, 0);
    const broken = [live, vod, ser].filter((c) => c && !okJson(c));
    if (ui && ui.status && String(ui.status).toLowerCase() !== 'active') verdict = 'The login was accepted but the account status is "' + ui.status + '".';
    else if (total > 0) verdict = 'The provider is answering: ' + parts.map((c) => c.label + ' ' + c.items).join(', ') + '.';
    else if (broken.length) verdict = 'The login works, but the library calls did not return usable data: ' + broken.map((c) => c.label + ' (' + (c.error || ('HTTP ' + c.status)) + ')').join(', ') + '.';
    else verdict = 'The login works and every library call returned a successful, readable answer with zero items. Nothing is wrong on this PC: the account has no content, or the provider serves it under a different panel.';
  }
  return { ok: true, verdict, calls, notes, at: Date.now() };
}
ipcMain.handle('diag:run', async () => { lastDiag = await diagReport(); return lastDiag; });
ipcMain.handle('diag:last', async () => lastDiag);

ipcMain.handle('app:info', async () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
ipcMain.handle('open:external', async (_e, url) => { if (/^https?:/.test(url)) shell.openExternal(url); });
ipcMain.handle('app:quit', async () => app.quit());

/* Self-test: NOVA_SELFTEST=trailer mounts one known video id in the embedded
   player and reports whether it reached a playing state. Written to stdout and
   to a file so a Windows CI run can prove trailer playback on real hardware. */
function boxText(b) {
  return b ? (b.w + 'x' + b.h + ' display=' + b.display + ' vis=' + b.vis + (b.why ? ' hidden=' + b.why : '')) : 'none';
}
/* The renderer scripts load after the document, so a pass that fires on
   did-finish-load can run before Trailer exists and report "Trailer is not
   defined" - a fault in the harness, not in the app. Wait for the module. */
async function waitForTrailer(ms) {
  const until = Date.now() + (ms || 12000);
  while (Date.now() < until) {
    let up = false;
    try { up = await win.webContents.executeJavaScript('typeof window.Trailer === "object" && typeof Trailer.selfTest === "function"', true); } catch (e) { up = false; }
    if (up) return true;
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}
async function selftestPass(label, id, id2) {
  const t0 = Date.now();
  try {
    if (!(await waitForTrailer(12000))) {
      return 'NOVA SELFTEST origin=' + label + ' error=renderer-not-ready url=' + win.webContents.getURL() + ' ms=' + (Date.now() - t0);
    }
    const r = await win.webContents.executeJavaScript(`(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;z-index:99999;background:#000';
      document.body.appendChild(host);
      const out = await Trailer.selfTest(host, ${JSON.stringify(id)}, ${JSON.stringify(id2)});
      try { host.remove(); } catch (e) {}
      return out;
    })()`, true);
    const one = (x) => 'playing=' + (x.playing ? 'yes' : 'no') + ' state=' + x.state + ' time=' + x.time
      + ' frac=' + x.fraction + ' dur=' + x.duration + ' err=' + x.error + ' stage=' + x.stage
      + ' states=' + JSON.stringify(x.states || []) + ' msgs=' + x.msgs
      + ' pageOrigin=' + x.pageOrigin + ' playerOrigin=' + x.playerOrigin
      + ' allow=' + JSON.stringify(x.allow || '') + ' embed=' + x.embed
      + ' boxAtPlay=' + boxText(x.boxAtPlay) + ' samples=' + JSON.stringify((x.samples || []).slice(0, 8));
    return 'NOVA SELFTEST origin=' + label + ' videoA=' + id + ' ' + one(r)
      + (r.second ? ' || videoB=' + id2 + ' ' + one(r.second) : '')
      + ' ' + netSummary() + ' ms=' + (Date.now() - t0);
  } catch (e) {
    return 'NOVA SELFTEST origin=' + label + ' error=' + (e && e.message) + ' ms=' + (Date.now() - t0);
  }
}
/* Two passes, one on the packaged file:// page and one on a loopback http
   origin, because an origin mismatch between the page and the embed is the one
   cause that looks exactly like "commands go in, nothing comes back". */
async function runSelfTest() {
  const id = process.env.NOVA_SELFTEST_VIDEO || 'aqz-KE-bpKQ';
  const id2 = process.env.NOVA_SELFTEST_VIDEO2 || 'M7lc1UVf-VE';
  const lines = [];
  lines.push(await selftestPass(process.env.NOVA_SELFTEST_ORIGIN || 'file', id, id2));
  if (process.env.NOVA_SELFTEST_SINGLE !== '1') {
    try {
      const loaded = new Promise((res) => { win.webContents.once('did-finish-load', res); setTimeout(res, 15000); });
      startLoopback((lb) => { win.loadURL('http://127.0.0.1:' + lb.port + '/' + lb.token + '/renderer/index.html'); });
      await loaded;
      await waitForTrailer(12000);
      lines.push(await selftestPass('loopback', id, id2));
    } catch (e) { lines.push('NOVA SELFTEST origin=loopback error=' + (e && e.message)); }
  }
  const ok = lines.some(l => /playing=yes/.test(l));
  for (const l of lines) console.log(l);
  try {
    const f = path.join(app.getPath('userData'), 'selftest-trailer.txt');
    fs.writeFileSync(f, lines.join('\n') + '\n');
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
