'use strict';
/* Nova - shell: boot, navigation, global event wiring. */
(function () {
  const { $, $$, esc, ICONS, App } = UI;
  const API = window.API;

  /* ---------------- catalogue hydration ---------------- */
  /* The window draws from whatever is already on disk; these fill the arrays
     the screens use and tell whoever is waiting that a section is ready. */
  App.ready = { vod: false, live: false, series: false, cats: false };
  App.waiters = { vod: [], live: [], series: [], cats: [] };
  App.home = null;
  App.popular = null;
  /* The Top 10 row answers from the main process cache and never waits on the
     network; a background refresh lands as popular:updated and redraws home. */
  /* One projection for the popularity row, used by both the request path and
     the background refresh that lands later. The row is matched in the main
     process against the provider's own records, so its items arrive without
     resolved artwork; each one borrows the canonical catalogue row for the
     same title, so the Top 10 card, the grid card and the detail sheet all
     draw one poster for one item. */
  function decoratePopularRow(row) {
    if (!row || !Array.isArray(row.items)) return row;
    row.items = row.items.map((it) => {
      const kind = it.kind || (it.series_id != null ? 'series' : it.stream_id != null ? 'movie' : 'live');
      const canon = App.lookup ? App.lookup(kind, it.id) : null;
      if (!canon) return API.decorate(kind, it);
      return API.decorate(kind, Object.assign({}, it, {
        art: it.art || canon.art || '',
        backdrop: it.backdrop || canon.backdrop || '',
        name: it.name || canon.name
      }));
    });
    return row;
  }
  App.decoratePopularRow = decoratePopularRow;

  App.popularRow = async function () {
    const cachedRow = App.popular && (Date.now() - App.popular.at) < 60000 ? App.popular.row : null;
    /* A row cached before the catalogue index existed has no artwork to draw;
       treat that as a miss instead of keeping blank cards for a minute. */
    if (cachedRow && !(cachedRow.items || []).some((x) => x && x.art)) { App.popular = null; }
    else if (cachedRow) return cachedRow;
    try {
      const row = decoratePopularRow(await API.popularGet());
      App.popular = { at: Date.now(), row: row };
      return row;
    } catch (e) { return null; }
  };
  App.epgAvailable = false;
  App.sync = { running: false, phase: 'idle', section: null, count: 0, total: 0, bytes: 0, error: null, done: {}, counts: null };

  App.ensure = function (section) {
    if (App.ready[section]) return Promise.resolve(App.data[section]);
    return new Promise(resolve => {
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(App.data[section] || []); } };
      (App.waiters[section] = App.waiters[section] || []).push(fin);
      // a section that failed to arrive must not leave a screen spinning
      setTimeout(fin, 20000);
    });
  };
  App.setSection = function (section, items) {
    App.data[section] = items || [];
    App.ready[section] = true;
    const w = App.waiters[section] || [];
    App.waiters[section] = [];
    for (const fn of w) fn(App.data[section]);
    if (App.view === 'home' && window.Views) App.refreshHome();
    /* Warm the search index the moment the catalogue is complete, so the first
       keystroke does not pay for the 5 MB disk read. At boot the catalogue is
       still empty, which is why the earlier warm-up did nothing. */
    if (App.ready.vod && App.ready.series && App.ready.live && window.Search) Search.ensure(App.data).catch(() => {});
  };
  /* resolve a stored favourite/recent entry against the live catalogue */
  App.lookup = function (kind, id) {
    const pool = kind === 'movie' ? App.data.vod : kind === 'series' ? App.data.series : App.data.live;
    const hit = (pool || []).find(x => String(x.id) === String(id));
    if (hit) return hit;
    const cached = (App.home && App.home.resolve) || [];
    return cached.find(x => x.kind === kind && String(x.id) === String(id)) || null;
  };

  const SECT_LABEL = { vod: 'movies', live: 'live channels', series: 'series', cats: 'categories' };
  const SECT_ORDER = ['live', 'series', 'vod'];
  const SECT_NAME = { live: 'Live channels', series: 'Series', vod: 'Movies' };
  const REFRESH_MS = { off: 0, '12h': 12 * 3600e3, '1d': 24 * 3600e3, '3d': 72 * 3600e3 };
  const fmt = (n) => (Number(n) || 0).toLocaleString();

  /* Progress comes from the main process as real item counts and real bytes.
     Two surfaces read it: the full-screen state for a first sync or a manual
     refresh, and a thin strip for the silent background refresh. */
  function renderSync() {
    const s = App.sync;
    const busy = !!s.running;

    const strip = document.getElementById('syncbar');
    if (strip) {
      if (!busy || App.syncForeground) strip.classList.add('hidden');
      else {
        strip.classList.remove('hidden');
        const fill = strip.querySelector('i');
        const txt = strip.querySelector('.sb-text');
        const pct = s.phase === 'auth' ? 4 : Math.min(99, Math.round(((SECT_ORDER.filter(k => s.done[k]).length + (SECT_ORDER.includes(s.section) && s.total ? Math.min(1, s.bytes / s.total) : 0)) / 3) * 100));
        if (fill) fill.style.width = Math.max(3, pct) + '%';
        if (txt) txt.textContent = s.section && SECT_LABEL[s.section]
          ? 'Refreshing ' + SECT_LABEL[s.section] + ' \u00b7 ' + fmt(s.count) + ' so far'
          : 'Refreshing your library';
      }
    }

    const scr = document.getElementById('syncscreen');
    if (!scr) return;
    if (!busy || !App.syncForeground) { scr.classList.add('hidden'); return; }
    scr.classList.remove('hidden');
    const line = document.getElementById('ss-line');
    const fill = document.getElementById('ss-fill');
    const count = document.getElementById('ss-count');
    const foot = document.getElementById('ss-foot');
    const doneN = SECT_ORDER.filter(k => s.done[k]).length;
    const cur = SECT_ORDER.includes(s.section) ? s.section : null;
    const frac = cur && s.total ? Math.min(1, s.bytes / s.total) : 0;
    const pct = s.phase === 'auth' ? 3 : Math.max(3, Math.min(100, Math.round(((doneN + frac) / 3) * 100)));
    if (fill) fill.style.width = pct + '%';
    if (line) {
      if (s.phase === 'auth') line.textContent = 'Checking your subscription';
      else if (s.phase === 'error') line.textContent = 'Could not finish loading';
      else if (cur) line.textContent = 'Reading ' + SECT_LABEL[cur] + ' from your provider';
      else line.textContent = 'Finishing up';
    }
    if (count) {
      count.textContent = cur ? (fmt(s.count) + ' ' + (cur === 'vod' ? 'films' : cur === 'live' ? 'channels' : 'shows') + ' so far') : (s.phase === 'auth' ? '\u00a0' : 'Done');
    }
    for (const li of scr.querySelectorAll('li[data-sec]')) {
      const k = li.dataset.sec;
      const b = li.querySelector('b');
      li.classList.toggle('done', !!s.done[k]);
      li.classList.toggle('on', k === cur && !s.done[k]);
      if (!b) continue;
      if (s.done[k]) b.textContent = 'Done \u00b7 ' + fmt((s.counts && s.counts[k]) || 0);
      else if (k === cur) b.textContent = fmt(s.count) + ' so far';
      else b.textContent = 'Waiting';
    }
    if (foot) {
      foot.textContent = s.error
        ? 'Some of the library could not be read (' + s.error + '). Your saved copy stays in place.'
        : 'You can close the window; the next launch resumes where this left off.';
    }
  }

  function startSync(mode) {
    App.syncForeground = mode === 'foreground';
    if (App.syncForeground) { App.sync.running = true; App.sync.phase = 'auth'; renderSync(); API.bootMark('sync-screen'); }
    return API.catalogSync().then((r) => r).catch(() => null);
  }
  App.startSync = startSync;

  function autoRefreshCheck(syncedAt) {
    App.lastSyncAt = syncedAt || 0;
    const ms = REFRESH_MS[App.settings.autoRefresh || '1d'] || 0;
    if (!ms) return;
    if (!App.lastSyncAt || Date.now() - App.lastSyncAt > ms) { API.catalogSync(); return; }
    const every = Math.max(30 * 60e3, ms / 4);
    setInterval(() => {
      if (App.sync.running) return;
      if (Date.now() - (App.lastSyncAt || 0) > ms) API.catalogSync();
    }, every);
  }

  async function hydrate(section) {
    try {
      const r = await API.catalogAll(section);
      if (r && Array.isArray(r.items) && r.items.length) { const rows = r.items.map((it) => API.decorate(section, it)); App.setSection(section, rows); return rows.length; }
    } catch (e) {}
    return 0;
  }
  async function hydrateCats() {
    try {
      const c = await API.catalogCats();
      if (c) {
        App.data.liveCats = c.live || []; App.data.vodCats = c.vod || []; App.data.seriesCats = c.series || [];
        App.ready.cats = true;
      }
    } catch (e) {}
  }
  async function hydrateAll() {
    await hydrateCats();
    await hydrate('live');
    await hydrate('series');
    await hydrate('vod');
  }

  const NAV = [
    /* `short` is what the narrow bar prints instead of the full label: the two
       multi-word ones are the only ones that need it, and the full label is
       still the button's title and its accessible name. */
    { id: 'home', label: 'Home', icon: ICONS.logo },
    { id: 'live', label: 'Live TV', short: 'Live', icon: ICONS.tv },
    { id: 'movies', label: 'Movies', icon: ICONS.film },
    { id: 'series', label: 'Series', icon: ICONS.series },
    { id: 'favs', label: 'My list', short: 'List', icon: ICONS.heart },
    { id: 'settings', label: 'Settings', icon: ICONS.settings }
  ];

  /* The narrow bar has no room for the long placeholder: at 1000 the field is
     150px and "Search movies, series" needs 130 of it before the icon and the
     padding. The word is the same one the field does at every size, just short. */
  function fitSearch() {
    const i = $('#search-input');
    if (i) i.placeholder = window.innerWidth < 1120 ? 'Search' : 'Search movies, series';
  }
  window.addEventListener('resize', fitSearch);

  function buildNav() {
    /* The approved bar is text-only: the nav carries the quiet navitem control,
       so it gets the same optical correction as every other label. */
    fitSearch();
    $('#nav').innerHTML = NAV.map(n => `<button class="nav-item ctl navitem ${n.id === App.view ? 'on' : ''}" data-view="${n.id}" title="${n.label}" aria-label="${n.label}"><span class="ct"><span class="lbl">${n.short ? `<span class="lg">${n.label}</span><span class="sm">${n.short}</span>` : n.label}</span></span></button>`).join('');
  }

  /* The hover panel is a view of one card. When a click takes over the screen,
     or the page under it is replaced, the panel goes with the card it belonged
     to instead of floating over whatever came next. */
  function dismissHover() {
    if (window.HoverCard && HoverCard.hide) HoverCard.hide();
    if (window.Preview) Preview.stop();
  }
  App.dismissHover = dismissHover;

  async function setView(name) {
    if (App.record && App.view !== name) App.record({ type: 'view', key: name });
    dismissHover();
    if (name !== 'home' && window.Billboard) Billboard.stop();
    if (name === 'home' && window.Billboard && !Billboard.hero) Billboard.init(document.querySelector('#view-home .hero'), Billboard.items);
    App.view = name;
    const fromView = $('.view.active');
    /* the nav underline swaps at +400ms, after the new page has landed */
    const navBtn = $$('.nav-item').find(b => b.dataset.view === name);
    $$('.nav-item').forEach(b => b.classList.remove('on'));
    clearTimeout(App._navT);
    if (navBtn) App._navT = setTimeout(() => navBtn.classList.add('on'), 400);
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    const toView = document.getElementById('view-' + name);
    if (window.Motion && fromView && toView && fromView !== toView) Motion.pageChange(fromView, toView);
    const crumb = $('#crumbs');
    const item = NAV.find(n => n.id === name);
    if (crumb) crumb.textContent = item ? item.label : '';
    const v = document.getElementById('view-' + name);
    if (v && !v.dataset.ready) {
      v.dataset.ready = '1';
      try {
        if (name === 'home') await Views.home();
        else if (name === 'live') await Views.live();
        else if (name === 'movies') await Views.movies();
        else if (name === 'series') await Views.series();
        else if (name === 'favs') Views.favs();
        else if (name === 'settings') await Views.settings();
        else if (name === 'search') Views.search($('#search-input').value);
      } catch (e) {
        v.innerHTML = `<div class="empty"><h3>Something went wrong</h3><p>${esc(e.message || '')}</p></div>`;
      }
    }
    if (name === 'favs') Views.favs();
    if (name === 'settings') Views.settings();
  }

  async function loadPrefs() {
    try { App.library = await API.getLibrary() || App.library; } catch (e) {}
    try {
      const s = await API.getSettings();
      if (s) App.settings = Object.assign(App.settings, s);
      if (App.settings.subtitleSize) document.documentElement.style.setProperty('--sub-scale', App.settings.subtitleSize / 100);
    } catch (e) {}
  }
  function showShell() {
    $('#boot').classList.add('hidden');
    $('#shell').classList.remove('hidden');
    Views.Connect.hide();
    const dot = $('.acct-dot');
    if (dot) dot.classList.toggle('off', !App.user);
    const txt = $('#account-text');
    if (txt) txt.textContent = App.user ? (App.user.username + (App.user.status ? ' - ' + App.user.status : '')) : 'Offline';
    const av = $('#avatar');
    if (av) av.textContent = (App.user && App.user.username ? App.user.username[0] : 'N').toUpperCase();
    buildNav();
  }

  /* The launch that matters: no provider call before the first screen. */
  async function bootFromCache(cat) {
    /* The cached home projection comes off disk already projected by the
       catalogue store, so it carries `kind` and resolved `art`. Pass its own
       kind through instead of guessing from provider id fields the store
       dropped: guessing there relabelled every film as a live channel. */
    if (cat.home) {
      const d = (list, fallback) => (list || []).map((it) => API.decorate(it.kind || fallback, it));
      cat.home.trending = d(cat.home.trending, 'vod');
      cat.home.live = d(cat.home.live, 'live');
      cat.home.series = d(cat.home.series, 'series');
      cat.home.featured = d(cat.home.featured, 'vod');
    }
    App.home = cat.home || null;
    App.user = { username: cat.username || '', status: '' };
    App.server = cat.server_url || '';
    App.cachedAt = (cat.meta && cat.meta.syncedAt) || 0;
    App.meta = cat.meta || null;
    App.epgAvailable = !!(cat.meta && cat.meta.epg);
    await loadPrefs();
    showShell();
    await setView('home');
    API.bootMark('home-ready');
    hydrateAll();
    if (window.Search) Search.ensure(App.data).catch(() => {});
    autoRefreshCheck(App.cachedAt);   // silent, behind the window, only when due
  }

  async function boot(result) {
    App.user = result.user || null;
    App.server = result.server_url || '';
    try {
      const cat = await API.catalogOpen({});
      if (cat && cat.meta) App.meta = cat.meta;
    } catch (e) {}
    await loadPrefs();
    showShell();
    await setView('home');
    API.bootMark('home-ready');
  }

  /* The per-title call fills gaps; it never blanks a value the row already
     had. The payload carries an empty string (and a zero rating, and the word
     Untitled) for whatever the provider does not send, and assigning it over the
     row erased the row's own trailer id, its artwork and its rating on the way
     to the trailer modal. So the payload wins wherever it has something, and the
     row only supplies what it left empty. */
  function mergeTitleInfo(row, info) {
    const out = Object.assign({}, info || {});
    const blank = (v) => v === undefined || v === null || v === 0
      || String(v).trim() === '' || String(v) === 'Untitled';
    for (const k of Object.keys(row || {})) {
      if (blank(out[k]) && !blank(row[k])) out[k] = row[k];
    }
    return out;
  }

  /* ------- resolution of playable items ------- */
  async function resolvePlay(kind, id, extra) {
    extra = extra || {};
    if (kind === 'live') {
      const ch = (App.data.live || []).find(c => String(c.id) === String(id)) || App.library.favorites.find(f => f.kind === 'live' && String(f.id) === String(id));
      if (!ch) return;
      Player.play({ item: ch, kind: 'live', id: ch.id, name: ch.name, epgId: ch.epgId, art: ch.art });
      return;
    }
    if (kind === 'movie') {
      const m = (App.data.vod || []).find(x => String(x.id) === String(id)) || {};
      let ext = m.ext || 'mp4';
      const info = await API.vodInfo(id).catch(() => null);
      if (info && info.ext) ext = info.ext;
      const prog = App.getProgress('movie:' + id);
      Player.play({ item: Object.assign({}, m, { kind: 'movie' }), kind: 'movie', id, name: (info && info.name) || m.name, ext, art: m.art, released: (info && info.released) || m.released || '', genre: (info && info.genre) || m.genre || '', duration: (info && info.duration) || m.duration || '', subs: ((info && info.subs) || []).map(x => Object.assign({}, x, { url: /^https?:/i.test(x.url) ? x.url : (App.server || '') + x.url })), resume: prog && prog.dur && prog.pos < prog.dur - 30 ? prog.pos : 0 });
      return;
    }
    if (kind === 'episode') {
      const sid = extra.seriesId;
      let ext = extra.ext || 'mp4', name = extra.name || 'Episode', next = null;
      let epInfo = null;
      if (sid) {
        const info = await API.seriesInfo(sid).catch(() => null);
        epInfo = info;
        if (info) {
          const flat = [];
          for (const s of info.seasons) for (const e of s.episodes) flat.push({ s: s.number, e });
          const i = flat.findIndex(x => String(x.e.id) === String(id));
          if (i >= 0) {
            ext = flat[i].e.ext || ext;
            name = flat[i].e.name;
            const n = flat[i + 1];
            if (n) next = { kind: 'episode', id: n.e.id, name: n.e.name, ext: n.e.ext, seriesId: sid, series: info.name, subtitle: `S${n.s} E${n.e.num}`, art: n.e.art };
          }
        }
      }
      const prog = App.getProgress('episode:' + id);
      Player.play({ kind: 'episode', id, name, ext, seriesId: sid || '', subtitle: extra.subtitle || '', series: extra.seriesName || '', next, art: extra.art, released: (epInfo && epInfo.released) || '', genre: (epInfo && epInfo.genre) || '', resume: prog && prog.dur && prog.pos < prog.dur - 30 ? prog.pos : 0 });
      return;
    }
    if (kind === 'series') { Views.Detail.open('series', id); return; }
  }

  /* A Continue watching tile for an episode resumes it at the saved position,
     the way every streaming app does. lib/continue.js owns the decision; this
     only does what it says, and an episode it cannot resolve opens nothing
     rather than a sheet with nothing in it. */
  function resumeEpisode(id) {
    const rec = (App.library.recent || []).find(r => r.kind === 'episode' && String(r.id) === String(id));
    const t = window.Continue ? Continue.tileTarget('episode', rec) : { mode: 'none' };
    if (t.mode === 'resume') resolvePlay('episode', id, t.opts);
  }

  /* ------- history -------
     Back means "where I came from", so every screen and every detail sheet is
     recorded on the way in and popped on the way out. The player is closed
     first because it is the topmost surface, then the sheet, then the view. */
  App.history = [];
  App.record = function (entry) {
    const top = App.history[App.history.length - 1];
    if (top && top.type === entry.type && top.key === entry.key) return;
    App.history.push(entry);
    if (App.history.length > 40) App.history.shift();
  };
  App.back = function () {
    if (window.Player && Player.open) { Player.close(); return true; }
    if (window.Views && Views.Detail && Views.Detail.isOpen && Views.Detail.isOpen()) { Views.Detail.close(); return true; }
    App.history.pop();
    for (let i = App.history.length - 1; i >= 0; i--) {
      const e = App.history[i];
      if (e.type === 'view' && e.key !== App.view) { setView(e.key); return true; }
      if (e.type === 'detail') { Views.Detail.open(e.kind, e.id); return true; }
    }
    if (App.view !== 'home') { setView('home'); return true; }
    return false;
  };

  /* ------- global wiring ------- */
  document.addEventListener('click', async (e) => {
    /* The panel is a view of the poster it grew from: a press anywhere on it
       opens that title, never whichever poster happens to be underneath. The
       panel keeps pointer-events:none so it can never block the row, so the
       press is caught here by the panel's own rect. */
    const hc = window.HoverCard;
    if (hc && hc.el && hc.el.classList.contains('on') && hc.item && !(e.target.closest && e.target.closest('[data-ph]'))) {
      const pr = hc.el.getBoundingClientRect();
      if (e.clientX >= pr.left && e.clientX <= pr.right && e.clientY >= pr.top && e.clientY <= pr.bottom) {
        const it = hc.item;
        hc.hide();
        if (window.Preview) Preview.stop();
        Views.Detail.open(it.kind || 'movie', it.id);
        return;
      }
    }
    const winBtn = e.target.closest('[data-win]');
    if (winBtn) { window.nova.win(winBtn.dataset.win); return; }

    const navBtn = e.target.closest('[data-view]');
    if (navBtn) { setView(navBtn.dataset.view); return; }

    const goto = e.target.closest('[data-goto]');
    if (goto) { setView(goto.dataset.goto); return; }

    const favBtn = e.target.closest('[data-fav]');
    if (favBtn) {
      e.stopPropagation();
      const kind = favBtn.dataset.fav, id = favBtn.dataset.id;
      const pool = kind === 'live' ? App.data.live : kind === 'movie' ? App.data.vod : App.data.series;
      const item = (pool || []).find(x => String(x.id) === String(id)) || (App.library.favorites.find(f => f.kind === kind && String(f.id) === String(id))) || { kind, id, name: '' };
      const on = App.toggleFav(item);
      favBtn.classList.toggle('on', on);
      App.toast(on ? 'Added to My list' : 'Removed from My list');
      if (App.view === 'favs') Views.favs();
      return;
    }

    const catBtn = e.target.closest('[data-cat]');
    if (catBtn) {
      const [name, id] = catBtn.dataset.cat.split(':');
      App.filters[name] = id;
      /* Movies and Series keep the dropdown after a selection: this is the same
         configuration the screens are built with, and leaving `dropdown` out
         here is what turned the control back into a chip row on the first
         pick. */
      /* one config, owned by the view: the copy that lived here is what turned
         the control back into a chip row on the first pick once already.
         Live TV is its own three-pane screen now, not a list screen. */
      if (name === 'live') Views.live(); else Views.listScreen(name);
      Views.bindEpgFor(document.getElementById('view-' + name));
      return;
    }

    const layoutBtn = e.target.closest('[data-layout]');
    if (layoutBtn) {
      const [name] = layoutBtn.dataset.layout.split(':');
      const v = document.getElementById('view-' + name);
      v.dataset.ready = '';
      setView(name);
      return;
    }

    const trBtn = e.target.closest('[data-trailer]');
    if (trBtn) {
      const kind = trBtn.dataset.trailer, id = trBtn.dataset.id;
      const pool = kind === 'live' ? App.data.live : kind === 'movie' ? App.data.vod : App.data.series;
      let item = (pool || []).find(x => String(x.id) === String(id)) || { kind, id };
      /* The catalogue list carries a name and a rating but no year, and a name
         alone cannot separate a film from the one it remade: the lookup then
         refuses to guess and the sheet says IMDb has no such title, about a
         title it knows perfectly well. The provider's own info carries the
         year, so it is read whenever the list copy has none. */
      if (!item.name || !(item.year || item.released)) {
        try {
          const info = kind === 'series' ? await API.seriesInfo(id) : await API.vodInfo(id);
          item = Object.assign({ kind, id: String(id) }, mergeTitleInfo(item, info));
        } catch (_) {}
      }
      /* The season on screen travels with the press: a season page asks for
         its own trailer, and a sheet without one asks for the show's. */
      const season = Number(trBtn.dataset.season) || 0;
      if (season) item = Object.assign({}, item, { season });
      Trailer.openModal(item);
      return;
    }

    const extLink = e.target.closest('[data-external]');
    if (extLink) { e.preventDefault(); window.nova.open(extLink.getAttribute('href')); return; }

    const backBtn = e.target.closest('[data-back-detail]');
    if (backBtn) { App.back(); return; }

    /* A click on the sheet's own backdrop, the empty part of the overlay rather
       than its content, dismisses it the way the close button does. */
    if (e.target && e.target.id === 'detail' && !e.target.classList.contains('hidden')) { App.back(); return; }

    /* Every cast name opens the actor page. */
    const actorBtn = e.target.closest('[data-actor]');
    if (actorBtn) { Views.Actor.open(actorBtn.dataset.actor, actorBtn.dataset.from || ''); return; }

    const posterEl = e.target.closest('.poster, .t10-card, .chan-card, .cw-tile');
    if (posterEl) window.__mOrigin = posterEl.getBoundingClientRect();
    const openDetail = e.target.closest('[data-open-detail]');
    if (openDetail) { Views.Detail.open(openDetail.dataset.openDetail, openDetail.dataset.id); return; }

    const openBtn = e.target.closest('[data-open]');
    if (openBtn) {
      dismissHover();
      const kind = openBtn.dataset.open, id = openBtn.dataset.id;
      if (kind === 'live') resolvePlay('live', id);
      else if (kind === 'episode') resumeEpisode(id);
      else Views.Detail.open(kind, id);
      return;
    }

    const playBtn = e.target.closest('[data-play]');
    if (playBtn) {
      const kind = playBtn.dataset.play, id = playBtn.dataset.id;
      const season = playBtn.dataset.season, seriesId = playBtn.dataset.series || playBtn.dataset.seriesid;
      /* The player's second line names the episode, as his does: S1 E2 with the
         episode title after it, not just the season number. */
      const epNum = playBtn.dataset.ep;
      const epName = playBtn.dataset.epname || playBtn.dataset.name || '';
      const sub = epNum ? ('S' + (season || 1) + ' E' + epNum + (epName ? ' · ' + epName : '')) : (season ? 'Season ' + season : '');
      await resolvePlay(kind, id, { seriesId, subtitle: sub, seriesName: playBtn.dataset.name || '' });
      return;
    }

    const closeDetail = e.target.closest('[data-close-detail]');
    if (closeDetail) { Views.Detail.close(); return; }

    const seasonBtn = e.target.closest('.season-tabs .chip-btn');
    if (seasonBtn) return; // handled locally
  });

  /* One hover card for the whole page. A panel per card would add tens of
     thousands of hidden nodes to a 58,000-title library, so this is a single
     element that moves over whichever card the pointer is on. It grows out of
     the card, shows the provider's own art, and carries the actions so the
     card never has to be opened to start or save something. */
  const HoverCard = {
    el: null, card: null, item: null, hideT: null, badgeT: null,

    ensure() {
      if (this.el) return this.el;
      const el = document.createElement('div');
      el.className = 'ph';
      /* The panel reads top to bottom as artwork with the title over it, the
         round action row, a line of meta badges, the genres as plain text and
         a still from the title under that. */
      el.innerHTML = `<div class="ph-art" data-mode="initials"><div class="ph-art-bg"></div><img class="ph-art-poster" alt="" onerror="this.style.display='none'"><div class="ph-art-initials"></div><div class="ph-title"><b></b><span></span></div></div>
        <div class="ph-bar">
          <button class="ph-btn ctl icon pri sm ph-play" data-ph="play" title="Play"><span class="ct">${ICONS.play}</span></button>
          <button class="ph-btn ctl icon ghost sm" data-ph="fav" title="Add to My list"><span class="ct">${ICONS.plus}</span></button>
          <button class="ph-btn ctl icon ghost sm" data-ph="mute" title="Mute the preview"><span class="ct">${ICONS.vol}</span></button>
          <button class="ph-btn ph-more ctl icon ghost sm" data-ph="open" title="More info"><span class="ct">${ICONS.chevR}</span></button>
          <span class="ph-gap"></span>
          <span class="ph-badge"><span class="ph-badge-t">Still frame</span></span>
        </div>
        <div class="ph-meta"></div>
        <div class="ph-genres"></div>
        <div class="ph-still"></div>`;
      document.body.appendChild(el);
      el.addEventListener('mouseenter', () => this.stay());
      /* Crossing from the panel back onto its poster is still the same hover,
         so leaving the panel starts the same grace rather than closing it. */
      el.addEventListener('mouseleave', () => this.leave());
      el.addEventListener('click', (e) => this.click(e));
      this.el = el;
      return el;
    },

    /* The art area has one job: show the title, never a cropped face. Three
       cases, in the order the provider can satisfy them.
       1. A wide backdrop: it fills the frame.
       2. Only a poster: the poster itself sits inside, whole and centred, over a
          blurred copy of itself scaled to cover, so the frame is never a flat
          colour and the artwork is never cut.
       3. Neither: the title's initials on a dark ground.
       A playing preview covers the area either way. */
    paintArt(el, item, poster, backdrop, pending) {
      const artEl = el.querySelector('.ph-art');
      if (!artEl) return;
      const bg = artEl.querySelector('.ph-art-bg');
      const posterEl = artEl.querySelector('.ph-art-poster');
      const ini = artEl.querySelector('.ph-art-initials');
      /* Nothing yet, but the card does have an image coming: hold a neutral
         ground rather than flashing initials that may be wrong. */
      const mode = backdrop ? 'backdrop' : poster ? 'poster' : pending ? 'pending' : 'initials';
      artEl.dataset.mode = mode;
      if (mode === 'backdrop') {
        bg.style.backgroundImage = `url("${backdrop}")`;
        posterEl.style.display = 'none';
      } else if (mode === 'poster') {
        bg.style.backgroundImage = `url("${poster}")`;
        posterEl.style.display = '';
        posterEl.src = poster;
      } else {
        bg.style.backgroundImage = '';
        posterEl.style.display = 'none';
        ini.textContent = window.UI && UI.initials ? UI.initials(item.name) : String(item.name || '').slice(0, 2).toUpperCase();
      }
      this.artMode = mode;
    },

    show(card, item) {
      const el = this.ensure();
      /* A panel that is being swapped to another poster is not leaving: cancel
         any close that the move between two cards started. */
      this.stay();
      this.card = card;
      this.item = item;
      const r = card.getBoundingClientRect();
      /* Where the panel goes is derived from this poster's rect, in place(). */
      /* The card's image is lazy: at the moment the panel opens it may have a
         data-src and no src yet, which used to leave the art area empty for the
         whole hover. Read what is there now, fall back to the title's own art
         from the catalogue, and repaint when the card's image actually lands. */
      const cardImg = card.querySelector('.poster-art img, .chan-logo img, img');
      const srcNow = cardImg ? (cardImg.currentSrc || cardImg.getAttribute('src') || cardImg.getAttribute('data-src') || '') : '';
      const poster = srcNow || item.art || '';
      this.backdropSrc = item.backdrop || '';
      this.paintArt(el, item, poster, this.backdropSrc, !poster && !!cardImg && !this.backdropSrc);
      if (this._artCleanup) { this._artCleanup(); this._artCleanup = null; }
      if (cardImg && !cardImg.getAttribute('src')) {
        const mine = item;
        const onLoad = () => {
          if (this.item !== mine || !this.el) return;
          const src = cardImg.currentSrc || cardImg.getAttribute('src') || '';
          /* A wide backdrop that arrived from the per-title call outranks the
             card's poster: the card image loading must not downgrade it. */
          if (src && this.artMode !== 'backdrop') this.paintArt(this.el, mine, src, this.backdropSrc || '');
        };
        cardImg.addEventListener('load', onLoad);
        this._artCleanup = () => cardImg.removeEventListener('load', onLoad);
      }
      el.querySelector('.ph-title b').textContent = item.name || '';
      const year = item.year || (item.released ? String(item.released).slice(0, 4) : '');
      el.querySelector('.ph-title span').textContent = year || (item.kind === 'series' ? 'Series' : item.kind === 'live' ? 'Live' : 'Film');
      /* Badges carry only what the provider actually sends: his server has no
         age rating and no audio descriptor, so those slots are absent rather
         than filled with a guess. */
      const kindWord = item.kind === 'series' ? 'Series' : item.kind === 'live' ? 'Live' : 'Film';
      const score = Number(item.rating) || 0;
      const badges = [{ t: kindWord }];
      if (year) badges.push({ t: String(year) });
      if (score) badges.push({ t: score.toFixed(1), score: true });
      const dur = item.duration || item.runtime || item.episode_run_time || '';
      if (dur) badges.push({ t: String(dur) });
      const quality = item.quality || item.resolution || '';
      if (quality) badges.push({ t: String(quality).toUpperCase() });
      if (item.audio) badges.push({ t: String(item.audio) });
      el.querySelector('.ph-meta').innerHTML = badges.map((b) => `<span${b.score ? ' class="ph-score"' : ''}>${esc(b.t)}</span>`).join('<i></i>');
      const genresEl = el.querySelector('.ph-genres');
      const paintGenres = (raw) => {
        const list = String(raw || '').split(/[,/|]/).map((g) => g.trim()).filter(Boolean).slice(0, 3);
        genresEl.innerHTML = list.map((g) => `<span>${esc(g)}</span>`).join('');
        genresEl.style.display = list.length ? '' : 'none';
      };
      paintGenres(item.genre);
      /* The list rows his provider sends carry no genre: it only comes back from
         the per-title info call the billboard and the detail sheet already use.
         That call is cached, so a hover costs nothing after the first time, and
         the line is filled only if the pointer is still on the same title. */
      if (!item.genre && item.kind !== 'live' && window.API) {
        const mine = item;
        const info = item.kind === 'series' ? API.seriesInfo(item.id) : API.vodInfo(item.id);
        info.then((d) => {
          if (this.item !== mine || !d) return;
          if (d.genre) paintGenres(d.genre);
          /* The list row carries no wide art; when the title has one, the frame
             switches from the poster treatment to it. */
          if (d.backdrop && this.artMode !== 'backdrop' && this.el) {
            this.backdropSrc = d.backdrop;
            this.paintArt(this.el, mine, this.el.querySelector('.ph-art-poster').getAttribute('src') || '', d.backdrop);
          }
        }).catch(() => {});
      }
      /* The strip under the panel is a wide frame. A poster is not: cropping
         one into a landscape box cuts faces, so with no backdrop there is no
         strip, and the panel ends after the genre line. */
      const still = item.backdrop || '';
      const stillEl = el.querySelector('.ph-still');
      stillEl.style.backgroundImage = still ? `url("${still}")` : '';
      stillEl.classList.toggle('empty', !still);
      const fav = el.querySelector('[data-ph="fav"]');
      const on = App.isFav(item);
      fav.innerHTML = on ? ICONS.check : ICONS.plus;
      fav.classList.toggle('on', on);
      /* The panel is this poster expanded, so its rect is derived from the
         poster's: it shares the poster's leading edge and its top edge, and
         only slides on an axis when sharing that edge would take it out of the
         window, in which case it shares the far edge instead. */
      this.place(el, r);
      el.style.visibility = '';
      clearTimeout(this.visT);
      el.classList.add('on');
      /* The content can settle after the first measure (an image, the genre
         line): measure again on the next frame and re-clamp. */
      requestAnimationFrame(() => { if (this.el === el && this.card === card) this.place(el, r); });
      /* The panel grows after it opens (a still frame, the genre line), and a
         height measured before that growth is what let the bottom edge hang a
         few pixels past the window. Re-clamp whenever the panel's own size
         changes, not only on the first frame. */
      if (this._ro) this._ro.disconnect();
      if (window.ResizeObserver) {
        this._ro = new ResizeObserver(() => { if (this.el === el && this.card === card) this.place(el, r); });
        this._ro.observe(el);
      }
      clearTimeout(this.badgeT);
      this.badge();
      this.badgeT = setInterval(() => this.badge(), 700);
    },

    place(el, r) {
      const margin = 12;
      const ph = el.offsetHeight || 381;
      const width = el.offsetWidth || 338;
      /* The clamp boundary is the space under the top bar, not the window edge:
         a panel clamped to y=0 draws over the nav and the search field, which
         reads as a floating fragment rather than a panel attached to a card. */
      const bar = document.querySelector('.topbar');
      const barBottom = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
      const floor = Math.max(margin, Math.round(barBottom) + margin);
      const ceil = window.innerHeight - ph - margin;
      /* Centred on the poster he is on, and sharing its top and bottom edges:
         the panel grows out of the middle of its own card instead of hanging
         off one side of it. Near a window edge it is pulled back inside, and
         the growth origin follows the poster's centre, so the animation still
         starts on the card rather than at a corner that lines up with nothing. */
      const centre = r.left + r.width / 2;
      let left = Math.round(centre - width / 2);
      left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
      const originX = Math.round(Math.max(0, Math.min(width, centre - left)));
      /* Top edge when the panel fits below the poster, its bottom edge when it
         has to grow upwards out of the poster. */
      let top = Math.round(r.top);
      let vSide = 'top';
      if (top + ph > window.innerHeight - margin) { top = Math.round(r.bottom - ph); vSide = 'bottom'; }
      if (ceil < floor) { top = floor; vSide = 'top'; }      /* taller than the band: keep the header clear */
      top = Math.max(floor, Math.min(top, ceil));
      /* Every control sits inside the poster's own column, and the panel's
         bottom edge lands with the poster's: a strip of poster showing under a
         panel 28px shorter read as an unfinished expansion. Content that needs
         more room still grows past this. */
      el.style.minHeight = Math.round(r.height) + 'px';
      el.style.left = left + 'px';
      el.style.top = top + 'px';
      /* The panel grows out of the poster's own centre line. */
      el.style.transformOrigin = vSide + ' ' + originX + 'px';
      el.classList.toggle('above', top < Math.round(r.top));
    },

    /* The badge says what is actually happening: a muted preview when one is
       running, a still frame when there is nothing to play. */
    badge() {
      if (!this.el || !this.item) return;
      const key = (this.item.kind || 'movie') + ':' + this.item.id;
      const a = window.Preview && Preview.active;
      const live = !!(a && a.key === key);
      const t = this.el.querySelector('.ph-badge-t');
      /* The badge names what is actually running: his own trailer, or a clip
         from inside the title. Nothing running means the still frame. */
      if (t) t.textContent = live ? (a.mode === 'trailer' ? (/teaser/.test(a.tier || '') ? 'Teaser' : 'Trailer') : 'Preview') : 'Still frame';
      this.el.classList.toggle('playing', live);
      /* The speaker follows what is actually running, on every tick, so it can
         never show sound-on while the thing playing is muted. */
      this.syncMute();
    },

    /* The button tells the truth about the preview that owns the sound. A
       trailer answers through its own player, a clip through its media element;
       with nothing playing there is nothing to mute, so the control is disabled
       rather than left as a press that does nothing. */
    syncMute() {
      const b = this.el && this.el.querySelector('[data-ph="mute"]');
      if (!b) return;
      const a = window.Preview && Preview.active;
      const p = a && a.handle && a.handle.player;
      const v = a && a.video;
      let state = null;
      if (p && typeof p.isMuted === 'function') {
        let vol = 1;
        try { vol = (p.getVolume() || 0) / 100; } catch (e) {}
        try { state = { muted: p.isMuted(), volume: vol }; } catch (e) { state = null; }
      } else if (v) {
        state = { muted: v.muted, volume: v.volume };
      }
      b.innerHTML = state ? VolIcon(state) : ICONS.mute;
      /* Dimmed, not disabled: a control that flips to disabled for the moment
         between a preview starting and the panel noticing it would swallow the
         press that was meant to unmute it. The handler is a no-op when nothing
         is playing, which is the only case this dims for. */
      b.classList.toggle('off', !state);
      b.setAttribute('aria-disabled', state ? 'false' : 'true');
      b.title = !state ? 'Nothing playing to unmute' : (state.muted || state.volume === 0 ? 'Unmute the preview' : 'Mute the preview');
    },

    /* Staying is the default while the pointer is on the poster or on the
       panel; leaving starts a short grace, and coming back cancels it. */
    stay() {
      if (this.hideT) { clearTimeout(this.hideT); this.hideT = null; }
    },
    leave() {
      if (this.hideT || !this.el || !this.el.classList.contains('on')) return;
      this.hideT = setTimeout(() => {
        this.hideT = null;
        this.hide();
        if (window.Preview) Preview.stop();
      }, 300);
    },

    hide() {
      clearTimeout(this.hideT);
      this.hideT = null;
      clearInterval(this.badgeT);
      this.badgeT = null;
      if (this._artCleanup) { this._artCleanup(); this._artCleanup = null; }
      this.card = null;
      if (this.el) {
        const el = this.el;
        el.classList.remove('on');
        /* Opacity 0 is not hidden: a panel left at opacity 0 kept its buttons
           over the page at the place it had been, and a press there went
           nowhere. Take it out of hit-testing once the fade is done. */
        clearTimeout(this.visT);
        this.visT = setTimeout(() => { if (!el.classList.contains('on')) el.style.visibility = 'hidden'; }, 200);
      }
      hoverEl = null;
      /* The billboard was paused for the panel; with the panel gone and no clip
         running, it gets the screen back. */
      if (window.Billboard && !(window.Preview && Preview.active) && !(window.Player && Player.open)) Billboard.resume();
    },

    async click(e) {
      const b = e.target.closest('[data-ph]');
      if (!b || !this.item) return;
      const item = this.item;
      const act = b.dataset.ph;
      if (act === 'play') {
        this.hide();
        const kind = item.kind || 'movie';
        if (kind === 'series') Views.Detail.open('series', item.id);
        else resolvePlay(kind, item.id);
        return;
      }
      if (act === 'open') { this.hide(); Views.Detail.open(item.kind || 'movie', item.id); return; }
      if (act === 'fav') {
        App.toggleFav(item);
        const on = App.isFav(item);
        b.innerHTML = on ? ICONS.check : ICONS.plus;
        b.classList.toggle('on', on);
        return;
      }
      if (act === 'mute') {
        const a = window.Preview && Preview.active;
        const p = a && a.handle && a.handle.player;
        /* A trailer owns its own sound: the YouTube player is the element that
           is muted, so the button has to ask it and tell it, not the panel. */
        if (p && typeof p.isMuted === 'function') {
          let muted = true;
          try { muted = p.isMuted(); } catch (e) {}
          if (muted) {
            const last = Number(App.settings.volumeLast);
            try { p.unMute(); } catch (e) {}
            try { if (typeof p.setVolume === 'function') p.setVolume(Math.round((last > 0 ? last : 0.7) * 100)); } catch (e) {}
          } else {
            let vol = 1;
            try { vol = (p.getVolume() || 0) / 100; } catch (e) {}
            App.settings.volumeLast = vol > 0 ? vol : 0.7;
            try { p.mute(); } catch (e) {}
          }
          this.syncMute();
          return;
        }
        const v = (a && a.video) || null;
        if (v) {
          /* Same three states and the same rule as the player: coming off mute
             restores the level he last chose, never full volume. */
          if (v.muted || v.volume === 0) {
            v.muted = false;
            if (v.volume === 0) { const last = Number(App.settings.volumeLast); v.volume = last > 0 ? last : 0.7; }
          } else {
            App.settings.volumeLast = v.volume;
            v.muted = true;
          }
          this.syncMute();
        }
      }
    }
  };
  window.HoverCard = HoverCard;

  /* ---------- text direction ---------- */
  /* The page stays left to right: navigation, rows and structure. Every piece
     of provider text takes its direction from its own content through
     dir="auto", so an Arabic title reads right to left and a Latin one stays
     left to right, digits and mixed strings keep logical order, and a caption
     that overflows is cut at the visual end of that string rather than always
     at the right edge. Applied to the containers, not the leaves, so a title
     and the line under it stay aligned with each other. */
  const DIR_TEXT = '.hero h1, .hero .syn, .hero .eyebrow, .hero .meta, .poster-cap, .t10-cap, .chan-info, .ph-title, .ph-genres, .detail-body h1, .detail-plot, .detail-caps, .detail-meta, .detail-eyebrow, .ep-info, .ep-dur, .pl-title, .page-head h1, .page-head .sub, .shelf-head h2, .srch-live .why, .set-row .lbl, .empty h3, .empty p';
  /* Direction from the string's own script, by count rather than by the first
     strong character: a synopsis that opens with an Arabic title and then runs
     in English is English, and its ellipsis belongs on the right. */
  function dirOf(text) {
    const ar = (String(text).match(/[\u0600-\u06FF]/g) || []).length;
    const la = (String(text).match(/[A-Za-z]/g) || []).length;
    if (!ar && !la) return '';
    return ar > la ? 'rtl' : 'ltr';
  }
  function markDir(root) {
    if (!root || root.nodeType !== 1) return;
    const list = [];
    if (root.matches && root.matches(DIR_TEXT)) list.push(root);
    if (root.querySelectorAll) for (const el of root.querySelectorAll(DIR_TEXT)) list.push(el);
    for (const el of list) {
      const d = dirOf(el.textContent);
      if (!d) continue;
      if (el.getAttribute('dir') !== d) el.setAttribute('dir', d);
      /* An Arabic featured title mirrors the hero's text column as one block:
         eyebrow, title, meta, synopsis and buttons all anchored right. A Latin
         title keeps the left-anchored column exactly as it was. */
      if (el.matches('.hero h1')) {
        const hero = el.closest('.hero');
        if (hero) hero.classList.toggle('rtl', d === 'rtl');
      }
    }
  }
  window.markDir = markDir;
  document.addEventListener('DOMContentLoaded', () => {
    markDir(document.body);
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) markDir(n);
    }).observe(document.body, { childList: true, subtree: true });
  });

  /* The category and season pickers are the same dropdown component as the
     Settings controls (js/dropdown.js): it owns its own open/close, its own
     keyboard handling and its own traveller, so nothing here has to. */
  /* The hover panel is that poster expanded, so the pointer's home is the pair:
     the poster and the panel. Nothing closes while the pointer is inside either
     of them, and a short grace absorbs a wobble across an edge. */
  let hoverTimer = null, hoverEl = null;
  const inRect = (r, x, y) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  const hoverHome = () => {
    const el = window.HoverCard && HoverCard.el;
    if (!el || !HoverCard.card || !el.classList.contains('on')) return null;
    return { card: HoverCard.card.getBoundingClientRect(), panel: el.getBoundingClientRect() };
  };
  const openPanel = (card) => {
    const kind = card.dataset.open;
    const id = card.dataset.id;
    if (!kind || !id) return;
    const pool = kind === 'live' ? App.data.live : kind === 'movie' ? App.data.vod : App.data.series;
    const item = (pool || []).find(x => String(x.id) === String(id)) || { kind, id };
    if (!/chan-card/.test(card.className)) HoverCard.show(card, item);
    Preview.start(item, card);
  };
  document.addEventListener('mouseover', (e) => {
    const card = e.target.closest && e.target.closest('.poster, .chan-card, .t10-card');
    if (!card || card === hoverEl) return;
    const home = hoverHome();
    hoverEl = card;
    HoverCard.stay();
    clearTimeout(hoverTimer);
    /* Straight from one poster onto the next: the panel stays mounted and its
       content is swapped in place, so there is no blank frame between them. */
    const warm = !!home;
    hoverTimer = setTimeout(() => openPanel(card), warm ? 120 : 450);
  });
  document.addEventListener('mousemove', (e) => {
    const home = hoverHome();
    if (!home) return;
    if (inRect(home.card, e.clientX, e.clientY) || inRect(home.panel, e.clientX, e.clientY)) HoverCard.stay();
    else HoverCard.leave();
  }, { capture: true, passive: true });
  document.addEventListener('mouseout', (e) => {
    const card = e.target.closest && e.target.closest('.poster, .chan-card, .t10-card');
    if (!card) return;
    const to = e.relatedTarget;
    if (to && card.contains(to)) return;
    if (to && HoverCard.el && HoverCard.el.contains(to)) return;
    clearTimeout(hoverTimer);
    /* Not an instant close: the panel and its clip belong to the same hover, so
       the grace in leave() decides and a pointer that comes back cancels it. */
    HoverCard.leave();
  });
  /* Scrolling cancels a pending or running preview: starting a decode or an HLS
     fetch mid-scroll is the one thing that makes a fast flick stutter. */
  document.addEventListener('scroll', () => {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    if (window.HoverCard) HoverCard.hide();
    if (Preview.active || Preview.pending) Preview.stop();
  }, { capture: true, passive: true });
  window.addEventListener('beforeunload', () => Preview.stop());
  /* The mouse's back button and the browser back shortcut both mean back. */
  window.addEventListener('mouseup', (e) => { if (e.button === 3) { e.preventDefault(); App.back(); } });
  /* A double-click on the title bar does what it does on any Windows window. */
  document.addEventListener('dblclick', (e) => {
    if (e.target.closest('.wctl, button, input, a, .nav-item')) return;
    if (!e.target.closest('.topbar')) return;
    API.win('max');
  });
  window.addEventListener('auxclick', (e) => { if (e.button === 3) e.preventDefault(); });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      const box = document.getElementById('search-input');
      if (box) { box.focus(); box.select(); }
    }
  });

  document.addEventListener('DOMContentLoaded', async () => {
    /* Start the artwork loader before the first screen is drawn. Nothing else
       starts it: the virtual grid drives it for its own recycled cards, so the
       screens that are not virtualised, the home shelves, the billboard and
       the detail sheet, were never asked to load their images at all. That is
       why the grid had posters while home and the detail sheet did not. */
    UI.Img.watch();
    /* Window controls are handled once, by the delegated click listener above.
       They were also bound here, so one click called win:action twice and the
       window maximised then immediately restored: the button looked dead. */
    const searchInput = $('#search-input');
    if (searchInput) {
      let t, prev = '';
      const runSearch = () => {
        const q = searchInput.value.trim();
        if (!q) { if (App.view === 'search') setView('home'); return; }
        App.view = 'search';
        $$('.nav-item').forEach(b => b.classList.remove('on'));
        $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-search'));
        const crumb = $('#crumbs');
        if (crumb) crumb.textContent = 'Search';
        Views.search(q);
      };
      searchInput.addEventListener('input', () => {
        clearTimeout(t);
        /* The index is local and answers in 7-42 ms at 58,000 titles, so the
           first keystroke draws at once instead of waiting out a debounce.
           Later characters in the same word wait 60 ms, which keeps a fast
           typist from paying for a full re-render per key. */
        const v = searchInput.value;
        const first = !prev.trim() && !!v.trim();
        prev = v;
        if (first) { runSearch(); return; }
        t = setTimeout(runSearch, 60);
      });
      searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { searchInput.value = ''; searchInput.blur(); setView('home'); } });
    }
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInput && searchInput.focus(); searchInput && searchInput.select(); }
      if (e.key === 'Escape') App.back();
    });
    const av = $('#avatar');
    if (av) av.addEventListener('click', () => setView('settings'));

    /* A drag that starts on a maximized window restores it under the cursor,
       the way a normal window behaves. Only the title bar's own drag area
       counts: a press on a button, the search box or the window controls is
       that control's, not a drag. */
    document.addEventListener('mousedown', (e) => {
      /* Nothing in here may ever stop a click or a drag: the window controls
         work whether or not this does. */
      try {
        if (e.button !== 0 || !App.winMaximized) return;
        const bar = e.target.closest && e.target.closest('.topbar, .pl-top');
        if (!bar) return;
        if (e.target.closest('button, input, textarea, a, .wctl, .searchbox, .nav, .account, .avatar, .cat-dd')) return;
        const r = bar.getBoundingClientRect();
        if (!r.width) return;
        if (API.winRestoreAt) API.winRestoreAt((e.clientX - r.left) / r.width);
      } catch (err) {}
    });

    /* The maximize glyph follows the real window state, so a system
       double-click or a snap keeps the button honest. */
    if (API.onWinState) API.onWinState(({ maximized }) => {
      App.winMaximized = !!maximized;
      const b = document.querySelector('[data-win="max"]');
      if (!b) return;
      b.title = maximized ? 'Restore' : 'Maximise';
      /* The glyph is a class, never innerHTML: replacing the button's contents
         threw away the .ct span the marks hang off, so the Maximise control
         went blank after the first window-state event and stayed blank. */
      b.classList.toggle('maxed', !!maximized);
    });
    API.onPopularUpdated((row) => {
      App.popular = { at: Date.now(), row: decoratePopularRow(row) };
      if (App.refreshHome) App.refreshHome();
    });
    API.onCatalogProgress((p) => {
      if (!p) return;
      Object.assign(App.sync, p);
      if (p.phase === 'done' && p.section && p.section !== '*') App.sync.done[p.section] = true;
      if (p.phase === 'error' && p.section) App.sync.error = p.error || 'error';
      /* The empty screen reads App.meta to tell "provider sent nothing" apart
         from "the call failed", so keep it current as the sync reports. */
      if (p.phase === 'error' && p.section) {
        App.meta = Object.assign({}, App.meta || {}, { error: (p.section + ': ' + (p.error || 'failed')) });
        /* A failed section must not leave the screen on skeletons until the
           20 second safety net: settle it now so the screen can say why. */
        App.setSection(p.section, App.data[p.section] || []);
      }
      if (p.counts) App.meta = Object.assign({}, App.meta || {}, { counts: p.counts });
      if (p.phase === 'done' && !p.section) App.meta = Object.assign({}, App.meta || {}, { syncedAt: Date.now(), error: p.error || null });
      if (p.counts) App.sync.counts = p.counts;
      if (p.epg !== undefined) App.epgAvailable = !!p.epg;
      renderSync();
      if (p.phase === 'done' && p.section && p.section !== '*') {
        if (p.section === 'cats') hydrateCats();
        else if (p.section === 'live' || p.section === 'series' || p.section === 'vod') hydrate(p.section);
      }
      if (p.section === '*' || (p.phase === 'done' && !p.section)) {
        App.sync.done = { live: true, series: true, vod: true, cats: true };
        App.sync.running = false;
        App.sync.phase = 'done';
        App.lastSyncAt = Date.now();
        App.syncForeground = false;
        renderSync();
        hydrateAll();
        App.refreshHome();
        if (window.Search) Search.ensure(App.data).catch(() => {});
        API.bootMark('library-ready');
        if (App.view === 'settings' && window.Views) Views.settings();
        if (p.error) App.toast('Some of the library could not be read; your saved copy stays in place', 4000);
      }
      if (p.phase === 'error' && !p.section) {
        App.sync.running = false;
        App.syncForeground = false;
        renderSync();
        App.toast('Could not refresh: ' + (p.error || 'provider error'), 4000);
      }
    });
    API.onAuthReady((r) => {
      if (!r || !r.ok) return;
      App.user = r.user || App.user;
      App.server = r.server_url || App.server;
      showShell();
    });

    // A catalogue on disk is the whole point: draw it, then refresh.
    let opened = null;
    try {
      const lib = await API.getLibrary().catch(() => null);
      const ids = [];
      if (lib) {
        App.library = lib;
        for (const k of Object.keys(lib.progress || {}).slice(0, 12)) { const [kind, id] = k.split(':'); if (kind !== 'live') ids.push({ kind, id }); }
        for (const r of (lib.recent || []).slice(0, 12)) ids.push({ kind: r.kind, id: r.id });
      }
      opened = await API.catalogOpen({ ids });
    } catch (e) { opened = null; }
    if (opened && opened.ok) { try { await bootFromCache(opened); return; } catch (e) { console.error('cache boot failed', e); } }

    // nothing cached: the connect screen, or a first sync if details are stored
    try {
      const r = await API.autoConnect();
      if (r && r.ok) { const p = boot(r); startSync('foreground'); await p; }
      else { $('#boot').classList.add('hidden'); Views.Connect.show({ server: r && r.server_url, username: r && r.username }); }
    } catch (e) {
      $('#boot').classList.add('hidden');
      Views.Connect.show({});
    }
  });

  /* Re-draw home once more data arrives, but only where that is invisible:
     never over a scrolled page, a player or an open detail sheet. */
  let refreshT = null;
  App.refreshHome = function () {
    if (App.view !== 'home' || (window.Player && Player.open)) return;
    const v = document.getElementById('view-home');
    if (v && v.scrollTop > 240) return;
    clearTimeout(refreshT);
    refreshT = setTimeout(() => { if (App.view === 'home' && !(window.Player && Player.open)) Views.home().catch(() => {}); }, 150);
  };

  App.boot = boot;
  /* the top bar's scroll state listens to whichever view is scrolling */
  if (window.Motion) Motion.watchBar(document.getElementById('views'));
  App.setView = setView;
  window.Nova = { boot, setView, resolvePlay };
  /* The app object itself, for anything outside this file that has to read its
     state: App.player.source says whether a real trailer or the film's own
     preview is playing. */
  window.App = App;
})();
