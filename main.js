'use strict';
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const { Xtream, request } = require('./lib/xtream');
const { Store } = require('./lib/store');
const { Epg } = require('./lib/epg');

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
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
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
  for (const id of channelIds || []) out[id] = epg.get(String(id), from, to);
  return out;
});
ipcMain.handle('epg:status', async () => ({ fresh: epg.isFresh(), ts: epg.data.ts, channels: Object.keys(epg.data.channels).length }));
ipcMain.handle('epg:refresh', async () => epg.refresh(ensureSession().xtream.epgUrl()));

ipcMain.handle('lib:get', async () => store.getLibrary());
ipcMain.handle('lib:set', async (_e, lib) => { store.setLibrary(lib); return true; });
ipcMain.handle('settings:get', async () => store.getSettings());
ipcMain.handle('settings:set', async (_e, s) => { store.setSettings(s); return store.getSettings(); });
ipcMain.handle('app:info', async () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
ipcMain.handle('open:external', async (_e, url) => { if (/^https?:/.test(url)) shell.openExternal(url); });
ipcMain.handle('app:quit', async () => app.quit());
