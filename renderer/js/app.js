'use strict';
/* Nova - shell: boot, navigation, global event wiring. */
(function () {
  const { $, $$, esc, ICONS, App } = UI;
  const API = window.API;

  const NAV = [
    { id: 'home', label: 'Home', icon: ICONS.logo },
    { id: 'live', label: 'Live TV', icon: ICONS.tv },
    { id: 'movies', label: 'Movies', icon: ICONS.film },
    { id: 'series', label: 'Series', icon: ICONS.series },
    { id: 'favs', label: 'My list', icon: ICONS.heart },
    { id: 'settings', label: 'Settings', icon: ICONS.settings }
  ];

  function buildNav() {
    $('#nav').innerHTML = NAV.map(n => `<button class="nav-item ${n.id === App.view ? 'on' : ''}" data-view="${n.id}" title="${n.label}">${n.icon}<span>${n.label}</span></button>`).join('');
  }

  async function setView(name) {
    if (window.Preview) Preview.stop();
    if (name !== 'home' && window.Billboard) Billboard.stop();
    if (name === 'home' && window.Billboard && !Billboard.hero) Billboard.init(document.querySelector('#view-home .hero'), Billboard.items);
    App.view = name;
    $$('.nav-item').forEach(b => b.classList.toggle('on', b.dataset.view === name));
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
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

  async function boot(result) {
    App.user = result.user || null;
    App.server = result.server_url || '';
    try { App.library = await API.getLibrary() || App.library; } catch (e) {}
    try {
      const s = await API.getSettings();
      if (s) App.settings = Object.assign(App.settings, s);
      if (App.settings.subtitleSize) document.documentElement.style.setProperty('--sub-scale', App.settings.subtitleSize / 100);
    } catch (e) {}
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
    await setView('home');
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
      Player.play({ item: Object.assign({}, m, { kind: 'movie' }), kind: 'movie', id, name: (info && info.name) || m.name, ext, art: m.art, subs: ((info && info.subs) || []).map(x => Object.assign({}, x, { url: /^https?:/i.test(x.url) ? x.url : (App.server || '') + x.url })), resume: prog && prog.dur && prog.pos < prog.dur - 30 ? prog.pos : 0 });
      return;
    }
    if (kind === 'episode') {
      const sid = extra.seriesId;
      let ext = extra.ext || 'mp4', name = extra.name || 'Episode', next = null;
      if (sid) {
        const info = await API.seriesInfo(sid).catch(() => null);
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
      Player.play({ kind: 'episode', id, name, ext, subtitle: extra.subtitle || '', series: extra.seriesName || '', next, art: extra.art, resume: prog && prog.dur && prog.pos < prog.dur - 30 ? prog.pos : 0 });
      return;
    }
    if (kind === 'series') { Views.Detail.open('series', id); return; }
  }

  /* ------- global wiring ------- */
  document.addEventListener('click', async (e) => {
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
      const cfg = name === 'live' ? { title: 'Live TV', cats: 'liveCats', items: 'live', unit: 'channels' }
        : name === 'movies' ? { title: 'Movies', cats: 'vodCats', items: 'vod', unit: 'films' }
          : { title: 'Series', cats: 'seriesCats', items: 'series', unit: 'shows' };
      Views.listScreen(name, cfg);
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
      if (!item.name) {
        try {
          const info = kind === 'series' ? await API.seriesInfo(id) : await API.vodInfo(id);
          item = Object.assign({ kind, id: String(id) }, info || {});
        } catch (_) {}
      }
      Trailer.openModal(item);
      return;
    }

    const extLink = e.target.closest('[data-external]');
    if (extLink) { e.preventDefault(); window.nova.open(extLink.getAttribute('href')); return; }

    const openDetail = e.target.closest('[data-open-detail]');
    if (openDetail) { Views.Detail.open(openDetail.dataset.openDetail, openDetail.dataset.id); return; }

    const openBtn = e.target.closest('[data-open]');
    if (openBtn) {
      const kind = openBtn.dataset.open, id = openBtn.dataset.id;
      if (kind === 'live') resolvePlay('live', id);
      else Views.Detail.open(kind, id);
      return;
    }

    const playBtn = e.target.closest('[data-play]');
    if (playBtn) {
      const kind = playBtn.dataset.play, id = playBtn.dataset.id;
      const season = playBtn.dataset.season, seriesId = playBtn.dataset.series || playBtn.dataset.seriesid;
      await resolvePlay(kind, id, { seriesId, subtitle: season ? 'Season ' + season : '', seriesName: playBtn.dataset.name || '' });
      return;
    }

    const closeDetail = e.target.closest('[data-close-detail]');
    if (closeDetail) { Views.Detail.close(); return; }

    const seasonBtn = e.target.closest('.season-tabs .chip-btn');
    if (seasonBtn) return; // handled locally
  });

  let hoverTimer = null, hoverEl = null;
  document.addEventListener('mouseover', (e) => {
    const card = e.target.closest && e.target.closest('.poster, .chan-card');
    if (!card || card === hoverEl) return;
    hoverEl = card;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      const kind = card.dataset.open;
      const id = card.dataset.id;
      if (!kind || !id) return;
      const pool = kind === 'live' ? App.data.live : kind === 'movie' ? App.data.vod : App.data.series;
      const item = (pool || []).find(x => String(x.id) === String(id)) || { kind, id };
      Preview.start(item, card);
    }, 450);
  });
  document.addEventListener('mouseout', (e) => {
    const card = e.target.closest && e.target.closest('.poster, .chan-card');
    if (!card) return;
    const to = e.relatedTarget;
    if (to && card.contains(to)) return;
    hoverEl = null;
    clearTimeout(hoverTimer);
    Preview.stop();
  });
  /* Scrolling cancels a pending or running preview: starting a decode or an HLS
     fetch mid-scroll is the one thing that makes a fast flick stutter. */
  document.addEventListener('scroll', () => {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    if (Preview.active || Preview.pending) Preview.stop();
  }, { capture: true, passive: true });
  window.addEventListener('beforeunload', () => Preview.stop());

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      const box = document.getElementById('search-input');
      if (box) { box.focus(); box.select(); }
    }
  });

  document.addEventListener('DOMContentLoaded', async () => {
    // window controls in the top bar
    $$('.wctl button').forEach(b => b.addEventListener('click', () => window.nova.win(b.dataset.win)));
    const searchInput = $('#search-input');
    if (searchInput) {
      let t;
      searchInput.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(() => {
          const q = searchInput.value.trim();
          if (!q) { if (App.view === 'search') setView('home'); return; }
          App.view = 'search';
          $$('.nav-item').forEach(b => b.classList.remove('on'));
          $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-search'));
          $('#crumbs').textContent = 'Search';
          Views.search(q);
        }, 220);
      });
      searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { searchInput.value = ''; searchInput.blur(); setView('home'); } });
    }
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInput && searchInput.focus(); searchInput && searchInput.select(); }
      if (e.key === 'Escape' && !Player.open) Views.Detail.close();
    });
    const av = $('#avatar');
    if (av) av.addEventListener('click', () => setView('settings'));

    try {
      const r = await API.autoConnect();
      if (r && r.ok) { await boot(r); }
      else { $('#boot').classList.add('hidden'); Views.Connect.show({ server: r && r.server_url, username: r && r.username }); }
    } catch (e) {
      $('#boot').classList.add('hidden');
      Views.Connect.show({});
    }
  });

  App.boot = boot;
  App.setView = setView;
  window.Nova = { boot, setView, resolvePlay };
})();
