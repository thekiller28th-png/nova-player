'use strict';
/* Nova - screens. */
(function () {
  const { $, $$, esc, fmtClock, fmtDur, initials, dayLabel, ICONS, App, posterCard, channelCard, artInner, skelRow, emptyState } = UI;
  const API = window.API;

  const el = {};
  function view(name) { return document.getElementById('view-' + name); }
  function activeView() { return document.querySelector('.view.active'); }

  /* ---------------- connect screen ---------------- */
  const Connect = {
    show(prefill) {
      if ($('#connect')) return;
      const p = prefill || {};
      const wrap = document.createElement('div');
      wrap.className = 'connect';
      wrap.id = 'connect';
      wrap.innerHTML = `
        <div class="connect-win">
          <button class="pl-btn" data-win="min" title="Minimise" style="width:34px;height:30px">${ICONS.close.replace('<path d="M6 6l12 12M18 6 6 18"/>', '<path d="M5 12h14"/>')}</button>
          <button class="pl-btn" data-win="close" title="Close" style="width:34px;height:30px">${ICONS.close}</button>
        </div>
        <div class="connect-card">
          <div class="wordmark">NOVA</div>
          <h2>Connect your provider</h2>
          <p class="lead">Enter the Xtream Codes details from your IPTV provider. They stay on this PC, encrypted, and are only ever sent to your provider's own server.</p>
          <div class="field"><label>Server address</label><input id="c-server" placeholder="http://example.com:8080" spellcheck="false" autocomplete="off" value="${esc(p.server || '')}"></div>
          <div class="field"><label>Username</label><input id="c-user" placeholder="Your username" spellcheck="false" autocomplete="off" value="${esc(p.username || '')}"></div>
          <div class="field"><label>Password</label><input id="c-pass" type="password" placeholder="Your password" autocomplete="off"></div>
          <button class="btn btn-primary" id="c-go">Connect</button>
          <div class="connect-err" id="c-err"></div>
          <div class="connect-foot">Nova never sends your details anywhere else.<br>You can sign out at any time from Settings.</div>
        </div>`;
      document.body.appendChild(wrap);
      const go = async () => {
        const server = $('#c-server').value.trim();
        const username = $('#c-user').value.trim();
        const password = $('#c-pass').value;
        const err = $('#c-err');
        err.textContent = '';
        if (!server || !username || !password) { err.textContent = 'Fill in all three fields.'; return; }
        const btn = $('#c-go');
        btn.disabled = true; btn.textContent = 'Connecting...';
        try {
          const r = await API.connect({ server, username, password, remember: true });
          if (r && r.ok) { wrap.remove(); App.boot(r); }
          else { err.textContent = (r && r.error) || 'The provider refused those details.'; }
        } catch (e) {
          err.textContent = e.message || 'Could not reach that server.';
        }
        btn.disabled = false; btn.textContent = 'Connect';
      };
      $('#c-go').addEventListener('click', go);
      wrap.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      $$('[data-win]', wrap).forEach(b => b.addEventListener('click', () => window.nova.win(b.dataset.win)));
      setTimeout(() => { const f = $('#c-server'); if (!f.value) f.focus(); else $('#c-pass').focus(); }, 120);
    },
    hide() { const c = $('#connect'); if (c) c.remove(); }
  };

  /* ---------------- home ---------------- */
  async function home() {
    const v = view('home');
    v.innerHTML = `<div class="hero"><div class="hero-art"></div><div class="hero-glow"></div><div class="hero-sun"></div><div class="hero-land"></div><div class="hero-grain"></div><div class="hero-scrim"></div><div class="hero-body"><div class="eyebrow">Welcome back</div><h1>${esc(greeting())}</h1></div></div>
      <div id="h-shelves" style="margin-top:6px">${skelRow(6)}</div>`;
    const [vod, live, series] = await Promise.all([
      API.vodStreams('').catch(() => []),
      API.liveStreams('').catch(() => []),
      API.seriesList('').catch(() => [])
    ]);
    App.data.vod = vod; App.data.live = live; App.data.series = series;
    const featured = pickFeatured(vod, series);
    if (featured) fillHero(v, featured);

    const shelves = [];
    const recent = App.library.recent.filter(r => r.kind !== 'live').slice(0, 14);
    if (recent.length) shelves.push(shelf('Continue watching', recent.map(r => decorate(r)), 'recent'));
    if (vod.length) shelves.push(shelf('New on the server', vod.slice().sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 16), 'vod'));
    if (live.length) shelves.push(channelShelf('Live now', live.slice(0, 12)));
    if (series.length) shelves.push(shelf('Series', series.slice(0, 16), 'series'));
    if (App.library.favorites.length) shelves.push(shelf('My list', App.library.favorites.map(f => decorate(f)), 'favs'));
    $('#h-shelves', v).innerHTML = shelves.join('') || emptyState('Nothing to show yet', 'Your provider returned an empty library.');
    bindEpgFor(v);
  }
  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return 'Still up?';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }
  function pickFeatured(vod, series) {
    const pool = (vod || []).filter(m => m.art);
    if (pool.length) return pool[Math.floor(Math.random() * Math.min(pool.length, 12))];
    return (series || [])[0] || (vod || [])[0] || null;
  }
  function fillHero(v, item) {
    const art = $('.hero-art', v);
    if (item.art) art.innerHTML = `<img src="${esc(item.art)}" alt="" onerror="this.remove()">`;
    const plot = item.plot || '';
    $('.hero-body', v).innerHTML = `
      <div class="eyebrow">${item.kind === 'series' ? 'Series' : 'Featured film'}</div>
      <h1>${esc(item.name)}</h1>
      <div class="meta">${item.released ? `<span>${esc(String(item.released).slice(0, 4))}</span><i></i>` : ''}${item.genre ? `<span>${esc(String(item.genre).split(',')[0])}</span><i></i>` : ''}${item.rating ? `<span>${esc(String(item.rating))} rating</span>` : ''}</div>
      ${plot ? `<p class="syn">${esc(plot)}</p>` : ''}
      <div class="cta">
        <button class="btn btn-primary" data-open="${esc(item.kind)}" data-id="${esc(item.id)}">${ICONS.play}<span style="width:8px"></span>Play</button>
        <button class="btn btn-ghost" data-open-detail="${esc(item.kind)}" data-id="${esc(item.id)}">${ICONS.info}<span style="width:6px"></span>More info</button>
      </div>`;
  }
  function decorate(f) {
    if (f.kind === 'movie') { const m = App.data.vod.find(x => String(x.id) === String(f.id)); return m || f; }
    if (f.kind === 'series') { const s = App.data.series.find(x => String(x.id) === String(f.id)); return s || f; }
    return f;
  }
  function shelf(title, items, kind) {
    return `<section class="shelf"><div class="shelf-head"><h2>${esc(title)}</h2>${items.length > 6 ? `<span class="more" data-goto="${kind}">See all</span>` : ''}</div>
      <div class="row">${items.map(i => posterCard(i)).join('')}</div></section>`;
  }
  function channelShelf(title, items) {
    return `<section class="shelf"><div class="shelf-head"><h2>${esc(title)}</h2><span class="more" data-goto="live">Open guide</span></div>
      <div class="row">${items.map(c => `<div style="width:230px;flex:0 0 auto">${channelCard(c)}</div>`).join('')}</div></section>`;
  }

  /* ---------------- category list screens ---------------- */
  function listScreen(name, cfg) { listScreenInto(view(name), name, cfg); }
  function listScreenInto(v, name, cfg) {
    const cats = App.data[cfg.cats] || [];
    const items = App.data[cfg.items] || [];
    const cur = App.filters[name] || '';
    const filtered = cur ? items.filter(i => String(i.catId) === String(cur)) : items;
    v.innerHTML = `
      <div class="page-head"><div><h1>${esc(cfg.title)}</h1><div class="sub">${filtered.length.toLocaleString()} ${cfg.unit}${cur ? ' in this category' : ' on your server'}</div></div>
      ${cfg.type === 'channel' ? '' : `<div class="seg"><button class="on" data-layout="${name}:grid">${ICONS.grid}</button><button data-layout="${name}:list">${ICONS.list}</button></div>`}</div>
      <div class="chips"><button class="chip-btn ${cur ? '' : 'on'}" data-cat="${name}:">All</button>${cats.map(c => `<button class="chip-btn ${String(cur) === String(c.id) ? 'on' : ''}" data-cat="${name}:${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>
      <div id="${name}-body">${items.length ? '' : emptyState('Nothing here yet', 'Pick another category, or your provider has none in this one.')}</div>`;
    renderGrid(name, filtered, cfg);
  }
  function renderGrid(name, items, cfg) {
    const host = document.getElementById(name + '-body');
    if (!host) return;
    if (!items.length) { host.innerHTML = emptyState('Nothing here yet', 'Pick another category, or your provider has none in this one.'); return; }
    if (cfg.type === 'channel') {
      host.innerHTML = `<div class="channels-row">${items.slice(0, 400).map(c => channelCard(c)).join('')}</div>`;
      if (items.length > 400) host.insertAdjacentHTML('beforeend', `<div style="text-align:center;padding:22px"><button class="btn btn-ghost" data-more="${name}">Load more</button></div>`);
      host._items = items; host._shown = 400;
      bindEpgFor(host);
      return;
    }
    host.innerHTML = `<div class="grid">${items.slice(0, 400).map(i => posterCard(i)).join('')}</div>`;
    if (items.length > 400) host.insertAdjacentHTML('beforeend', `<div style="text-align:center;padding:22px"><button class="btn btn-ghost" data-more="${name}">Load more</button></div>`);
    host._items = items;
    host._shown = 400;
  }

  async function live() {
    const v = view('live');
    if (!App.data.live.length) {
      v.innerHTML = `<div class="page-head"><div><h1>Live TV</h1><div class="sub">Loading channels...</div></div></div>${skelRow(8)}`;
      App.data.live = await API.liveStreams('').catch(() => []);
      App.data.liveCats = await API.liveCategories().catch(() => []);
    }
    const first = App.data.live[0];
    v.innerHTML = `<div class="live-bill" id="lb">${first ? billInner(first) : ''}</div>
      <div id="live-list"></div>
      <section class="shelf" id="later"><div class="shelf-head"><h2>Later tonight</h2><span class="more">Coming up on your channels</span></div><div class="row" id="later-row"></div></section>`;
    const holder = document.createElement('div');
    listScreenInto(holder, 'live', { title: 'Live TV', cats: 'liveCats', items: 'live', unit: 'channels', type: 'channel' });
    $('#live-list', v).appendChild(holder);
    bindEpgFor(v);
    fillBillboard(first);
    fillLater(v);
  }

  function billInner(ch) {
    return `<div class="lb-art">${ch.art ? `<img src="${esc(ch.art)}" alt="" onerror="this.remove()">` : ''}</div>
      <div class="lb-fade"></div>
      <div class="lb-body">
        <div class="lb-live"><i></i>LIVE NOW · ${esc(ch.name)}</div>
        <h1 data-bill-now>${esc(ch.name)}</h1>
        <div class="lb-meta"><span data-bill-time>&nbsp;</span><i></i><span data-bill-next>&nbsp;</span></div>
        <div class="lb-bar"><i data-bill-bar style="width:0%"></i></div>
        <div class="cta"><button class="btn btn-primary" data-open="live" data-id="${esc(ch.id)}">${ICONS.play}<span style="width:8px"></span>Watch live</button>
        <button class="btn btn-ghost" data-goto="movies">Browse films</button></div>
      </div>`;
  }

  async function fillBillboard(ch) {
    if (!ch) return;
    const now = Math.floor(Date.now() / 1000);
    let list = [];
    try { list = (await API.epgWindow([ch.epgId || ch.id], now - 600, now + 6 * 3600))[ch.epgId || ch.id] || []; } catch (e) {}
    const cur = list.find(p => p.start <= now && p.stop > now) || list[0];
    const next = list.find(p => cur && p.start >= cur.stop);
    const set = (sel, txt) => { const el = $(sel); if (el && txt) el.textContent = txt; };
    if (cur) {
      set('[data-bill-now]', cur.title || ch.name);
      set('[data-bill-time]', `${fmtClock(new Date(cur.start * 1000))} - ${fmtClock(new Date(cur.stop * 1000))}`);
      const p = Math.max(0, Math.min(100, ((now - cur.start) / Math.max(1, cur.stop - cur.start)) * 100));
      const bar = $('[data-bill-bar]'); if (bar) bar.style.width = p + '%';
    }
    if (next) set('[data-bill-next]', `Next ${fmtClock(new Date(next.start * 1000))} ${next.title || ''}`);
  }

  async function fillLater(v) {
    const row = $('#later-row', v);
    if (!row) return;
    const now = Math.floor(Date.now() / 1000);
    const chans = (App.data.live || []).slice(0, 60);
    let win = {};
    try { win = await API.epgWindow([...new Set(chans.map(c => c.epgId || c.id))], now, now + 6 * 3600) || {}; } catch (e) { win = {}; }
    const items = [];
    for (const c of chans) for (const p of (win[c.epgId || c.id] || [])) if (p.start > now + 900) items.push({ p, c });
    items.sort((a, b) => a.p.start - b.p.start);
    const pick = items.slice(0, 12);
    if (!pick.length) { row.innerHTML = emptyState('No guide data', 'Your provider did not send programme data for these channels.'); return; }
    row.innerHTML = pick.map(({ p, c }) => `<div class="later-card" data-open="live" data-id="${esc(c.id)}">
      <div class="later-time">${fmtClock(new Date(p.start * 1000))}</div>
      <div class="later-txt"><b>${esc(p.title || 'No programme data')}</b><span>${esc(c.name)}</span></div></div>`).join('');
  }
  async function movies() {
    const v = view('movies');
    if (!App.data.vod.length) {
      v.innerHTML = `<div class="page-head"><div><h1>Movies</h1><div class="sub">Loading...</div></div></div>${skelRow(8)}`;
      App.data.vod = await API.vodStreams('').catch(() => []);
      App.data.vodCats = await API.vodCategories().catch(() => []);
    }
    listScreen('movies', { title: 'Movies', cats: 'vodCats', items: 'vod', unit: 'films' });
  }
  async function series() {
    const v = view('series');
    if (!App.data.series.length) {
      v.innerHTML = `<div class="page-head"><div><h1>Series</h1><div class="sub">Loading...</div></div></div>${skelRow(8)}`;
      App.data.series = await API.seriesList('').catch(() => []);
      App.data.seriesCats = await API.seriesCategories().catch(() => []);
    }
    listScreen('series', { title: 'Series', cats: 'seriesCats', items: 'series', unit: 'shows' });
  }

  /* ---------------- epg fill ---------------- */
  async function bindEpgFor(root) {
    const nodes = $$('[data-now]', root || document);
    if (!nodes.length) return;
    const ids = [...new Set(nodes.map(n => n.dataset.now).filter(Boolean))].slice(0, 200);
    const from = Math.floor(Date.now() / 1000) - 300, to = from + 3 * 3600;
    let win = {};
    try { win = await API.epgWindow(ids, from, to) || {}; } catch (e) { win = {}; }
    for (const n of nodes) {
      const key = n.dataset.now;
      const list = win[key] || [];
      const now = list.find(p => p.start <= Math.floor(Date.now() / 1000) && p.stop > Math.floor(Date.now() / 1000)) || list[0];
      const next = list.find(p => p.start > (now ? now.start : 0));
      const nowEl = n;
      const nextEl = document.querySelector(`[data-next="${CSS.escape(key)}"]`);
      if (now) {
        nowEl.textContent = now.title || 'No programme data';
        const bar = document.querySelector(`[data-prog="${CSS.escape(key)}"] i`);
        if (bar) {
          const p = Math.max(0, Math.min(100, ((Math.floor(Date.now() / 1000) - now.start) / Math.max(1, now.stop - now.start)) * 100));
          bar.style.width = p + '%';
        }
      }
      else if (!nowEl.textContent.trim()) nowEl.textContent = 'No programme data';
      if (nextEl && next) nextEl.textContent = `Next ${fmtClock(new Date(next.start * 1000))} ${next.title || ''}`;
    }
  }

  /* ---------------- search ---------------- */
  function search(q) {
    const v = view('search');
    const term = String(q || '').trim().toLowerCase();
    if (!term) { v.innerHTML = emptyState('Search everything', 'Type a film, a show or a channel name in the box above.'); return; }
    const hit = (list) => list.filter(i => String(i.name || '').toLowerCase().includes(term)).slice(0, 60);
    const m = hit(App.data.vod), s = hit(App.data.series), l = hit(App.data.live);
    const total = m.length + s.length + l.length;
    v.innerHTML = `<div class="page-head"><div><h1>Search</h1><div class="sub">${total} result${total === 1 ? '' : 's'} for "${esc(q)}"</div></div></div>
      ${m.length ? `<section class="shelf"><div class="shelf-head"><h2>Movies</h2></div><div class="row">${m.map(i => posterCard(i)).join('')}</div></section>` : ''}
      ${s.length ? `<section class="shelf"><div class="shelf-head"><h2>Series</h2></div><div class="row">${s.map(i => posterCard(i)).join('')}</div></section>` : ''}
      ${l.length ? `<section class="shelf"><div class="shelf-head"><h2>Channels</h2></div><div class="channels-row">${l.map(c => channelCard(c)).join('')}</div></section>` : ''}
      ${total ? '' : emptyState('No matches', 'Nothing on your server matches that.')}`;
    bindEpgFor(v);
  }

  /* ---------------- favourites ---------------- */
  function favs() {
    const v = view('favs');
    const items = App.library.favorites.map(f => decorate(f));
    const live = items.filter(i => i.kind === 'live');
    const rest = items.filter(i => i.kind !== 'live');
    v.innerHTML = `<div class="page-head"><div><h1>My list</h1><div class="sub">${items.length} saved</div></div></div>
      ${rest.length ? `<div class="grid">${rest.map(i => posterCard(i)).join('')}</div>` : ''}
      ${live.length ? `<section class="shelf"><div class="shelf-head"><h2>Channels</h2></div><div class="channels-row">${live.map(c => channelCard(c)).join('')}</div></section>` : ''}
      ${items.length ? '' : emptyState('Your list is empty', 'Tap the heart on any poster or channel to keep it here.')}`;
    bindEpgFor(v);
  }

  /* ---------------- settings ---------------- */
  async function settings() {
    const v = view('settings');
    const info = await API.info().catch(() => ({}));
    const u = App.user || {};
    const st = await API.epgStatus().catch(() => ({}));
    const exp = u.expDate ? new Date(u.expDate).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : 'No expiry date given';
    v.innerHTML = `<div class="page-head"><div><h1>Settings</h1><div class="sub">Account, playback and guide</div></div></div>
    <div class="settings-wrap">
      <div class="set-card">
        <h3>Account</h3>
        <p>Your provider details are stored on this PC only, encrypted with Windows' own key store.</p>
        <div class="kv"><span>Username</span><b>${esc(u.username || '')}</b></div>
        <div class="kv"><span>Status</span><b>${esc(u.status || 'Active')}${u.isTrial ? ' (trial)' : ''}</b></div>
        <div class="kv"><span>Expires</span><b>${esc(exp)}</b></div>
        <div class="kv"><span>Connections</span><b>${esc(String(u.activeConnections || 0))} of ${esc(String(u.maxConnections || '-'))} in use</b></div>
        <div class="kv"><span>Server</span><b style="max-width:60%;overflow:hidden;text-overflow:ellipsis">${esc(App.server || '')}</b></div>
        <div style="display:flex;gap:8px;margin-top:14px">
          <button class="btn btn-ghost" id="s-logout">Sign out</button>
        </div>
      </div>
      <div class="set-card">
        <h3>Guide</h3>
        <p>Programme data is downloaded from your provider and cached on this PC.</p>
        <div class="kv"><span>Channels with data</span><b>${esc(String(st.channels || 0))}</b></div>
        <div class="kv"><span>Last updated</span><b>${st.ts ? new Date(st.ts).toLocaleString() : 'Not yet'}</b></div>
        <div style="display:flex;gap:8px;margin-top:14px"><button class="btn btn-ghost" id="s-epg">${ICONS.refresh}<span style="width:6px"></span>Refresh guide</button></div>
      </div>
      <div class="set-card">
        <h3>Playback</h3>
        <div class="set-row"><div class="lbl">Preferred stream format<small>HLS plays smoother; MPEG-TS starts faster on some servers</small></div>
          <select class="select" id="s-format"><option value="m3u8" ${App.settings.streamFormat === 'm3u8' ? 'selected' : ''}>HLS (.m3u8)</option><option value="ts" ${App.settings.streamFormat === 'ts' ? 'selected' : ''}>MPEG-TS (.ts)</option></select></div>
        <div class="set-row"><div class="lbl">Subtitle size<small>Percentage of the default</small></div>
          <select class="select" id="s-subsize">${[80, 90, 100, 115, 130, 150].map(n => `<option value="${n}" ${App.settings.subtitleSize === n ? 'selected' : ''}>${n}%</option>`).join('')}</select></div>
      </div>
      <div class="set-card">
        <h3>About</h3>
        <p>Nova ${esc(info.version || '1.0.0')} - a desktop player for Xtream Codes providers. Your subscription, channels and catalogue come from your provider; Nova only plays them.</p>
      </div>
    </div>`;
    $('#s-logout').addEventListener('click', async () => {
      await API.logout();
      location.reload();
    });
    $('#s-epg').addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { await API.epgRefresh(); App.toast('Guide updated'); settings(); } catch (err) { App.toast('Guide refresh failed'); }
      b.disabled = false;
    });
    $('#s-format').addEventListener('change', (e) => { App.settings.streamFormat = e.target.value; API.setSettings({ streamFormat: e.target.value }); });
    $('#s-subsize').addEventListener('change', (e) => { const n = Number(e.target.value); App.settings.subtitleSize = n; API.setSettings({ subtitleSize: n }); document.documentElement.style.setProperty('--sub-scale', n / 100); });
  }

  /* ---------------- detail ---------------- */
  const Detail = {
    async open(kind, id) {
      const host = $('#detail');
      host.classList.remove('hidden');
      host.innerHTML = `<div class="detail-inner"><div class="spinner-sm"></div></div>`;
      try {
        if (kind === 'movie') await this.movie(host, id);
        else if (kind === 'series') await this.series(host, id);
      } catch (e) {
        host.innerHTML = `<button class="detail-close" data-close-detail>${ICONS.close}</button><div class="detail-inner">${emptyState('Could not load this title', e.message || '')}</div>`;
      }
    },
    close() { const h = $('#detail'); h.classList.add('hidden'); h.innerHTML = ''; },
    async movie(host, id) {
      const info = await API.vodInfo(id);
      const item = Object.assign({ kind: 'movie', id: String(id) }, info);
      const prog = App.getProgress('movie:' + id);
      host.innerHTML = `
        <button class="detail-close" data-close-detail>${ICONS.close}</button>
        <div class="detail-bg">${(info.backdrop || info.art) ? `<img src="${esc(info.backdrop || info.art)}" alt="" onerror="this.remove()">` : ''}</div>
        <div class="detail-inner"><div class="detail-main">
          <div class="detail-poster">${artInner(item)}</div>
          <div class="detail-body">
            <h1>${esc(info.name)}</h1>
            <div class="detail-meta">
              ${info.released ? `<span>${esc(String(info.released).slice(0, 4))}</span><i></i>` : ''}
              ${info.duration ? `<span>${esc(info.duration)}</span><i></i>` : ''}
              ${info.genre ? `<span>${esc(info.genre)}</span><i></i>` : ''}
              ${info.rating ? `<span class="chip">${esc(String(info.rating))} rating</span>` : ''}
            </div>
            <div class="cta">
              <button class="btn btn-primary" data-play="movie" data-id="${esc(id)}">${ICONS.play}<span style="width:8px"></span>${prog ? 'Resume' : 'Play'}</button>
              <button class="btn btn-ghost" data-fav="movie" data-id="${esc(id)}">${ICONS.heart}<span style="width:6px"></span>${App.isFav(item) ? 'In my list' : 'My list'}</button>
            </div>
            ${prog && prog.dur ? `<div class="meta" style="margin-top:10px;color:var(--dim)">${fmtDur(prog.pos)} of ${fmtDur(prog.dur)} watched</div>` : ''}
            ${info.plot ? `<p class="detail-plot">${esc(info.plot)}</p>` : ''}
            <div class="detail-facts">
              ${info.director ? `<div><b>Director</b> ${esc(info.director)}</div>` : ''}
              ${info.cast ? `<div><b>Cast</b> ${esc(info.cast)}</div>` : ''}
            </div>
          </div>
        </div></div>`;
    },
    async series(host, id) {
      const info = await API.seriesInfo(id);
      const item = Object.assign({ kind: 'series', id: String(id) }, info);
      const seasons = info.seasons || [];
      const first = seasons[0] || { episodes: [] };
      host.innerHTML = `
        <button class="detail-close" data-close-detail>${ICONS.close}</button>
        <div class="detail-bg">${(info.backdrop || info.art) ? `<img src="${esc(info.backdrop || info.art)}" alt="" onerror="this.remove()">` : ''}</div>
        <div class="detail-inner"><div class="detail-main">
          <div class="detail-poster">${artInner(item)}</div>
          <div class="detail-body">
            <h1>${esc(info.name)}</h1>
            <div class="detail-meta">
              ${info.released ? `<span>${esc(String(info.released).slice(0, 4))}</span><i></i>` : ''}
              <span>${seasons.length} season${seasons.length === 1 ? '' : 's'}</span><i></i>
              ${info.genre ? `<span>${esc(info.genre)}</span>` : ''}
              ${info.rating ? `<span class="chip">${esc(String(info.rating))} rating</span>` : ''}
            </div>
            <div class="cta">
              ${first.episodes.length ? `<button class="btn btn-primary" data-play="episode" data-id="${esc(first.episodes[0].id)}" data-season="${first.number}" data-series="${esc(id)}">${ICONS.play}<span style="width:8px"></span>Play S${first.number} E${first.episodes[0].num}</button>` : ''}
              <button class="btn btn-ghost" data-fav="series" data-id="${esc(id)}">${ICONS.heart}<span style="width:6px"></span>${App.isFav(item) ? 'In my list' : 'My list'}</button>
            </div>
            ${info.plot ? `<p class="detail-plot">${esc(info.plot)}</p>` : ''}
            <div class="detail-facts">${info.cast ? `<div><b>Cast</b> ${esc(info.cast)}</div>` : ''}${info.director ? `<div><b>Director</b> ${esc(info.director)}</div>` : ''}</div>
            <div class="episodes">
              <div class="season-tabs">${seasons.map((s, i) => `<button class="chip-btn ${i === 0 ? 'on' : ''}" data-season="${esc(String(s.number))}">Season ${esc(String(s.number))}</button>`).join('')}</div>
              <div id="ep-list">${episodesHtml(first, info.name)}</div>
            </div>
          </div>
        </div></div>`;
      host._seasons = seasons; host._series = info;
      $$('[data-season]', host).filter(b => b.classList.contains('chip-btn')).forEach(b => b.addEventListener('click', () => {
        $$('.season-tabs .chip-btn', host).forEach(x => x.classList.remove('on'));
        b.classList.add('on');
        const s = seasons.find(x => String(x.number) === b.dataset.season);
        $('#ep-list', host).innerHTML = episodesHtml(s || { episodes: [] }, info.name);
      }));
    }
  };
  function episodesHtml(season, seriesName) {
    if (!season || !season.episodes || !season.episodes.length) return emptyState('No episodes', 'Your provider did not return episode data for this season.');
    return season.episodes.map(e => `
      <div class="ep" data-play="episode" data-id="${esc(e.id)}" data-season="${esc(String(e.season))}" data-ep="${esc(String(e.num))}" data-name="${esc(e.name)}" data-series="${esc(seriesName || '')}">
        <div class="ep-thumb">${e.art ? `<img src="${esc(e.art)}" alt="" onerror="this.style.display='none'">` : ''}<div class="ep-num">${ICONS.play}</div></div>
        <div class="ep-info"><b>${esc(String(e.num) + '. ' + e.name)}</b><span>${esc(e.plot || '')}</span></div>
        <div class="ep-dur">${esc(e.duration || '')}</div>
      </div>`).join('');
  }

  window.Views = { Connect, Detail, home, live, movies, series, search, favs, settings, bindEpgFor, renderGrid, listScreen };
})();
