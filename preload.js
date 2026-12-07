'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nova', {
  win: (a) => ipcRenderer.invoke('win:action', a),
  winRestoreAt: (relX) => ipcRenderer.send('win:restoreAt', relX),
  connect: (p) => ipcRenderer.invoke('auth:connect', p),
  autoConnect: () => ipcRenderer.invoke('auth:auto'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  user: () => ipcRenderer.invoke('auth:user'),
  call: (action, params) => ipcRenderer.invoke('xtream:call', { action, params }),
  seriesInfo: (id) => ipcRenderer.invoke('info:series', { id }),
  vodInfo: (id) => ipcRenderer.invoke('info:vod', { id }),
  streamUrl: (kind, id, ext) => ipcRenderer.invoke('stream:url', { kind, id, ext }),
  subs: (url) => ipcRenderer.invoke('subs:fetch', { url }),
  epgNowNext: (id) => ipcRenderer.invoke('epg:now-next', { channelId: id }),
  epgShort: (ids) => ipcRenderer.invoke('epg:short', { ids }),
  epgWindow: (ids, from, to) => ipcRenderer.invoke('epg:window', { channelIds: ids, from, to }),
  epgStatus: () => ipcRenderer.invoke('epg:status'),
  epgRefresh: () => ipcRenderer.invoke('epg:refresh'),
  getLibrary: () => ipcRenderer.invoke('lib:get'),
  setLibrary: (l) => ipcRenderer.invoke('lib:set', l),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  ratings: {
    status: () => ipcRenderer.invoke('ratings:status'),
    lookup: (item) => ipcRenderer.invoke('ratings:lookup', item),
    lookupMany: (items) => ipcRenderer.invoke('ratings:lookup-many', items),
    featured: (item) => ipcRenderer.invoke('ratings:featured', item)
  },
  trailerFind: (item) => ipcRenderer.invoke('trailer:find', item),
  trailerResolve: (item) => ipcRenderer.invoke('trailer:resolve', item),
  trailerResolveRefresh: (item) => ipcRenderer.invoke('trailer:resolve-refresh', item),
  trailerGallery: (req) => ipcRenderer.invoke('trailer:gallery', req),
  trailerGalleryPrefetch: (req) => ipcRenderer.invoke('trailer:gallery-prefetch', req),
  trailerSeasons: (req) => ipcRenderer.invoke('trailer:seasons', req),
  trailerVideo: (req) => ipcRenderer.invoke('trailer:video', req),
  trailerYoutube: (item) => ipcRenderer.invoke('trailer:youtube', item),
  popularGet: () => ipcRenderer.invoke('popular:get'),
  heroCharts: () => ipcRenderer.invoke('hero:charts'),
  heroReport: (line) => ipcRenderer.invoke('hero:report', line),
  tmdbBackdrop: (item) => ipcRenderer.invoke('tmdb:backdrop', item),
  tmdbLogo: (item) => ipcRenderer.invoke('tmdb:logo', item),
  related: (item) => ipcRenderer.invoke('tmdb:related', item),
  popularRefresh: () => ipcRenderer.invoke('popular:refresh'),
  trailerTest: () => ipcRenderer.invoke('trailer:test'),
  credits: (item) => ipcRenderer.invoke('tmdb:credits', item),
  actor: (name) => ipcRenderer.invoke('tmdb:actor', name),
  info: () => ipcRenderer.invoke('app:info'),
  open: (u) => ipcRenderer.invoke('open:external', u),
  streamProbe: (url) => ipcRenderer.invoke('stream:probe', url),
  remux: (req) => ipcRenderer.invoke('stream:remux', req),
  remuxStop: () => ipcRenderer.invoke('stream:remux-stop'),
  remuxInfo: () => ipcRenderer.invoke('remux:info'),
  quit: () => ipcRenderer.invoke('app:quit'),
  catalogOpen: (arg) => ipcRenderer.invoke('catalog:open', arg),
  catalogAll: (section) => ipcRenderer.invoke('catalog:all', { section }),
  catalogCats: () => ipcRenderer.invoke('catalog:cats'),
  catalogStatus: () => ipcRenderer.invoke('catalog:status'),
  diagRun: () => ipcRenderer.invoke('diag:run'),
  diagLast: () => ipcRenderer.invoke('diag:last'),
  clipboardWrite: (text) => ipcRenderer.invoke('clipboard:write', text),
  catalogSync: () => ipcRenderer.invoke('catalog:sync'),
  indexGet: () => ipcRenderer.invoke('catalog:index-get'),
  indexPut: (data) => ipcRenderer.invoke('catalog:index-put', data),
  /* Marks are timed in the renderer as well as sent to main: the main-process
     log arrival time is not the paint time, and a busy main thread makes the
     same boot look seconds slower than it is. */
  bootMark: (name) => {
    try { (window.__NOVA_MARKS = window.__NOVA_MARKS || []).push({ n: name, p: performance.now(), t: Date.now() }); } catch (e) {}
    return ipcRenderer.invoke('boot:mark', { name });
  },
  onEpgReady: (cb) => ipcRenderer.on('epg:ready', (_e, r) => cb(r)),
  onCatalogProgress: (cb) => ipcRenderer.on('catalog:progress', (_e, r) => cb(r)),
  onWinState: (cb) => ipcRenderer.on('win:state', (_e, r) => cb(r)),
  onPopularUpdated: (cb) => ipcRenderer.on('popular:updated', (_e, r) => cb(r)),
  onAuthReady: (cb) => ipcRenderer.on('auth:ready', (_e, r) => cb(r))
});

/* Renderer-timed boot marks, readable by the packaged probe. Read-only and
   empty in normal use. */
try {
  contextBridge.exposeInMainWorld('__novaMarks', () => JSON.parse(JSON.stringify(window.__NOVA_MARKS || [])));
} catch (e) {}
