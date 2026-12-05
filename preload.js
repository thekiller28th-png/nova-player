'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nova', {
  win: (a) => ipcRenderer.invoke('win:action', a),
  connect: (p) => ipcRenderer.invoke('auth:connect', p),
  autoConnect: () => ipcRenderer.invoke('auth:auto'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  user: () => ipcRenderer.invoke('auth:user'),
  call: (action, params) => ipcRenderer.invoke('xtream:call', { action, params }),
  streamUrl: (kind, id, ext) => ipcRenderer.invoke('stream:url', { kind, id, ext }),
  subs: (url) => ipcRenderer.invoke('subs:fetch', { url }),
  epgNowNext: (id) => ipcRenderer.invoke('epg:now-next', { channelId: id }),
  epgWindow: (ids, from, to) => ipcRenderer.invoke('epg:window', { channelIds: ids, from, to }),
  epgStatus: () => ipcRenderer.invoke('epg:status'),
  epgRefresh: () => ipcRenderer.invoke('epg:refresh'),
  getLibrary: () => ipcRenderer.invoke('lib:get'),
  setLibrary: (l) => ipcRenderer.invoke('lib:set', l),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  trailerFind: (item) => ipcRenderer.invoke('trailer:find', item),
  trailerTest: () => ipcRenderer.invoke('trailer:test'),
  info: () => ipcRenderer.invoke('app:info'),
  open: (u) => ipcRenderer.invoke('open:external', u),
  quit: () => ipcRenderer.invoke('app:quit'),
  onEpgReady: (cb) => ipcRenderer.on('epg:ready', (_e, r) => cb(r))
});
