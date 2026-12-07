'use strict';
/* Nova - screens. */
(function () {
  const { $, $$, esc, fmtClock, fmtDur, fmtLeft, isFinished, fmtRuntime, initials, dayLabel, ICONS, App, posterCard, channelCard, artInner, skelRow, emptyState } = UI;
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
          <button class="ctl icon" data-win="min" title="Minimise"><span class="ct"><svg viewBox="0 0 12 12"><path d="M2 6h8"/></svg></span></button>
          <button class="ctl icon" data-win="max" title="Maximise"><span class="ct"><svg viewBox="0 0 12 12"><rect x="2.5" y="2.5" width="7" height="7" rx="1"/></svg></span></button>
          <button class="ctl icon close" data-win="close" title="Close"><span class="ct"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></span></button>
        </div>
        <div class="connect-stage">
          <aside class="connect-brand">
            <div class="cb-word">CINEMA</div>
            <p class="cb-lead">Everything your provider carries, in one window. Channels, films and series, with the player built in.</p>
            <ul class="cb-points">
              <li><b>Live TV</b><span>Channels, categories and favourites</span></li>
              <li><b>Films and series</b><span>Your provider's own catalogue, sorted and searchable</span></li>
              <li><b>On this PC</b><span>Your details stay here, encrypted</span></li>
            </ul>
          </aside>
          <div class="connect-card">
            <div class="wordmark">CINEMA</div>
            <h2>Connect your provider</h2>
            <p class="lead">Enter the Xtream Codes details from your IPTV provider. They stay on this PC, encrypted, and are only ever sent to your provider's own server.</p>
            <div class="field"><label>Server address</label><input id="c-server" placeholder="http://example.com:8080" spellcheck="false" autocomplete="off" value="${esc(p.server || '')}"></div>
            <div class="field"><label>Username</label><input id="c-user" placeholder="Your username" spellcheck="false" autocomplete="off" value="${esc(p.username || '')}"></div>
            <div class="field"><label>Password</label><input id="c-pass" type="password" placeholder="Your password" autocomplete="off"></div>
            <button class="btn ctl pri" id="c-go"><span class="ct"><span class="lbl">Connect</span></span></button>
            <div class="connect-err" id="c-err"></div>
            <div class="connect-diag" id="c-diag"></div>
            <div class="connect-foot">Cinema never sends your details anywhere else.<br>You can sign out at any time from Settings.</div>
          </div>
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
          else {
            err.textContent = (r && r.error) || 'The provider refused those details.';
            const box = $('#c-diag');
            if (box && r && r.diag) {
              box.innerHTML = diagHtml(r.diag);
              const copy = document.createElement('button');
              copy.className = 'btn btn-ghost';
              copy.textContent = 'Copy report';
              copy.style.marginTop = '10px';
              copy.addEventListener('click', async () => {
                await API.copy(diagText(r.diag));
                copy.textContent = 'Copied';
                setTimeout(() => { copy.textContent = 'Copy report'; }, 1600);
              });
              box.appendChild(copy);
            }
          }
        } catch (e) {
          err.textContent = e.message || 'Could not reach that server.';
        }
        btn.disabled = false; btn.textContent = 'Connect';
      };
      $('#c-go').addEventListener('click', go);
      wrap.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      /* No per-button binding here: the document-level handler in app.js owns
         every [data-win] click. Binding both fired win:action twice per press,
         so the window maximised and immediately restored and the control read
         as dead on the connect screen. */
      setTimeout(() => { const f = $('#c-server'); if (!f.value) f.focus(); else $('#c-pass').focus(); }, 120);
    },
    hide() { const c = $('#connect'); if (c) c.remove(); }
  };

  /* An empty screen has two very different causes and the old copy blamed the
     wrong one. A failed sync says what failed; only a successful, parseable,
     genuinely empty answer is called empty. */
  function emptyCopy() {
    const m = App.meta || {};
    const counts = m.counts || {};
    const n = (counts.vod || 0) + (counts.series || 0) + (counts.live || 0);
    if (n > 0) return '';
    const failed = !!m.error || (m.complete && (m.complete.vod === false || m.complete.live === false || m.complete.series === false));
    const never = !m.syncedAt && !m.error;
    if (failed) {
      let why = String(m.error || '').replace(/^\w+:\s*/, '');
      if (/empty list/i.test(why)) why = 'The login worked, but every list came back empty.';
      else if (why) why = why.replace(/[.\s]*$/, '.');
      return `<div class="empty empty-page"><h3>Your provider did not send a library</h3>
        <p>${esc(why || 'The last refresh did not finish.')} The diagnostics show the exact reply, which is what your provider will ask for.</p>
        <button class="btn ctl ghost" id="h-diag"><span class="ct"><span class="lbl">Open connection diagnostics</span></span></button></div>`;
    }
    if (never) {
      return `<div class="empty empty-page"><h3>No library yet</h3>
        <p>The catalogue has not been downloaded on this PC.</p>
        <button class="btn ctl ghost" id="h-diag"><span class="ct"><span class="lbl">Check the connection</span></span></button></div>`;
    }
    return `<div class="empty empty-page"><h3>Your provider sent an empty library</h3>
      <p>The login worked and every list came back empty, so the account has no films, series or channels on it.</p>
      <button class="btn ctl ghost" id="h-diag"><span class="ct"><span class="lbl">Show what the server answered</span></span></button></div>`;
  }

  /* Plain-text version of a diagnostics run: what the user pastes to their
     provider. No password ever reaches it. */
  function diagText(r) {
    const L = [];
    L.push('Cinema connection diagnostics');
    L.push(new Date().toLocaleString());
    L.push('');
    (r.notes || []).forEach((n) => L.push(n.label + ': ' + n.value));
    L.push('');
    L.push('Verdict: ' + (r.verdict || r.error || ''));
    (r.calls || []).forEach((c) => {
      L.push('');
      L.push('--- ' + c.label);
      L.push('URL: ' + c.url);
      L.push('Status: ' + c.status + '   Type: ' + (c.type || 'none') + '   Bytes: ' + c.bytes + (c.gzip ? ' (gzip)' : '') + '   Items: ' + (c.items == null ? 'n/a' : c.items) + '   ' + c.ms + ' ms');
      if (c.keys) L.push('Top-level keys: ' + c.keys.join(', '));
      if (c.error) L.push('Error: ' + c.error);
      if (c.head) L.push('Body starts: ' + String(c.head).replace(/\s+/g, ' '));
    });
    return L.join('\n');
  }
  function diagHtml(r) {
    if (!r || !r.ok) return `<div class="diag-verdict bad">${esc((r && r.error) || 'Diagnostics could not run')}</div>`;
    const notes = (r.notes || []).map((n) => `<div class="diag-line"><span>${esc(n.label)}</span><b>${esc(n.value)}</b></div>`).join('');
    const rows = (r.calls || []).map((c) => `
      <div class="diag-row">
        <div class="diag-rowhead"><b>${esc(c.label)}</b><span class="diag-tag ${c.error ? 'bad' : 'good'}">${esc(c.error || ('HTTP ' + c.status))}</span></div>
        <div class="diag-line"><span>Address</span><code>${esc(c.url)}</code></div>
        <div class="diag-line"><span>Answer</span><b>HTTP ${esc(String(c.status))} · ${esc(c.type || 'no content type')}</b></div>
        <div class="diag-line"><span>Size</span><b>${esc(Number(c.bytes).toLocaleString())} bytes${c.gzip ? ', gzipped' : ''}</b></div>
        <div class="diag-line"><span>Items</span><b>${c.items == null ? 'not a list' : esc(String(c.items))}</b></div>
        ${c.keys ? `<div class="diag-line"><span>Keys</span><b>${esc(c.keys.join(', '))}</b></div>` : ''}
        ${c.head ? `<pre class="diag-pre">${esc(String(c.head).replace(/\s+/g, ' '))}</pre>` : ''}
      </div>`).join('');
    return `<div class="diag-verdict">${esc(r.verdict || '')}</div>${notes ? `<div class="diag-notes">${notes}</div>` : ''}${rows}`;
  }

  /* ---------------- home ---------------- */
  async function home() {
    const v = view('home');
    /* A repaint replaces the very card a hover panel was describing. */
    v.innerHTML = `<div class="hero" id="hero"><div class="hero-body"><div class="eyebrow">Loading your library</div></div></div>
      <div id="h-shelves">${skelRow(6)}</div>`;
    /* Draw from the catalogue on disk the moment there is one; only wait on
       the provider when this is the very first run. */
    const cached = App.home && (App.home.trending || App.home.series);
    if (!App.ready.vod && !cached) await App.ensure('vod');
    const full = App.ready.vod;
    const vod = full ? App.data.vod : (App.home ? App.home.trending || [] : []);
    const series = full ? App.data.series : (App.home ? App.home.series || [] : []);
    /* Picking the billboard scans the catalogue, so it happens after the
       shelves are drawn rather than in front of them. */
    const pickFeatured = () => (full ? featuredFor() : ((App.home && App.home.featured) || []));
    /* The billboard's first choice comes from TMDB's top-rated charts, looked up
       in his own catalogue. Asked for here, before the shelves are built, so a
       warm answer is already in hand when the hero paints; it never blocks a
       shelf and it never blocks the first hero paint either - the chart takes
       the billboard only if the billboard has not moved on. */
    const chartsP = (window.API && API.heroCharts) ? API.heroCharts().catch(() => null) : Promise.resolve(null);
    /* The billboard paints its own text and art synchronously; only the extra
       detail call behind it is slow. Not waiting for that call means the first
       shelf is drawn as soon as the catalogue is in memory instead of after a
       per-title round trip, which on a slow machine is the difference between
       seeing rows in the first second and watching a skeleton. */
    /* The billboard is filled after the first shelf is on screen, not before:
       its text and art are synchronous but they still cost a few hundred
       milliseconds on a slow machine, and a row of real posters matters more
       than a hero that arrives 300 ms sooner. */
    let featured = [];
    const fillHeroNow = () => {
      featured = pickFeatured();
      API.bootMark && API.bootMark('home-featured');
      if (featured.length) fillHero(v, featured[0]);
      else { const h = $('#hero', v); if (h) h.remove(); }
      Billboard.init($('#hero', v), featured);
      /* The chart arrives after the first paint and takes the billboard only
         while it is still on the title the fallback chose: a billboard that has
         already rotated, or a hero the viewer has opened, is left alone. */
      chartsP.then((charts) => {
        if (!window.HeroPick) return;
        /* A pick made before the catalogue is in memory is not a fact: it would
           report "nothing on the charts is in your library" while the library
           is still loading. The next render, with the catalogue in hand, makes
           the real decision. */
        if (!full) return;
        const key = catalogueKey() + '|' + ((charts && charts.fetchedAt) || 0);
        let res;
        if (chartCache.key === key) res = chartCache.res;
        else { res = HeroPick.choose(charts, App.data.vod, App.data.series); chartCache = { key, res }; }
        reportHero(res);
        if (!res || !res.ok || !res.item) return;
        const hero = $('#hero', v);
        if (!hero || !hero.isConnected) return;
        if (Billboard.idx !== 0) return;
        if (hero.dataset.heroId && featured[0] && hero.dataset.heroId !== String(featured[0].id)) return;
        chartHero = { id: String(res.item.id), vote: res.chart.vote_average, rank: res.chart.rank, title: res.chart.title, score: res.score };
        featured = [res.item].concat(featured.filter((x) => String(x.id) !== String(res.item.id)));
        Billboard.items = featured;
        Billboard.idx = 0;
        fillHero(v, res.item);
      });
    };

    API.bootMark && API.bootMark('home-t0');
    const shelves = [];
    const cont = continueList();
    API.bootMark && API.bootMark('home-cont');
    if (cont.length) shelves.push(continueShelf(cont));
    /* Top 10 comes from the popularity row: already ranked, already deduped by
       resolved local id, and it never waits on the network. */
    /* Re-project at draw time. The row can land before the catalogue index is
       warm, and a row projected then has no poster to borrow; drawing through
       the projection again costs ten items and guarantees the cards on screen
       carry the same artwork as the grid and the detail sheet. */
    /* The Top 10 is ranked out of the whole catalogue in the main process, which
       costs about a second on a 48,000-title library. It is drawn when it lands
       instead of holding the first paint: the shelves the user can already use
       do not wait on a ranking. */
    const popPromise = (async () => {
      try {
        const pop = App.decoratePopularRow ? App.decoratePopularRow(await App.popularRow()) : await App.popularRow();
        API.bootMark && API.bootMark('home-popular');
        const pool = (pop && pop.items && pop.items.length)
          ? pop.items
          : (full ? vod.slice().sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)) : vod);
        /* Two rankings, one for films and one for series. He had two rows
           labelled Top 10 that were the same list, which is what happens when
           one mixed pool is drawn twice. Each row now ranks its own half. */
        const films = pool.filter((x) => x && x.kind !== 'series');
        const shows = pool.filter((x) => x && x.kind === 'series');
        const out = [];
        /* Ten cards or the row does not deserve the name. The popularity match
           decides the order; his own catalogue fills whatever it did not match,
           because his provider's series names will not match TMDB's either and
           a one-card row is worse than the row he complained about. */
        const filmRow = top10Fill(films, vod);
        const showRow = top10Fill(shows, series);
        if (filmRow.length) out.push(top10Shelf(filmRow, { label: 'Top 10 films', sub: top10Sub(films.length) }));
        if (showRow.length) out.push(top10Shelf(showRow, { label: 'Top 10 series', sub: top10Sub(shows.length) }));
        if (out.length) return out.join('');
        /* One pool only: say what the single row actually is rather than
           printing the same list twice under two headings. */
        return pool.length ? top10Shelf(pool.slice(0, 10), pop) : '';
      } catch (e) { return ''; }
    })();
    API.bootMark && API.bootMark('home-top10sync');
    if (vod.length) shelves.push(shelf('Trending now', (full ? vod.slice().sort((a, b) => (b.added || 0) - (a.added || 0)) : vod).slice(0, 18), 'vod'));
    API.bootMark && API.bootMark('home-trending');
    /* Home is films and shows only. Live TV is its own tab with its own three
       panes; a channel row here was a second way in that also put a channel
       wall in the middle of a poster page. */
    if (series.length) shelves.push(shelf('Series', series.slice(0, 18), 'series'));
    API.bootMark && API.bootMark('home-series');
    if (App.library.favorites.length) shelves.push(shelf('My list', App.library.favorites.map(f => decorate(f)), 'favs'));
    /* Nothing to show means no billboard either: an empty hero is what put a
       blue wash behind the old copy. */
    if (!shelves.length) {
      const h = $('#hero', v);
      if (h) h.remove();
      $('#h-shelves', v).innerHTML = emptyCopy();
      const db = $('#h-diag', v);
      if (db) db.addEventListener('click', () => { App.diagAuto = true; App.setView('settings'); });
      bindEpgFor(v);
      return;
    }
    $('#h-shelves', v).innerHTML = shelves.join('');
    applyPeek($('#h-shelves', v));
    paintRatings(v);
    API.bootMark && API.bootMark('home-shelves');
    if (window.Motion) Motion.firstPaint(v);
    popPromise.then((html) => {
      const cont = $('#h-shelves', v);
      if (!html || !cont || !cont.isConnected) return;
      cont.insertAdjacentHTML('afterbegin', html);
      applyPeek(cont);
      paintRatings(v);
      API.bootMark && API.bootMark('home-top10');
    });
    API.bootMark && API.bootMark('home-inner');
    bindEpgFor(v);
    API.bootMark && API.bootMark('home-epg');
    fillHeroNow();
  }
  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return 'Still up?';
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }
  /* A short rotation of featured titles for the billboard: it plays one, and
     when the trailer ends it moves to the next. */
  /* The billboard rotates through this list, so one title must not enter it
     twice: a film listed under two categories or two qualities is one entry
     here, and a remake (same name, different year) is still two. */
  /* What may stand on the billboard. His server carries dated clips, replays
     and sports summaries that rank as high as films, so a rating bar alone is
     not enough: the title has to be a film or a series, carry artwork, clear
     the bar, and not read as a clip, a replay, a match summary or an episode.
     If nothing clears it, nothing is featured. */
  const FEATURE_JUNK = /\b(highlight(s)?|replay|full match|match|vs\.?|live|episode|ep\.?\s*\d+|season\s*\d+|daily|today|news|round ?up|review|trailer|teaser|sample|test|clip)\b/i;
  const FEATURE_DATED = /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b|\b(19|20)\d{2}[./-]\d{1,2}[./-]\d{1,2}\b/;
  const FEATURE_RATING = 7.5;

  function isFeatureWorthy(m) {
    if (!m || !m.art || !m.name) return false;
    const kind = m.kind || (m.series_id != null ? 'series' : 'movie');
    if (kind !== 'movie' && kind !== 'series') return false;
    if (!(Number(m.rating) >= FEATURE_RATING)) return false;
    const text = [m.name, m.genre, m.plot, m.category_name].filter(Boolean).join(' ');
    if (FEATURE_JUNK.test(text) || FEATURE_DATED.test(text)) return false;
    return true;
  }

  /* Choosing the billboard means normalising the name of every title in the
     catalogue (32k films at his size), which is not work to repeat on each
     render: it runs once per catalogue and is reused, which also stops the
     billboard reshuffling under the viewer. */
  let featuredCache = { key: '', list: [] };
  /* The chart pick, and the title it put on the billboard. The hero has to be
     able to say which of the two paths chose the title on it, because the
     picture cannot: the chart title and the panel title are the same object. */
  let chartHero = null;
  let chartCache = { key: '', res: null };
  function catalogueKey() {
    const vod = App.data.vod || [], series = App.data.series || [];
    const sig = (l) => l.length ? [l.length, l[0] && l[0].id, l[l.length - 1] && l[l.length - 1].id].join(':') : '0';
    return sig(vod) + '|' + sig(series);
  }
  function featuredFor() {
    const key = catalogueKey();
    if (featuredCache.key === key) return featuredCache.list;
    const list = Dedupe.dedupe(pickFeaturedList(App.data.vod, App.data.series));
    featuredCache = { key, list };
    return list;
  }

  function pickFeaturedList(vod, series) {
    const pool = Dedupe.dedupe((vod || []).filter(isFeatureWorthy));
    const out = [];
    for (let i = 0; i < pool.length && out.length < 5; i++) {
      const m = pool[Math.floor(Math.random() * Math.min(pool.length, 20))];
      if (!m) continue;
      out.push(m);
    }
    if (!out.length) { const s0 = Dedupe.dedupe((series || []).filter(isFeatureWorthy))[0]; if (s0) out.push(s0); }
    /* Nothing cleared the bar: feature nothing rather than something weak. */
    return Dedupe.dedupe(out);
  }
  /* One line per home render saying which path chose the title on the hero, so
     the answer is in the app's log rather than inferred from the picture. */
  function reportHero(res) {
    try {
      const line = HeroPick.describe(res);
      if (window.API && API.heroReport) API.heroReport(line);
      else if (window.console) console.log(line);
    } catch (e) {}
  }
  function pickFeatured(vod, series) {
    const pool = (vod || []).filter(m => m.art);
    if (pool.length) return pool[Math.floor(Math.random() * Math.min(pool.length, 12))];
    return (series || [])[0] || (vod || [])[0] || null;
  }
  /* The hero paints from what the list row already carries, then fills in the
     wide backdrop, the plot and the genre when the per-title call answers. It
     used to await that call before painting anything, which put a network round
     trip in front of the first screen. */
  /* The approved billboard sets a colon title as roman + italic gold tail
     ("Dune: Part Two"). A Latin title with a colon gets that split; an Arabic
     title is set as one run, because the tail rule is a Latin convention. */
  function heroTitle(name) {
    const t = String(name || '');
    if (/^[\u0600-\u06FF]/.test(t)) return esc(t);
    const i = t.indexOf(': ');
    if (i < 1) return esc(t);
    return esc(t.slice(0, i + 1)) + ' <em>' + esc(t.slice(i + 2)) + '</em>';
  }
  /* A title logo, drawn only where the design sets the title as display type:
     the billboard and the detail sheet. The text title paints first and is the
     fallback for every case that has no confident match: no key, no year to
     confirm against, no PNG mark in TMDB, a mark that fails to load, or an
     Arabic title (the marks are Latin and the tail rule is Latin too).

     The lookup is per title and cached in the main process, so a shelf that
     repaints does not re-ask. The h1 keeps its own id so a hero that swaps
     while the lookup is in flight cannot paint the wrong mark. */
  function drawLogo(host, item, where) {
    if (!host || !item || !item.name || !window.API || !API.logo) return;
    const id = String(item.id);
    host.dataset.logoFor = id;
    API.logo({ kind: item.kind, name: item.name, released: item.released || item.year || '',
      duration: item.duration, runtime: item.runtime })
      .then((lg) => {
        if (!lg || !lg.url) return;
        if (host.dataset.logoFor !== id || !host.isConnected) return;
        const img = document.createElement('img');
        img.className = 'title-logo ' + (where || '');
        img.src = where === 'sheet' ? (lg.heroUrl || lg.url) : (lg.url || lg.heroUrl);
        img.alt = item.name;
        img.decoding = 'async';
        if (lg.tint === 'foreground') img.dataset.tint = 'fg';
        img.addEventListener('error', () => img.remove(), { once: true });
        img.addEventListener('load', () => {
          /* A mark that would be wider than its column is capped by CSS; a mark
             that arrives taller than the line it replaces is capped here so a
             very square mark cannot push the CTA row down. */
          host.classList.add('has-logo');
        }, { once: true });
        host.replaceChildren(img);
      })
      .catch(() => {});
  }

  function paintHero(v, item, info) {
    let art = $('.hero-art', v);
    if (!art) { art = document.createElement('div'); art.className = 'hero-art'; v.querySelector('.hero').prepend(art); }
    const backdrop = (info && (info.backdrop || info.art)) || item.backdrop || item.art || '';
    const plot = (info && info.plot) || item.plot || '';
    /* The row carries a runtime and the detail call usually repeats it; taking
       the row's as well means the facts rail has something true to draw on the
       first paint, before the per-title call answers. */
    const duration = (info && info.duration) || item.duration || '';
    const genres = (info && info.genre) || item.genre || '';
    const hasBackdrop = !!(item.backdrop || (info && info.backdrop));
    /* The arch's matte is a real element: the approved hero clips the still
       inside a 2px rim, so the image sits in .matte, not straight in the frame. */
    const demoteIfPortrait = (node) => {
      if (!node || !node.naturalWidth) return;
      if (node.naturalHeight > node.naturalWidth * 1.05) { node.className = 'portrait-fit'; node.dataset.portrait = '1'; }
    };
    /* A picture that will not load must not leave the billboard as text on an
       empty frame. A provider backdrop that 404s falls back to the poster, a
       poster that 404s falls back to the frame's own wash, and art that is
       absent or empty starts on that wash - so all three cases end on a
       picture, never on a black box with a title on it. */
    const posterArt = (info && info.art) || item.art || '';
    const chain = [backdrop];
    if (posterArt && posterArt !== backdrop) chain.push(posterArt);
    const urls = chain.filter(Boolean);
    let heroImg = null;
    if (urls.length) {
      art.innerHTML = '<div class="matte"><img alt=""></div>';
      art.classList.remove('no-art');
      heroImg = art.querySelector('img');
      let at = 0;
      const tryNext = () => {
        if (at >= urls.length) { if (heroImg) heroImg.remove(); art.classList.add('no-art'); return; }
        const url = urls[at++];
        heroImg.onerror = tryNext;
        heroImg.onload = () => {
          art.classList.remove('no-art');
          /* A poster standing in for wide art is a wash, whichever field it
             came out of, including when it is the fallback for a broken one. */
          if (!hasBackdrop || url !== backdrop) heroImg.classList.add('portrait-fit');
          demoteIfPortrait(heroImg);
        };
        heroImg.src = url;
      };
      tryNext();
    } else {
      art.innerHTML = '';
      art.classList.add('no-art');
    }
    /* No wide art from the provider means the poster is standing in for one.
       Stretched across a 1900px hero a poster is what "blurry billboard" looks
       like, so it is used only as a soft wash underneath, and a real backdrop
       is fetched from TMDB at its original size and swapped in when it lands. */
    /* The provider's backdrop field is not always wide art: many panels put the
       poster path in it. Judging the image by its own shape is the only check
       that survives that, so a portrait "backdrop" is demoted to the wash and
       a real wide frame is fetched for the hero. */
    const firstImg = art.querySelector('img');
    if (firstImg && firstImg.complete && firstImg.naturalWidth) demoteIfPortrait(firstImg);
    if ((!hasBackdrop || (firstImg && firstImg.dataset.portrait === '1')) && backdrop && window.API && API.tmdbBackdrop) {
      const wantId = String(item.id);
      /* Only a real release date goes out with this. A catalogue row's `added`
         is the date the panel ingested the file, not the film's release, and
         asking TMDB for a film from that year matched nothing and left the hero
         on its wash. With no release date the lookup is by name, which is how
         lib/related.js resolves a title too. */
      const rel = String(item.released || '');
      const relYear = /^\d{4}/.test(rel) ? rel.slice(0, 4) : '';
      API.tmdbBackdrop({ kind: item.kind, name: item.name, released: relYear })
        .then((wide) => {
          if (!wide) return;
          const now = $('.hero-art', v);
          if (!now || v.querySelector('.hero') && v.querySelector('.hero').dataset.heroId && v.querySelector('.hero').dataset.heroId !== wantId) return;
          const img = now.querySelector('img');
          if (img) {
            /* If the wide frame itself will not load, the art that was already
               standing there comes back rather than being lost to a 404. */
            const prev = img.getAttribute('src') || '';
            img.className = '';
            img.onerror = () => {
              if (prev) { img.onerror = null; img.src = prev; }
              else { img.remove(); now.classList.add('no-art'); }
            };
            img.src = wide;
          }
          else now.insertAdjacentHTML('afterbegin', `<img src="${esc(wide)}" alt="" onerror="this.remove()">`);
        })
        .catch(() => {});
    }
    const meta = [];
    /* The rating is IMDb's, from the same page read that produced the trailer:
       not the provider's number, and not TMDB's. It joins the row only once
       that read has answered, and it joins it last, because the row is nowrap
       and a chip that arrives after the first paint must not push the items in
       front of it. One decimal, always, so the chip's own width never varies. */
    const imdbNow = imdbKnown.get(String(item.id));
    const year = item.released ? String(item.released).slice(0, 4) : '';
    if (year) meta.push(`<span>${esc(year)}</span>`);
    const durTxt = fmtRuntime(duration); if (durTxt) meta.push(`<span>${esc(durTxt)}</span>`);
    if (genres) meta.push(`<span>${esc(String(genres).split(',')[0])}</span>`);
    meta.push('<span class="chip">HD</span>');
    /* The chart's own rating, when the chart is what put this title here. The
       row's number belongs to the provider and the IMDb chip arrives later, so
       this is the one figure that says "this is the film TMDB ranks here". */
    if (chartHero && chartHero.id === String(item.id) && chartHero.vote) {
      meta.push(`<span class="hero-score tmdb-hero">TMDB ${Number(chartHero.vote).toFixed(1)}</span>`);
    }
    if (imdbNow != null) meta.push(`<span class="hero-score imdb-hero">IMDb ${imdbNow.toFixed(1)}</span>`);
    /* The approved block is a label with a rule running to the copy column's
       right edge, then the meta row, its own hairline, the description and the
       button row. The classes here are the app's; hero-nocturne.css maps the
       approved selectors onto them. */
    $('.hero-body', v).innerHTML = `
      <div class="eyebrow"><b>${item.kind === 'series' ? 'Series' : 'Featured film'}${genres ? ' · ' + esc(String(genres).split(',')[0]) : ''}</b></div>
      <h1>${heroTitle(item.name)}</h1>
      <div class="meta">${meta.join('<i></i>')}</div>
      <div class="rule"></div>
      ${plot ? `<p class="syn">${esc(plot)}</p>` : ''}
      <div class="cta">
        <button class="btn ctl pri" data-open="${esc(item.kind)}" data-id="${esc(item.id)}"><span class="ct">${ICONS.play}<span class="lbl">Play</span></span></button>
        <button class="btn ctl ghost" data-open-detail="${esc(item.kind)}" data-id="${esc(item.id)}"><span class="ct">${ICONS.info}<span class="lbl">More info</span></span></button>
        <button class="btn ctl icon ghost" data-fav="${esc(item.kind)}" data-id="${esc(item.id)}" title="My list"><span class="ct">${ICONS.heart}</span></button>
      </div>`;
    drawLogo($('.hero-body h1', v), item, 'hero');
    const hero = v.querySelector('.hero');
    if (hero && window.markDir) window.markDir(hero);
    /* Which path chose this title, on the element itself. A repaint re-decides
       it, so a billboard that has rotated away from the chart title stops
       claiming the chart chose it. */
    if (hero) {
      const onChart = !!(chartHero && chartHero.id === String(item.id));
      hero.dataset.heroSource = onChart ? 'chart' : 'featured';
      if (onChart) {
        hero.dataset.heroChart = String(chartHero.title || '');
        hero.dataset.heroChartRank = String(chartHero.rank == null ? '' : chartHero.rank);
        hero.dataset.heroScore = String(chartHero.score == null ? '' : chartHero.score);
      } else {
        delete hero.dataset.heroChart;
        delete hero.dataset.heroChartRank;
        delete hero.dataset.heroScore;
      }
    }
    /* The facts rail under the copy: only what is true for this title. The
       director comes from the per-title detail call, the runtime from the row,
       and the score from the same IMDb read the meta row uses. Audio and
       subtitles are stream-level facts that only exist once a stream opens, so
       the rail does not claim them. */
    if (hero) {
      const facts = [];
      const director = String((info && info.director) || '').trim();
      if (director) facts.push(`<div class="fact"><b>Director</b><span>${esc(director)}</span></div>`);
      if (durTxt) facts.push(`<div class="fact"><b>Runtime</b><span>${esc(durTxt)}</span></div>`);
      if (imdbNow != null) facts.push(`<div class="score"><em>IMDb</em><b>${imdbNow.toFixed(1)}</b></div>`);
      /* One rail, or none. A hero swap can leave a second one behind, and an
         empty rail is a light glass bar with nothing in it sitting over the
         art, which is exactly what a broken billboard looks like. */
      const rails = [...hero.querySelectorAll(':scope > .rail')];
      const body = hero.querySelector('.hero-body');
      if (facts.length && body) {
        const rail = rails.shift() || document.createElement('div');
        rail.className = 'rail';
        rail.innerHTML = facts.join('');
        if (!rail.isConnected) body.after(rail);
      }
      rails.forEach((r) => r.remove());
      if (!facts.length && body) {
        const only = hero.querySelector(':scope > .rail');
        if (only) only.remove();
      }
    }
  }
  async function fillHero(v, item) {
    const hero = v.querySelector('.hero');
    /* A billboard that changes title crossfades: the still over 700ms inout and
       the copy out, swapped and back on the timings in the motion spec. The
       first paint of a hero is not a swap. */
    const changing = !!(hero && hero.dataset.heroId && hero.dataset.heroId !== String(item.id) && window.Motion);
    if (hero) hero.dataset.heroId = String(item.id);
    if (changing) Motion.heroSwap(hero, () => paintHero(v, item, null));
    else paintHero(v, item, null);
    /* Off the critical path: the number lands later and paints itself. */
    requestHeroRating(item);
    if (item.kind !== 'movie') return;
    try {
      const info = await API.vodInfo(item.id);
      const now = v.querySelector('.hero');
      /* Only paint the answer if this title is still the one on the hero. */
      if (info && now && now.isConnected && now.dataset.heroId === String(item.id)) paintHero(v, item, info);
    } catch (e) {}
  }
  /* ---------------- IMDb ratings ----------------
     One source for the hero and the shelves. The hero's number is asked for by
     title and written into the row the hero already has rather than repainting
     the hero around it; the shelves ask once per shelf. A title that cannot be
     placed keeps a blank caption, because a wrong number is worse than none. */
  /* The featured block's rating, per title, as it arrives: the billboard asks
     for one title's trailer and the hero may have moved on by the time the page
     read answers, so the number is kept against the title it belongs to and
     painted only onto the title the hero is actually showing. */
  const imdbKnown = new Map();

  /* The hero's number, by title. Asked after the billboard is painted and never
     awaited, so nothing about it can delay the shelves. */
  async function requestHeroRating(item) {
    if (!item || !window.API || typeof API.ratingsFeatured !== 'function') return;
    let r = null;
    try {
      r = await API.ratingsFeatured({
        tconst: item.tconst || item.imdbId || '',
        name: item.name || '',
        year: Number(item.year || item.released || 0) || 0
      });
    } catch (e) { return; }
    if (!r || !r.ok || typeof r.rating !== 'number') return;
    imdbKnown.set(String(item.id), r.rating);
    paintHeroRating(document.querySelector('#view-home .hero'));
  }

  function paintHeroRating(hero) {
    if (!hero) return;
    const id = hero.dataset.heroId;
    if (!id) return;
    const rating = imdbKnown.get(String(id));
    if (typeof rating !== 'number') return;
    const row = hero.querySelector('.meta');
    if (!row) return;
    let chip = row.querySelector('.imdb-hero');
    if (!chip) {
      row.appendChild(document.createElement('i'));
      chip = document.createElement('span');
      chip.className = 'hero-score imdb-hero';
      row.appendChild(chip);
    }
    chip.textContent = 'IMDb ' + rating.toFixed(1);
  }

  async function paintRatings(root) {
    const host = root || document.querySelector('#view-home');
    if (!host || !window.API || typeof API.ratingsLookupMany !== 'function') return;
    /* One batch per shelf, in document order, so the first shelf paints while
       the ones below it are still being asked about. A card already answered
       is skipped, which is what makes the late Top 10 shelf cost nothing for
       the cards the first pass covered. */
    const groups = new Map();
    [].slice.call(host.querySelectorAll('.poster[data-rt-name]'))
      .filter((c) => !c.dataset.rtDone).slice(0, 300)
      .forEach((c) => {
        const key = c.closest('.shelf') || host;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c);
      });
    for (const cards of groups.values()) {
      const items = cards.map((c) => ({
        tconst: c.getAttribute('data-rt-tconst') || '',
        name: c.getAttribute('data-rt-name') || '',
        year: Number(c.getAttribute('data-rt-year')) || 0
      }));
      cards.forEach((c) => { c.dataset.rtDone = '1'; });
      let out = [];
      try { out = await API.ratingsLookupMany(items) || []; } catch (e) { continue; }
      out.forEach((r, i) => {
        if (!r || !r.ok || typeof r.rating !== 'number') return;
        const cap = cards[i] && cards[i].querySelector('.poster-cap span');
        if (!cap || cap.querySelector('.imdb')) return;
        const chip = document.createElement('em');
        chip.className = 'imdb';
        chip.textContent = 'IMDb ' + r.rating.toFixed(1);
        if (cap.textContent.trim()) cap.appendChild(document.createTextNode(' · '));
        cap.appendChild(chip);
      });
    }
  }

  /* ---------------- billboard ---------------- */
  /* Plays the featured title's trailer muted, rotates to the next featured
     title when it ends, and tears the video down the moment the hero leaves the
     screen or the user goes elsewhere. Nothing loads until the hero is visible. */
  const Billboard = {
    hero: null, items: [], idx: 0, io: null, timer: null, token: 0, visible: false, started: false,
    init(hero, items) {
      this.stop();
      this.hero = hero || null;
      this.items = items && items.length ? items : this.items;
      if (this.hero && !this.hero.querySelector('.hero-audio')) {
        const b = document.createElement('button');
        b.className = 'hero-audio';
        b.type = 'button';
        b.setAttribute('aria-label', 'Sound');
        b.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          Trailer.setUnmuted(!Trailer.unmuted());
          this.paintAudio();
        });
        this.hero.appendChild(b);
        this.audioBtn = b;
        this.paintAudio();
      }
      if (!this.hero || !this.items.length) return;
      if (typeof IntersectionObserver === 'undefined') return;
      this.io = new IntersectionObserver((entries) => {
        const vis = entries.some(e => e.isIntersecting);
        this.visible = vis;
        if (vis) this.kick(); else this.pause();
      }, { threshold: 0.3 });
      this.io.observe(this.hero);
    },
    kick() {
      if (this.started || !this.visible || !this.hero) return;
      this.started = true;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.play(), 1400);
    },
    pause() {
      clearTimeout(this.timer);
      this.timer = null;
      this.started = false;
      this.token++;
      if (window.Trailer) Trailer.stop();
      this.hideAudio();
    },
    paintAudio() {
      const b = this.audioBtn || (this.hero && this.hero.querySelector('.hero-audio'));
      if (!b) return;
      const on = Trailer.unmuted();
      b.classList.toggle('on', on);
      b.innerHTML = (on ? ICONS.vol : ICONS.mute) + '<span>' + (on ? 'Sound on' : 'Muted') + '</span>';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    },
    showAudio() {
      const b = this.audioBtn || (this.hero && this.hero.querySelector('.hero-audio'));
      if (!b) return;
      this.paintAudio();
      b.classList.add('show');
    },
    hideAudio() {
      const b = this.audioBtn || (this.hero && this.hero.querySelector('.hero-audio'));
      if (b) b.classList.remove('show');
    },
    resume() { if (this.hero && this.visible && !this.started) this.kick(); },
    async play() {
      const item = this.items[this.idx];
      if (!item || !this.hero || !this.visible) return;
      if (window.P && P.open) return;
      const tok = ++this.token;
      const art = $('.hero-art', this.hero) || this.hero;
      /* The billboard is a still. It used to play the title's trailer here, so
         the app opened on a video and the hero read as a player rather than a
         billboard. The still is the title's own art, cropped by the stylesheet;
         the featured titles still take turns on the clock the trailer used to
         provide, so nothing else about the hero changes. */
      art.classList.remove('has-video');
      art.classList.add('kenburns');
      this.hideAudio();
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { if (tok === this.token) this.next(); }, 12000);
    },
    async next() {
      if (!this.hero || !this.items.length) return;
      this.idx = (this.idx + 1) % this.items.length;
      const item = this.items[this.idx];
      await fillHero(this.hero, item);
      this.started = false;
      this.play();
    },
    stop() {
      clearTimeout(this.timer);
      this.timer = null;
      this.started = false;
      this.visible = false;
      this.token++;
      if (this.io) { this.io.disconnect(); this.io = null; }
      if (window.Trailer) Trailer.stop();
      this.hideAudio();
      this.hero = null;
      this.audioBtn = null;
    }
  };

  function continueList() {
    const out = [];
    const seen = new Set();
    for (const key of Object.keys(App.library.progress || {})) {
      const [kind, id] = key.split(':');
      if (kind === 'live') continue;
      const prog = App.library.progress[key];
      if (!prog || !prog.dur || prog.pos >= prog.dur - 20) continue;
      const item = App.lookup(kind, id);
      if (!item) continue;
      seen.add(key);
      out.push({ item, prog });
      if (out.length >= 8) break;
    }
    for (const r of App.library.recent || []) {
      if (out.length >= 8) break;
      const key = r.kind + ':' + r.id;
      if (seen.has(key) || r.kind === 'live') continue;
      const item = decorate(r);
      if (!item || !item.name) continue;
      seen.add(key);
      out.push({ item, prog: App.getProgress(key) || null });
    }
    return out;
  }
  /* A row that runs to the edge has to show that it does. The cards' own width
     is the only lever that holds at every window width, so each row solves for
     it from its own measured width: at least PEEK px of the next card shows
     whenever there is a next card, and a row whose cards all fit is left
     exactly as it is. lib/peek.js owns the arithmetic. */
  const PEEK = 40;
  function applyPeek(host) {
    if (!host || !window.Peek) return 0;
    let n = 0;
    [...host.querySelectorAll('section.shelf > .row')].forEach((row) => {
      /* Only the poster shelves take a solved width. The Top 10 card is a
         numeral gutter plus its art, so a 40px peek of one shows the empty
         gutter and nothing else, and a peek big enough to show the art cuts the
         next numeral in half. That row keeps its own 292px card. The live
         channel row sets its width inline. */
      const cards = [...row.children].filter((c) => c.classList && c.classList.contains('poster'));
      if (!cards.length) return;
      const w = row.getBoundingClientRect().width;
      if (!(w > 0)) return;
      const cs = getComputedStyle(row);
      const gap = parseFloat(cs.columnGap || cs.gap) || 17;
      /* --poster-w is a clamp() in the restyle, so its computed value is a
         token rather than pixels: measure a throwaway card instead. */
      const probe = document.createElement('div');
      probe.style.cssText = 'width:var(--poster-w);flex:0 0 auto;height:0;padding:0;margin:0;border:0';
      row.appendChild(probe);
      const base = probe.getBoundingClientRect().width || 172;
      probe.remove();
      const f = Peek.fit(w, gap, base, PEEK, cards.length);
      if (f.changed) row.style.setProperty('--row-card', f.card.toFixed(3) + 'px');
      else row.style.removeProperty('--row-card');
      n++;
    });
    return n;
  }
  /* A width change re-solves every row on the page he is looking at. */
  let peekTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      const v = document.getElementById('view-home');
      if (v) applyPeek(v);
    }, 120);
  });

  function continueShelf(list) {
    const cards = list.filter(({ prog }) => !(prog && isFinished(prog.pos, prog.dur))).map(({ item, prog }) => {
      const pct = prog && prog.dur ? Math.min(100, (prog.pos / prog.dur) * 100) : 0;
      const left = prog ? fmtLeft(prog.pos, prog.dur) : '';
      return `<article class="cw-tile" data-open="${esc(item.kind)}" data-id="${esc(item.id)}">
        <div class="cw-art">${artInner(item)}${pct ? `<div class="cw-bar"><i style="width:${pct}%"></i></div>` : ''}</div>
        <div class="cw-cap"><b>${esc(item.name)}</b>${left ? `<span>${esc(left)}</span>` : ''}</div>
      </article>`;
    }).join('');
    if (!cards) return '';
    return `<section class="shelf"><div class="shelf-head"><h2>Continue watching</h2><span class="more">${esc(App.user ? App.user.username : '')}</span></div><div class="row">${cards}</div></section>`;
  }
  /* A Top 10 row is ten cards whenever the catalogue has ten of that kind.
     lib/more.js owns the fill so the rule is unit tested. */
  function top10Fill(matched, pool) {
    if (window.More && More.fillRow) return More.fillRow(matched, pool, 10);
    return (matched || []).slice(0, 10);
  }

  /* What the row is actually ranked by, said honestly: popularity only when the
     popularity match filled the row by itself. */
  function top10Sub(matchedCount) {
    if (matchedCount >= 10) return 'Ranked by popularity';
    if (!matchedCount) return 'Ranked by rating';
    return 'Popular, then top rated';
  }

  function top10Shelf(items, meta) {
    const m = meta || {};
    const label = m.label || 'Top 10 on your server';
    const sub = m.sub || 'Ranked by rating';
    const cards = items.slice(0, 10).map((it, i) => `<article class="t10-card" data-open="${esc(it.kind === 'series' ? 'series' : 'movie')}" data-id="${esc(it.id)}">
      <span class="t10-num">${i + 1}</span>
      <div class="t10-body">
        <div class="t10-art">${artInner(it)}</div>
        <div class="t10-cap"><b>${esc(it.name)}</b><span>${esc(it.rating ? String(it.rating) + ' rating' : '')}</span></div>
      </div>
    </article>`).join('');
    return `<section class="shelf"><div class="shelf-head"><h2>${esc(label)}</h2><span class="count">${esc(sub)}</span></div><div class="row t10-row">${cards}</div></section>`;
  }
  function decorate(f) {
    return App.lookup(f.kind, f.id) || f;
  }
  function shelf(title, items, kind) {
    return `<section class="shelf"><div class="shelf-head"><h2>${esc(title)}</h2>${items.length > 6 ? `<button class="shelf-link" data-goto="${kind}"><span class="ct"><span class="lbl">See all</span>${ICONS.chevR}</span></button>` : ''}</div>
      <div class="row">${items.map(i => posterCard(i)).join('')}</div></section>`;
  }

  /* ---------------- the two-pane screen (Movies, Series) ----------------
     Genres down the left, posters filling the rest, no viewer: the spec's
     two-pane layout. The genre column is his own categories in his own order
     with All first and Recently added under it, each row carrying the count it
     holds, which is the number the dropdown could never show. */
  function catCounts(items) {
    const m = new Map();
    for (const i of items) { const k = String(i.catId); m.set(k, (m.get(k) || 0) + 1); }
    return m;
  }
  function paneShell(name, cfg, st) {
    const c = catCounts(st.items);
    const row = (v, label, n) => `<button class="cat-row${String(st.cur || '') === String(v) ? ' on' : ''}" data-cat="${name}:${esc(v)}">${esc(label)}<span class="n">${n.toLocaleString()}</span></button>`;
    const rows = [row('', 'All', st.items.length)]
      .concat(st.recentOn ? [row(RECENT, 'Recently added', st.items.length)] : [])
      .concat(st.cats.map((x) => row(x.id, x.name, c.get(String(x.id)) || 0)));
    const sort = st.isRecent ? 'Newest first' : st.cur ? 'Category' : 'All';
    return `<div class="panes panes-2">
      <aside class="cat-pane">
        <div class="pane-head">Genres <span class="n">${st.cats.length}</span></div>
        <div class="cat-list">${rows.join('')}</div>
      </aside>
      <section class="grid-pane">
        <div class="pane-head-lg"><h1>${esc(cfg.title)}</h1><span class="unit">${st.filtered.length.toLocaleString()} ${st.unit}</span><span class="sort">${sort}</span></div>
        <div id="${name}-body">${st.items.length ? '' : emptyState('Nothing here yet', 'Pick another genre, or your provider has none in this one.')}</div>
      </section>
    </div>`;
  }

  /* ---------------- category list screens ---------------- */
  /* "Recently added" is a sort, not a category: his provider's categories are
     the only categories. A row's own date is `added`. The provider sends no
     `added` for series, so a series row falls back to its own last_modified,
     the date the panel last changed that record - the nearest thing to a date
     that exists for a show. A row with neither sorts last rather than being
     dropped, and the option is not offered at all when no row in the section
     carries a date, because a control that cannot order anything is a lie. */
  const RECENT = '__recent';
  const rowDate = (i) => (Number(i.added) || 0) || (Number(i.lastModified) || 0);
  /* One config per list view, in one place. The panes rework needed the same
     configuration from two callers (the view itself and a category click), and
     two copies had already drifted apart once. */
  const LIST_CFG = {
    movies: { title: 'Movies', cats: 'vodCats', items: 'vod', unit: 'films', panes: true },
    series: { title: 'Series', cats: 'seriesCats', items: 'series', unit: 'shows', panes: true },
    live: { title: 'Live TV', cats: 'liveCats', items: 'live', unit: 'channels', type: 'channel', dropdown: true }
  };
  function listScreen(name, cfg) { listScreenInto(view(name), name, cfg || LIST_CFG[name]); }
  function listScreenInto(v, name, cfg) {
    const cats = App.data[cfg.cats] || [];
    const items = App.data[cfg.items] || [];
    const wantsRecent = cfg.items === 'vod' || cfg.items === 'series';
    const recentOn = wantsRecent && items.some((i) => rowDate(i) > 0);
    const stored = App.filters[name] || '';
    /* A remembered choice this catalogue can no longer answer falls back to All
       rather than to an empty screen. */
    const cur = stored === RECENT && !recentOn ? '' : stored;
    const isRecent = cur === RECENT;
    const filtered = isRecent
      ? items.slice().sort((a, b) => rowDate(b) - rowDate(a))
      : cur ? items.filter(i => String(i.catId) === String(cur)) : items;
    /* Movies and Series carry the provider's categories in one dropdown beside
       the title: his server sends dozens of them, and a chip row of dozens is a
       sideways scroll with no visible end. The list is his own categories, in
       his own order, with All first, and nothing is grouped or renamed.
       Recently added sits under All and above his categories, because it is a
       way to order the whole section, not one of them. */
    const dd = cfg.dropdown ? `<span class="dd cat-dd" data-dd-cat="${name}"></span>` : '';
    const chips = cfg.dropdown ? '' : `<div class="chips"><button class="chip-btn ${cur ? '' : 'on'}" data-cat="${name}:">All</button>${cats.map(c => `<button class="chip-btn ${String(cur) === String(c.id) ? 'on' : ''}" data-cat="${name}:${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
    const unit = filtered.length === 1 ? cfg.unit.replace(/s$/, '') : cfg.unit;
    v.innerHTML = cfg.panes
      ? paneShell(name, cfg, { cats, items, cur, filtered, isRecent, recentOn, unit })
      : `
      <div class="page-head"><div><div class="title-row"><h1>${esc(cfg.title)}</h1>${dd}</div><div class="sub">${filtered.length.toLocaleString()} ${unit}${isRecent ? ', newest first' : cur ? ' in this category' : ' on your server'}</div></div>
      ${cfg.type === 'channel' ? '' : `<div class="seg"><button class="ctl icon on" data-layout="${name}:grid"><span class="ct">${ICONS.grid}</span></button><button class="ctl icon" data-layout="${name}:list"><span class="ct">${ICONS.list}</span></button></div>`}</div>
      ${chips}
      <div id="${name}-body">${items.length ? '' : emptyState('Nothing here yet', 'Pick another category, or your provider has none in this one.')}</div>`;
    renderGrid(name, filtered, cfg);
    /* the category list is his own, in his own order, All first, with the
       8-row cap and the end fades the component already has */
    const ddHost = v.querySelector('.cat-dd');
    if (ddHost && window.DD) {
      DD.mount(ddHost, {
        value: cur || '',
        options: [{ v: '', label: 'All' }]
          .concat(recentOn ? [{ v: RECENT, label: 'Recently added' }] : [])
          .concat(cats.map((c) => ({ v: String(c.id), label: c.name }))),
        onPick: (val) => { App.filters[name] = val; Views.listScreen(name, cfg); }
      });
    }
  }
  /* Grids and the channel wall are windowed: only the rows on screen exist.
     At 32,000 films that is ~30 cards in the document, not 32,000. */
  function debounce(fn, ms) {
    let t = 0;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }
  function renderGrid(name, items, cfg) {
    const host = document.getElementById(name + '-body');
    if (!host) return;
    if (host._vg) { host._vg.destroy(); host._vg = null; }
    if (!items.length) { host.innerHTML = emptyState('Nothing here yet', 'Pick another category, or your provider has none in this one.'); return; }
    const channel = cfg.type === 'channel';
    host.innerHTML = '';
    const vg = Virtual.grid(host, items, channel
      ? { card: (c) => channelCard(c), minW: 228, gapX: 14, gapY: 14, fixedH: 176, ratio: 0, capH: 0,
          afterPaint: debounce(() => bindEpgFor(host), 220) }
      /* the pane grid is the spec's six columns at 1920: 139k, where k is 1.8
         on the big window and 1.0 on the narrow one, so the tile count follows
         the same one variable the pane widths do */
      : { card: (i) => posterCard(i), minW: cfg.panes ? Math.round(122 * (window.innerWidth >= 1440 ? 1.8 : 1)) : 172, gapX: 16, gapY: 22, capH: 46 });
    host._vg = vg;
    host._items = items;
    host._shown = () => vg.shown();
    if (channel) bindEpgFor(host);
  }

  /* ---------------- Live TV: three panes ----------------
     Categories left, the channel list in the middle, the viewer on the right.
     The viewer shows the selected channel's own artwork and its guide data, and
     it expands into the player that already exists rather than starting a
     second stream inside the pane. Guide data is used only where the provider
     sends it: a row with no guide reads an em dash and says "EPG not provided",
     it never invents a programme name. */
  const paneK = () => (window.innerWidth >= 1440 ? 1.8 : 1);
  function chRow(c, n, hasEpg) {
    const art = c.art ? `<img src="${esc(c.art)}" alt="" onerror="this.remove()">` : '';
    return `<button class="ch-row" data-live-sel="${esc(c.id)}">
      <span class="no">${String(n).padStart(2, '0')}</span>
      <span class="tile">${art}<span>${esc(initials(c.name))}</span></span>
      <span class="mid"><span class="nm">${esc(c.name)}</span><span class="now" data-now="${esc(c.id)}">${hasEpg ? '' : 'EPG not provided'}</span></span>
      <span class="right"><span class="time" data-time="${esc(c.id)}">${hasEpg ? '' : '—'}</span><span class="track"><i data-prog="${esc(c.id)}"></i></span><span class="next" data-next="${esc(c.id)}"></span></span>
    </button>`;
  }
  function guideNow(list) {
    const t = Math.floor(Date.now() / 1000);
    const cur = (list || []).find((p) => p.start <= t && p.stop > t) || (list || [])[0] || null;
    const next = cur ? (list || []).find((p) => p.start >= cur.stop) : null;
    const pct = cur ? Math.max(0, Math.min(100, ((t - cur.start) / Math.max(1, cur.stop - cur.start)) * 100)) : 0;
    return { cur, next, pct };
  }
  function viewerHtml(ch, list) {
    const g = guideNow(list);
    const art = ch && ch.art ? `<img src="${esc(ch.art)}" alt="" onerror="this.remove()">` : '';
    const title = g.cur ? (g.cur.title || ch.name) : (ch ? ch.name : 'No channel');
    const time = g.cur ? `${fmtClock(new Date(g.cur.start * 1000))} - ${fmtClock(new Date(g.cur.stop * 1000))}` : '—';
    const id = ch ? esc(ch.id) : '';
    return `<div class="viewer">
        <div class="va">${art}</div><div class="vfade"></div>
        <div class="vtop"><span class="live"><i></i>LIVE</span><button class="expand" data-open="live" data-id="${id}">Expand</button></div>
        <div class="vbottom">
          <div class="vtitle">${esc(ch ? ch.name : '')}${g.cur && g.cur.title ? ' · ' + esc(g.cur.title) : ''}</div>
          <div class="vscrub"><i style="width:${g.pct}%"></i><b style="left:${g.pct}%"></b></div>
          <div class="vctl"><button class="vplay" data-open="live" data-id="${id}" title="Watch live">${ICONS.play}</button>
            <span class="vtime">${time}</span>
            <span class="vicons"><button title="Mute">${ICONS.mute}</button><button title="Expand" data-open="live" data-id="${id}">${ICONS.grid}</button></span></div>
        </div>
      </div>
      <div class="viewer-meta"><h2>${esc(ch ? ch.name : '')}</h2><div class="line">${g.cur ? 'On now' : 'No guide data'}</div></div>
      <div class="nx"><span class="lbl">Now</span><div><div class="t">${esc(g.cur ? (g.cur.title || ch.name) : 'EPG not provided')}</div><div class="w">${time}${g.cur ? ' · ' + esc(ch.name) : ''}</div></div></div>
      <div class="nx"><span class="lbl">Next</span><div><div class="t">${esc(g.next ? (g.next.title || 'No programme data') : '—')}</div><div class="w">${g.next ? fmtClock(new Date(g.next.start * 1000)) + ' - ' + fmtClock(new Date(g.next.stop * 1000)) : ''}</div></div></div>
      <button class="viewer-expand" data-open="live" data-id="${id}">Expand player</button>`;
  }
  async function live() {
    const v = view('live');
    if (!App.data.live.length) {
      v.innerHTML = `<div class="page-head"><div><h1>Live TV</h1><div class="sub">Loading channels...</div></div></div>${skelRow(8)}`;
      await App.ensure('live');
    }
    const cats = App.data.liveCats || [];
    const items = App.data.live || [];
    const cur = App.filters.live || '';
    const filtered = cur ? items.filter((i) => String(i.catId) === String(cur)) : items;
    const counts = catCounts(items);
    const row = (val, label, n) => `<button class="cat-row${String(cur) === String(val) ? ' on' : ''}" data-cat="live:${esc(val)}">${esc(label)}<span class="n">${n.toLocaleString()}</span></button>`;
    const catRows = [row('', 'All channels', items.length)]
      .concat(cats.map((c) => row(c.id, c.name, counts.get(String(c.id)) || 0)));
    const hasEpg = !!App.epgAvailable;
    v.innerHTML = `<div class="panes panes-3">
      <aside class="cat-pane"><div class="pane-head">Categories <span class="n">${cats.length}</span></div><div class="cat-list">${catRows.join('')}</div></aside>
      <section class="list-pane"><div class="pane-head">Channels <span class="n">${filtered.length.toLocaleString()}</span><span class="pill">A&ndash;Z</span></div><div id="live-ch"></div></section>
      <section class="view-pane" id="live-view">${viewerHtml(filtered[0], null)}</section>
    </div>`;
    const host = $('#live-ch', v);
    if (!filtered.length) { host.innerHTML = emptyState('Nothing here yet', 'Pick another category, or your provider has none in this one.'); return; }
    /* one column of full-width rows: the windowed list only draws the rows on
       screen, so a provider with ten thousand channels costs the same as eight */
    /* One number, two consumers: the windowed list's slot height and the row's
       own height, handed to the CSS as a custom property. They were two
       numbers before (58 from here, 52 from a media query) and the slot won,
       so every row sat in a taller slot than it filled. */
    const rowH = Math.round((window.innerWidth <= 1000 ? 46 : 58) * paneK());
    host.style.setProperty('--ch-row-h', rowH + 'px');
    host._vg = Virtual.grid(host, filtered, {
      card: (c) => chRow(c, filtered.indexOf(c) + 1, hasEpg),
      minW: 1e6, gapX: 0, gapY: 0, fixedH: rowH, ratio: 0, capH: 0
    });
    let win = {};
    if (hasEpg) { try { win = (await API.shortEpg(filtered.slice(0, 60).map((c) => c.id))) || {}; } catch (e) { win = {}; } }
    const fill = () => {
      for (const n of $$('[data-time]', host)) {
        const key = n.dataset.time;
        const g = guideNow(win[key]);
        if (g.cur) {
          n.textContent = `${fmtClock(new Date(g.cur.start * 1000))} - ${fmtClock(new Date(g.cur.stop * 1000))}`;
          const nowEl = host.querySelector(`[data-now="${CSS.escape(key)}"]`);
          if (nowEl) nowEl.textContent = g.cur.title || 'No programme data';
          const bar = host.querySelector(`[data-prog="${CSS.escape(key)}"]`);
          if (bar) bar.style.width = g.pct + '%';
          const nx = host.querySelector(`[data-next="${CSS.escape(key)}"]`);
          if (nx && g.next) nx.textContent = `Next ${fmtClock(new Date(g.next.start * 1000))} ${g.next.title || ''}`;
        }
      }
    };
    fill();
    if (filtered[0]) $('#live-view', v).innerHTML = viewerHtml(filtered[0], win[filtered[0].id] || []);
    host.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-live-sel]');
      if (!btn) return;
      for (const r of $$('.ch-row.on', host)) r.classList.remove('on');
      btn.classList.add('on');
      const ch = filtered.find((c) => String(c.id) === String(btn.dataset.liveSel));
      if (ch) $('#live-view', v).innerHTML = viewerHtml(ch, win[ch.id] || []);
    });
    const first = host.querySelector('.ch-row');
    if (first) first.classList.add('on');
  }
  async function movies() {
    const v = view('movies');
    if (!App.data.vod.length) {
      const n = (App.home && App.home.counts && App.home.counts.vod) || 0;
      v.innerHTML = `<div class="page-head"><div><h1>Movies</h1><div class="sub">Loading${n ? ' ' + n.toLocaleString() + ' films' : ''}...</div></div></div>${skelRow(8)}`;
      await App.ensure('vod');
    }
    listScreen('movies');
  }
  async function series() {
    const v = view('series');
    if (!App.data.series.length) {
      v.innerHTML = `<div class="page-head"><div><h1>Series</h1><div class="sub">Loading...</div></div></div>${skelRow(8)}`;
      await App.ensure('series');
    }
    listScreen('series');
  }

  /* ---------------- epg fill ---------------- */
  async function bindEpgFor(root) {
    if (!App.epgAvailable) return;
    const nodes = $$('[data-now]', root || document);
    if (!nodes.length) return;
    /* Only the cards that exist in the document are asked about - with a
       windowed channel wall that is the visible rows, not 10,000 channels. */
    const ids = [...new Set(nodes.map(n => n.dataset.now).filter(Boolean))].slice(0, 48);
    let win = {};
    try { win = await API.shortEpg(ids) || {}; } catch (e) { win = {}; }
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
  let searchSeq = 0;
  async function search(q) {
    const v = view('search');
    const raw = String(q || '').trim();
    if (!raw) { v.innerHTML = emptyState('Search everything', 'Type a film, a show or a channel name in the box above.'); return; }
    const mine = ++searchSeq;
    if (!Search.ready) v.innerHTML = `<div class="page-head"><div><h1>Search</h1><div class="sub">Preparing the index...</div></div></div>`;
    await Search.ensure(App.data);
    const res = await Search.runAsync(raw);
    if (mine !== searchSeq) return;                 /* a newer keystroke won */
    const pick = (r) => ({ kind: r.k, item: (r.k === 'movie' ? App.data.vod : r.k === 'series' ? App.data.series : App.data.live)[r.i], why: r.why });
    const rows = (res.results || []).map(pick).filter((r) => r.item);
    const by = (kind) => rows.filter(r => r.kind === kind);
    const m = by('movie'), s2 = by('series'), l = by('live');
    const total = res.total || 0;
    const card = (r) => r.kind === 'live'
      ? `<div class="srch-live"><div class="why">${esc(r.why)}</div><div style="width:230px">${channelCard(r.item)}</div></div>`
      : posterCard(r.item, { sub: r.why });
    v.innerHTML = `<div class="page-head"><div><h1>Search</h1><div class="sub">${total} result${total === 1 ? '' : 's'} for "${esc(raw)}"${rows.some(r => r.why === 'Close spelling') ? ' · including close spellings' : ''}</div></div></div>
      ${m.length ? `<section class="shelf"><div class="shelf-head"><h2>Movies</h2></div><div class="row">${m.map(card).join('')}</div></section>` : ''}
      ${s2.length ? `<section class="shelf"><div class="shelf-head"><h2>Series</h2></div><div class="row">${s2.map(card).join('')}</div></section>` : ''}
      ${l.length ? `<section class="shelf"><div class="shelf-head"><h2>Channels</h2></div><div class="channels-row">${l.map(card).join('')}</div></section>` : ''}
      ${total ? '' : emptyState('No matches', 'Nothing on your server matches that, even loosely.')}`;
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

  /* Every dropdown in the app is the same component (js/dropdown.js). The hidden
     input keeps the old id and fires a change event, so each setting's existing
     handler keeps working without knowing what drew it. */
  const DD_OPTS = {
    's-format': [['m3u8', 'HLS (.m3u8)'], ['ts', 'MPEG-TS (.ts)']],
    's-subsize': [[80, '80%'], [90, '90%'], [100, '100%'], [115, '115%'], [130, '130%'], [150, '150%']],
    's-autorefresh': [['off', 'Off'], ['12h', 'Every 12 hours'], ['1d', 'Every day'], ['3d', 'Every 3 days']]
  };
  function mountDds(root) {
    if (!window.DD) return;
    (root || document).querySelectorAll('.dd[data-dd]').forEach((h) => {
      if (h.__dd) return;
      const id = h.dataset.dd, input = document.getElementById(id);
      const list = (DD_OPTS[id] || []).map(([v, label]) => ({ v: String(v), label }));
      if (!list.length) return;
      DD.mount(h, {
        value: input ? String(input.value) : list[0].v,
        options: list,
        onPick: (v) => {
          if (!input) return;
          input.value = v;
          const o = list.find((x) => x.v === v);
          input.dataset.text = o ? o.label : v;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });
  }

  /* ---------------- settings ---------------- */
  async function settings() {
    const v = view('settings');
    const info = await API.info().catch(() => ({}));
    const u = App.user || {};
    const st = await API.epgStatus().catch(() => ({}));
    const cat = await API.catalogStatus().catch(() => null);
    const st2 = (cat && cat.meta) || {};
    const libCounts = (st2.counts) || { vod: App.data.vod.length, series: App.data.series.length, live: App.data.live.length };
    const ar = App.settings.autoRefresh || '1d';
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
          <button class="btn ctl ghost" id="s-logout"><span class="ct"><span class="lbl">Sign out</span></span></button>
        </div>
      </div>
      ${App.epgAvailable ? `<div class="set-card">
        <h3>Programme data</h3>
        <p>What is on now and next is asked for per channel as it comes on screen, then kept for five minutes. Nothing is downloaded for channels you never look at.</p>
        <div class="kv"><span>Channels held</span><b>${esc(String(st.channels || 0))}</b></div>
        <div style="display:flex;gap:8px;margin-top:14px"><button class="btn ctl ghost" id="s-epg"><span class="ct">${ICONS.refresh}<span class="lbl">Refresh programme data</span></span></button></div>
      </div>` : ''}
      <div class="set-card">
        <h3>Playback</h3>
        <div class="set-row"><div class="lbl">Preferred stream format<small>HLS plays smoother; MPEG-TS starts faster on some servers</small></div>
          <span class="dd" data-dd="s-format"></span><input type="hidden" id="s-format" value="${App.settings.streamFormat || 'm3u8'}"></div>
        <div class="set-row about-row"><div class="lbl">About<small>Cinema is a player for your own IPTV provider. It is not affiliated with any provider, studio or service.</small></div>
          <div class="about-credit">
            <span class="tmdb-mark" aria-hidden="true">TMDB</span>
            <span>This product uses the TMDB API but is not endorsed or certified by TMDB. Artwork, logos and trailers come from <a href="https://www.themoviedb.org/" data-external>themoviedb.org</a>.</span>
          </div>
        </div>
        <div class="set-row key-row"><div class="lbl">Trailer source key<small>TMDB API key. A key baked into the installer at build time is used automatically; this field overrides it. Stored encrypted on this PC and never shown again.</small></div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <input class="select" id="s-tmdb" type="password" spellcheck="false" autocomplete="off" placeholder="${App.settings.tmdbKeySet ? 'A key is set' : 'Paste your TMDB API key'}" style="width:250px">
            <button class="btn ctl ghost" id="s-tmdb-test"><span class="ct"><span class="lbl">Test</span></span></button>
          </div>
          <div id="s-tmdb-msg" style="font-size:11px;color:var(--dim);margin-top:6px"></div>
        </div>
        ${App.settings.persistence && !App.settings.persistence.persisted ? `<div class="set-row"><div class="lbl">Staying signed in<small>This PC cannot encrypt saved data, so your provider login is kept only while Cinema is open. You will sign in again the next time it starts.</small></div></div>` : ''}
        <div class="set-row"><div class="lbl">Subtitle size<small>Percentage of the default</small></div>
          <span class="dd" data-dd="s-subsize"></span><input type="hidden" id="s-subsize" value="${App.settings.subtitleSize || 100}"></div>
      </div>
      <div class="set-card">
        <h3>Library</h3>
        <p>The catalogue is downloaded once, kept on this PC, and opened from disk on every later launch.</p>
        <div class="kv"><span>Films</span><b>${esc((libCounts.vod || 0).toLocaleString())}</b></div>
        <div class="kv"><span>Series</span><b>${esc((libCounts.series || 0).toLocaleString())}</b></div>
        <div class="kv"><span>Channels</span><b>${esc((libCounts.live || 0).toLocaleString())}</b></div>
        <div class="kv"><span>Last updated</span><b>${st2 && st2.syncedAt ? new Date(st2.syncedAt).toLocaleString() : 'Not yet'}</b></div>
        <div class="set-row"><div class="lbl">Refresh automatically<small>Runs quietly in the background; the new catalogue is swapped in when it is ready.</small></div>
          <span class="dd" data-dd="s-autorefresh"></span><input type="hidden" id="s-autorefresh" value="${ar || '1d'}"></div>
        <div style="display:flex;gap:8px;margin-top:14px"><button class="btn ctl ghost" id="s-refresh"><span class="ct">${ICONS.refresh}<span class="lbl">Refresh library now</span></span></button></div>
      </div>
      <div class="set-card" id="diag-card">
        <h3>Connection diagnostics</h3>
        <p>Runs the same calls the library uses, one at a time, and shows exactly what your provider answered: the full address (password hidden), the HTTP status, the size, how many items came back and the first characters of the reply.</p>
        <div style="display:flex;gap:8px;margin:14px 0 6px;align-items:center">
          <button class="btn ctl ghost" id="s-diag"><span class="ct"><span class="lbl">Run diagnostics</span></span></button>
          <button class="btn ctl ghost" id="s-diag-copy" disabled><span class="ct"><span class="lbl">Copy report</span></span></button>
        </div>
        <div id="s-diag-out" class="diag-out"></div>
      </div>
      <div class="set-card">
        <h3>About</h3>
        <p>Cinema ${esc(info.version || '1.0.0')} - a desktop player for Xtream Codes providers. Your subscription, channels and catalogue come from your provider; Cinema only plays them.</p>
      </div>
    </div>`;
    $('#s-logout').addEventListener('click', async () => {
      await API.logout();
      location.reload();
    });
    const epgBtn = $('#s-epg');
    if (epgBtn) epgBtn.addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { await API.epgRefresh(); App.toast('Programme data refreshed'); settings(); } catch (err) { App.toast('Refresh failed'); }
      b.disabled = false;
    });
    /* Diagnostics: run on demand, and immediately when the home screen sent
       the user here because the library came back empty. */
    const diagOut = $('#s-diag-out');
    const diagCopy = $('#s-diag-copy');
    let lastReport = null;
    async function runDiag() {
      const btn = $('#s-diag');
      btn.disabled = true; btn.textContent = 'Running...';
      diagOut.innerHTML = '<div class="diag-verdict">Asking the server five questions. Large lists can take a few seconds.</div>';
      try {
        const r = await API.diag();
        lastReport = r;
        diagOut.innerHTML = diagHtml(r);
        diagCopy.disabled = !(r && r.ok);
      } catch (e) {
        diagOut.innerHTML = `<div class="diag-verdict bad">${esc(e.message || 'Diagnostics failed')}</div>`;
        diagCopy.disabled = true;
      }
      btn.disabled = false; btn.textContent = 'Run diagnostics';
    }
    $('#s-diag').addEventListener('click', runDiag);
    diagCopy.addEventListener('click', async () => {
      if (!lastReport) return;
      await API.copy(diagText(lastReport));
      diagCopy.textContent = 'Copied';
      setTimeout(() => { diagCopy.textContent = 'Copy report'; }, 1600);
    });
    if (App.diagAuto) { App.diagAuto = false; runDiag(); }

    const tmdbBox = $('#s-tmdb');
    if (tmdbBox) {
      const msg = $('#s-tmdb-msg');
      const testBtn = $('#s-tmdb-test');
      testBtn.addEventListener('click', async () => {
        const v = tmdbBox.value.trim();
        if (!v) { msg.textContent = 'Paste a key first.'; return; }
        testBtn.disabled = true; msg.textContent = 'Saving and testing...';
        try {
          await API.setSettings({ tmdbKey: v });
          const r = await API.trailerTest();
          msg.textContent = r && r.ok ? 'Key works.' : ('Key refused: ' + ((r && r.error) || 'no answer'));
          if (r && r.ok) { tmdbBox.value = ''; tmdbBox.placeholder = 'A key is set'; }
        } catch (e) { msg.textContent = 'Could not test: ' + (e.message || ''); }
        testBtn.disabled = false;
      });
    }
    mountDds(document);
    const arSel = $('#s-autorefresh');
    if (arSel) arSel.addEventListener('change', (e) => { App.settings.autoRefresh = e.target.value; API.setSettings({ autoRefresh: e.target.value }); App.toast('Library refresh: ' + (e.target.dataset.text || e.target.value)); });
    const rf = $('#s-refresh');
    if (rf) rf.addEventListener('click', async () => {
      if (App.sync.running) { App.toast('A refresh is already running'); App.syncForeground = true; if (window.App && App.setView) App.setView('home'); return; }
      App.toast('Refreshing your library');
      App.startSync('foreground');
    });
    $('#s-format').addEventListener('change', (e) => { App.settings.streamFormat = e.target.value; API.setSettings({ streamFormat: e.target.value }); });
    $('#s-subsize').addEventListener('change', (e) => { const n = Number(e.target.value); App.settings.subtitleSize = n; API.setSettings({ subtitleSize: n }); document.documentElement.style.setProperty('--sub-scale', n / 100); });
  }

  /* ---------------- detail ---------------- */
  /* The picker is opened from a sheet, so the page it needs is fetched when the
     sheet opens - one title, never a shelf, never a hover. Nothing awaits it. */
  function prefetchTrailerGallery(item, info) {
    try {
      const tconst = (item && item.tconst) || '';
      const name = (info && info.name) || (item && item.name) || '';
      const year = Number((info && (info.released || info.year)) || (item && item.year) || 0) || 0;
      if (!tconst && !name) return;
      if (API.trailerGalleryPrefetch) API.trailerGalleryPrefetch({ tconst: tconst, name: name, year: year });
    } catch (e) { /* an optimisation that fails is not an error the viewer sees */ }
  }

  const Detail = {
    async open(kind, id) {
      /* Only a film and a series have a sheet. A card that passes anything else
         has nothing for the sheet to show: an episode tile in Continue watching
         used to open a spinner with no title and no close button, and the only
         way out of it was Escape. A sheet with no title must not open at all. */
      if (!window.Sheet || !Sheet.openable(kind)) return false;
      if (window.UI && UI.App && UI.App.record) UI.App.record({ type: 'detail', key: kind + ':' + id, kind: kind, id: id });
      const host = $('#detail');
      host.classList.remove('hidden');
      host.innerHTML = `<div class="detail-inner"><div class="spinner-sm"></div></div>`;
      const seq = Sheet.take(host);
      if (window.Motion) Motion.sheetOpen(host, window.__mOrigin || null);
      try {
        if (kind === 'movie') await this.movie(host, id);
        else await this.series(host, id);
      } catch (e) {
        if (host._mSeq !== seq) return false;
        host.innerHTML = `<button class="detail-back ctl icon ghost" data-back-detail title="Back (Esc)"><span class="ct">${ICONS.back}<span class="lbl">Back</span></span></button><div class="detail-inner">${emptyState('Could not load this title', e.message || '')}</div>`;
        return false;
      }
      /* A missing name is a bug in what the card passed, not something to put on
         screen: the sheet goes instead of standing there blank. A title that has
         artwork reads as an image inside the heading, so the name it carries is
         the one that counts, not the heading's text. */
      if (!Sheet.named(host.dataset.title)) {
        if (host._mSeq === seq) Sheet.vanish(host);
        return false;
      }
      return true;
    },
    /* 240ms in, then the sheet is emptied, and it is emptied whether or not the
       motion reports back. A second close while it is already closing is a
       no-op rather than a second animation. */
    close() { return window.Sheet ? Sheet.close($('#detail'), window.Motion) : false; },
    /* Immediate, for a sheet that must not be on screen at all. */
    closeNow() { if (window.Sheet) Sheet.vanish($('#detail')); },
    isOpen() { const h = $('#detail'); return !!(h && !h.classList.contains('hidden')); },
    async movie(host, id) {
      const info = await API.vodInfo(id);
      const item = Object.assign({ kind: 'movie', id: String(id) }, info);
      if (!item.art) { const row = App.lookup && App.lookup('movie', id); if (row && row.art) item.art = row.art; }
      if (!item.backdrop) { const row = App.lookup && App.lookup('movie', id); if (row && row.backdrop) item.backdrop = row.backdrop; }
      const prog = App.getProgress('movie:' + id);
      const caps = [info.released ? String(info.released).slice(0, 4) : '', info.genre || '', fmtRuntime(info.duration) || ''].filter(Boolean);
      host.innerHTML = `
        <button class="detail-back ctl icon ghost" data-back-detail title="Back (Esc)"><span class="ct">${ICONS.back}<span class="lbl">Back</span></span></button>
        ${detailHero(item, info, {
          kind: 'Film',
          name: info.name,
          caps: caps,
          chips: [info.rating ? `${esc(String(info.rating))} rating` : '', item.ext ? esc(String(item.ext).toUpperCase()) : ''].filter(Boolean),
          facts: factsPairs(info, item),
          cta: `
            <button class="btn ctl pri" data-play="movie" data-id="${esc(id)}"><span class="ct">${ICONS.play}<span class="lbl">${prog ? 'Resume' : 'Play'}</span></span></button>
            <button class="btn ctl ghost" data-trailer="movie" data-id="${esc(id)}"><span class="ct">${ICONS.play}<span class="lbl">Trailer</span></span></button>
            <button class="btn ctl ghost" data-fav="movie" data-id="${esc(id)}"><span class="ct">${ICONS.heart}<span class="lbl">${App.isFav(item) ? 'In my list' : 'My list'}</span></span></button>`
        })}
        <div class="detail-body-wrap"><div class="detail-cols">
          <div class="detail-main-col">
            ${prog && prog.dur ? `<div class="detail-watched">${esc(fmtLeft(prog.pos, prog.dur) || (isFinished(prog.pos, prog.dur) ? 'Watched' : fmtDur(prog.pos) + ' watched'))}</div>` : ''}
            ${info.plot ? `<p class="detail-plot">${esc(info.plot)}</p>` : ''}
            <div class="cast" id="cast-row"></div>
          </div>
          <div class="more-row" id="more-row"></div>
        </div></div>`;
      /* The heading can end up holding a logo instead of its text, so the title
         a machine reads lives on the sheet itself, set from the same value that
         fills the heading. */
      host.dataset.title = String(info.name || '').trim();
      drawLogo(host.querySelector('.detail-head h1'), item, 'sheet');
      loadCast(host, item, info);
      loadMore(host, item, info);
      prefetchTrailerGallery(item, info);
    },

    async series(host, id) {
      const info = await API.seriesInfo(id);
      const item = Object.assign({ kind: 'series', id: String(id) }, info);
      const seasons = info.seasons || [];
      const first = seasons[0] || { episodes: [] };
      const row = App.lookup && App.lookup('series', id);
      if (!item.art && row && row.art) item.art = row.art;
      if (!item.backdrop && row && row.backdrop) item.backdrop = row.backdrop;
      const caps = [
        info.released ? String(info.released).slice(0, 4) : '',
        info.genre || '',
        seasons.length ? seasons.length + (seasons.length === 1 ? ' season' : ' seasons') : ''
      ].filter(Boolean);
      host.innerHTML = `
        <button class="detail-back ctl icon ghost" data-back-detail title="Back (Esc)"><span class="ct">${ICONS.back}<span class="lbl">Back</span></span></button>
        ${detailHero(item, info, {
          kind: 'Series',
          name: info.name,
          caps: caps,
          chips: [info.rating ? `${esc(String(info.rating))} rating` : ''].filter(Boolean),
          facts: factsPairs(info, item),
          cta: `
            ${first.episodes.length ? `<button class="btn ctl pri" data-play="episode" data-id="${esc(first.episodes[0].id)}" data-season="${first.number}" data-series="${esc(id)}" data-ext="${esc(first.episodes[0].ext || '')}" data-direct="${esc(first.episodes[0].direct || '')}"><span class="ct">${ICONS.play}<span class="lbl">Play S${first.number} E${first.episodes[0].num}</span></span></button>` : ''}
            <button class="btn ctl ghost" data-trailer="series" data-id="${esc(id)}" data-season="${esc(String(first.number == null ? 1 : first.number))}"><span class="ct">${ICONS.play}<span class="lbl">Trailer</span></span></button>
            <button class="btn ctl ghost" data-fav="series" data-id="${esc(id)}"><span class="ct">${ICONS.heart}<span class="lbl">${App.isFav(item) ? 'In my list' : 'My list'}</span></span></button>`
        })}
        <div class="detail-body-wrap"><div class="detail-cols">
          <div class="detail-main-col">
            ${info.plot ? `<p class="detail-plot">${esc(info.plot)}</p>` : ''}
            <div class="cast" id="cast-row"></div>
            <div class="episodes">
              <div class="ep-head"><h2>Episodes</h2>
                <span class="dd cat-dd" data-dd-season></span>
              </div>
              <div id="ep-list">${episodesHtml(first, id, info.name, item.art)}</div>
            </div>
          </div>
          <div class="more-row" id="more-row"></div>
        </div></div>`;
      host._seasons = seasons; host._series = info;
      host.dataset.title = String(info.name || '').trim();
      drawLogo(host.querySelector('.detail-head h1'), item, 'sheet');
      loadCast(host, item, info);
      loadMore(host, item, info);
      prefetchTrailerGallery(item, info);
      const seasonDd = host.querySelector('[data-dd-season]');
      if (seasonDd && window.DD && seasons.length) {
        DD.mount(seasonDd, {
          value: String(first.number == null ? 1 : first.number),
          options: seasons.map((s2) => ({ v: String(s2.number), label: 'Season ' + String(s2.number) })),
          onPick: (v) => {
            const s2 = seasons.find((x) => String(x.number) === v);
            $('#ep-list', host).innerHTML = episodesHtml(s2 || { episodes: [] }, id, info.name, item.art);
            /* The trailer belongs to the season on screen, so the button
               follows the dropdown rather than the show. */
            const tb = host.querySelector('[data-trailer="series"]');
            if (tb) tb.dataset.season = String((s2 && s2.number) || v);
          }
        });
      }
    }
  };

  /* An episode still when the provider sends one, the series art when it does
     not: a column of empty grey boxes reads as broken images, and the series
     art is the right picture for a show whose episodes have none of their own. */
  /* Every row carries what the player needs to build that one episode's own
     address: the show's id (never its name, which is not a series_id and made
     every episode from this list ask for .mp4), and the container the panel
     states for that episode. */
  function episodesHtml(season, seriesId, seriesName, fallbackArt) {
    if (!season || !season.episodes || !season.episodes.length) return emptyState('No episodes', 'Your provider did not return episode data for this season.');
    return season.episodes.map(e => {
      const thumb = e.art || fallbackArt || '';
      return `
      <div class="ep" data-play="episode" data-id="${esc(e.id)}" data-season="${esc(String(e.season))}" data-ep="${esc(String(e.num))}" data-name="${esc(e.name)}" data-epname="${esc(e.name)}" data-series="${esc(seriesId || '')}" data-seriesname="${esc(seriesName || '')}" data-ext="${esc(e.ext || '')}" data-direct="${esc(e.direct || '')}">
        <div class="ep-num-txt">${esc(String(e.num))}</div>
        <div class="ep-thumb">${thumb ? `<img src="${esc(thumb)}" alt="" onerror="this.style.display='none'">` : ''}<div class="ep-num">${ICONS.play}</div></div>
        <div class="ep-info"><b>${esc(e.name || ('Episode ' + e.num))}</b><span>${esc(e.plot || '')}</span></div>
        <div class="ep-dur">${esc(fmtRuntime(e.duration))}</div>
      </div>`;
    }).join('');
  }

  /* The top of a detail page: the provider's wide backdrop across the full
     width, a gradient into the page under it, the poster overlapping the left
     edge, and the title and its buttons sitting over the artwork. With no
     backdrop the poster itself is blown up and blurred behind the same
     gradient, so the top is never a flat black block. */
  function detailHero(item, info, o) {
    const art = info.backdrop || item.backdrop || '';
    const posterArt = info.art || item.art || '';
    const bg = art || posterArt;
    return `
      <div class="detail-hero${art ? '' : ' is-poster'}">
        ${bg ? `<div class="detail-hero-art"><img src="${esc(bg)}" alt="" onerror="this.remove()"></div><div class="detail-hero-fade"></div><div class="detail-tint" style="background-image:url('${esc(bg)}')"></div>` : ''}
        <div class="detail-hero-inner">
          <div class="detail-poster">${artInner(item)}</div>
          <div class="detail-head">
            <div class="detail-eyebrow">${esc(o.kind)}</div>
            <h1>${esc(o.name)}</h1>
            ${o.caps && o.caps.length ? `<div class="detail-caps">${o.caps.map(esc).join('<i></i>')}</div>` : ''}
            ${o.chips && o.chips.length ? `<div class="detail-meta">${o.chips.map((c) => `<span class="chip">${c}</span>`).join('')}</div>` : ''}
            <div class="cta">${o.cta || ''}</div>
            ${o.facts && o.facts.length ? `<div class="detail-facts-row">${o.facts.map((f) => `<span><b>${esc(f[0])}</b>${esc(f[1])}</span>`).join('')}</div>` : ''}
          </div>
        </div>
      </div>`;
  }

  /* ---------------- more like this ----------------
     The row is filled in two passes, because it sits inside a sheet that has
     already painted. The first pass is his own catalogue and it is synchronous:
     the row is there the moment the sheet is. The second asks TMDB what is
     actually like this title, resolves that answer against the catalogue
     (lib/more.js) and repaints only when it changes what is on screen. A slow
     round trip therefore costs the row nothing, and a failed one leaves the
     local row standing.

     The old row scored the catalogue on genre substrings, a poster and a rating
     of seven or more. Provider film rows carry no genre at all, so the first
     term never fired and the same highest-rated dozen won for every film. */

  /* The token index over the catalogue costs about 400ms at 48,000 titles,
     which is a visible stall if it happens while a sheet opens. It is built a
     slice at a time in idle time as soon as the catalogue is on disk, so the
     first sheet usually finds it ready, and a sheet that arrives first waits
     for it rather than freezing. */
  let moreIndex = null;
  let moreBuild = null;
  const moreWaiters = [];

  function moreCatalogue() { return { vod: App.data.vod || [], series: App.data.series || [] }; }

  function moreReadyIndex() {
    const key = More.catalogueKey(moreCatalogue());
    return (moreIndex && moreIndex.key === key) ? moreIndex : null;
  }

  function moreStep() {
    if (!moreBuild) return;
    if (moreBuild.key !== More.catalogueKey(moreCatalogue())) { moreBuild = null; moreWarm(); return; }
    const r = moreBuild.builder.step(2500);
    if (!r.done) {
      if (window.requestIdleCallback) requestIdleCallback(() => moreStep(), { timeout: 500 });
      else setTimeout(moreStep, 16);
      return;
    }
    moreIndex = moreBuild.builder.index();
    moreBuild = null;
    for (const fn of moreWaiters.splice(0, moreWaiters.length)) { try { fn(moreIndex); } catch (e) {} }
  }

  function moreWarm() {
    if (!window.More) return;
    const cat = moreCatalogue();
    if (!cat.vod.length && !cat.series.length) return;
    const key = More.catalogueKey(cat);
    if (moreIndex && moreIndex.key === key) return;
    if (moreBuild && moreBuild.key === key) return;
    moreBuild = { key, builder: More.createBuilder(cat) };
    /* Delayed so the build never competes with the boot the app is already
       paying for; by the time a sheet is open it is long done. */
    setTimeout(moreStep, 1200);
  }

  function whenMoreIndex(fn) {
    const idx = moreReadyIndex();
    if (idx) { fn(idx); return; }
    moreWaiters.push(fn);
    moreWarm();
  }

  /* The title on screen as the matcher needs it: the provider's own name, year
     and genre, which is all the local pass has to work with. */
  function moreMeta(item, info) {
    const it = info || {};
    return {
      kind: item.kind === 'series' ? 'series' : 'movie',
      name: it.name || item.name || '',
      released: it.released || it.releaseDate || item.released || '',
      year: Match.yearOf(it) || Match.yearOf(item) || null,
      genre: it.genre || item.genre || ''
    };
  }

  function moreKey(list) { return (list || []).map((m) => m.kind + ':' + m.id).join(','); }

  function paintMore(box, rows) {
    if (!box || !box.isConnected || !rows || !rows.length) return false;
    box.innerHTML = `<h2>More like this</h2><div class="shelf-wrap"><div class="row shelf-row">${rows.map((m) => posterCard(m)).join('')}</div></div>`;
    /* One line, sized to land flush on the sheet's right edge, the rest behind
       a drag or the arrows. lib/shelf.js owns the maths and re-fits the row on
       every resize, because he runs the window at 1000x600 and maximised. */
    if (window.Shelf) Shelf.mount(box.querySelector('.shelf-wrap'), { prev: ICONS.chevL, next: ICONS.chevR });
    return true;
  }

  function loadMore(host, item, info) {
    const box = host.querySelector('#more-row');
    if (!box || !window.More) return;
    const meta = moreMeta(item, info);
    const row = (App.lookup && App.lookup(meta.kind, item.id)) || item;
    const catId = String(row.catId || '');

    /* One answer per sheet: opening another title bumps the stamp, so a late
       reply for the previous title is dropped instead of painting over it. */
    const stamp = (host._moreStamp || 0) + 1;
    host._moreStamp = stamp;
    const state = { painted: '', entries: [], genres: [] };

    const render = (index) => {
      if (host._moreStamp !== stamp || !box.isConnected) return;
      /* A catalogue this small has nothing to recommend: every card would be
         the title already on the sheet. */
      if (index.rows.length < 6) { box.remove(); return; }
      const list = More.compose({
        item, info, kind: meta.kind, index, catId, limit: More.LIMIT,
        entries: state.entries, genres: state.genres
      });
      if (!list.length) { box.remove(); return; }
      const key = moreKey(list);
      if (key === state.painted) return;
      state.painted = key;
      paintMore(box, list);
    };

    whenMoreIndex(render);

    API.related(Object.assign({ id: item.id }, meta))
      .then((r) => {
        if (host._moreStamp !== stamp) return;
        const entries = (r && r.entries) || [];
        if (!entries.length) return;
        state.entries = entries;
        state.genres = (r && r.genres) || [];
        /* If the index is still building, its waiter renders this. */
        const index = moreReadyIndex();
        if (index) render(index);
      })
      .catch(() => {});
  }

  /* Cast for a title: the provider's own list when it sends one, otherwise
     TMDB, resolved once per title and cached on both sides. Names are buttons
     because every name opens the actor page. */
  async function loadCast(host, item, info) {
    const box = host.querySelector('#cast-row');
    if (!box) return;
    let r = null;
    try {
      r = await API.credits({
        kind: item.kind, id: item.id, name: (info && info.name) || item.name,
        released: (info && (info.released || info.releaseDate)) || item.released,
        cast: (info && info.cast) || '', director: (info && info.director) || ''
      });
    } catch (e) { r = null; }
    if (!box.isConnected) return;
    /* A row, not a directory: the first twelve carry the faces, and the rest
       are one press away on the actor page. */
    const cast = ((r && r.cast) || []).slice(0, 12);
    /* No cast is still a fact worth showing: the heading stays where it is and
       one line says whose silence it is. Nothing is invented to fill it. */
    if (!cast.length) {
      box.innerHTML = '<h2>Cast</h2><div class="cast-empty">Your provider does not list a cast for this title.</div>';
      return;
    }
    /* The credits are the slow part of the actor page, so the card he is about
       to press starts fetching the moment the pointer reaches it. One request
       per name, cached in the main process, so a second hover costs nothing. */
    const warm = (name) => { try { API.actor(name); } catch (e) {} };
    box.innerHTML = `<h2>Cast</h2><div class="cast-list">${cast.map((c) => `
      <button class="cast-card" data-actor="${esc(c.name)}" data-from="${esc(String(item.kind) + ':' + String(item.id))}" title="${esc(c.name)}">
        <span class="cast-face">${c.profile
          ? `<img src="${esc(c.profile)}" alt="" loading="lazy" onerror="this.remove()"><span class="cast-initials">${esc(initials(c.name))}</span>`
          : `<span class="cast-initials">${esc(initials(c.name))}</span>`}</span>
        <b>${esc(c.name)}</b>
        ${c.character ? `<span class="cast-role">${esc(c.character)}</span>` : ''}
      </button>`).join('')}</div>`;
    for (const b of box.querySelectorAll('.cast-card')) {
      b.addEventListener('pointerenter', () => warm(b.dataset.actor), { once: true });
      b.addEventListener('focus', () => warm(b.dataset.actor), { once: true });
    }
  }

  /* The facts column his sheet carries down the right-hand side. Only fields
     the provider actually sends appear; nothing is invented to fill the list. */
  /* The facts that used to sit in a column in the far margin: a compact row
     under the buttons, where the eye already is. */
  function factsPairs(info, item) {
    const out = [];
    if (info.director) out.push(['Director', info.director]);
    if (info.genre) out.push(['Genres', String(info.genre).split(',').slice(0, 2).join(', ')]);
    if (info.audio) out.push(['Audio', info.audio]);
    if (info.episode_run_time) out.push(['Episode', fmtRuntime(info.episode_run_time) || String(info.episode_run_time)]);
    return out;
  }

  function factsHtml(info, item) {
    const rows = [];
    /* Cast has its own row with faces now, so the facts column does not repeat
       four names as a line of text. */
    if (info.director) rows.push(['Director', info.director]);
    if (info.genre) rows.push(['Genres', info.genre]);
    if (info.audio) rows.push(['Audio', info.audio]);
    if (info.subtitles || info.subtitle) rows.push(['Subtitles', info.subtitles || info.subtitle]);
    if (info.rating || item.rating) rows.push(['Rating', String(info.rating || item.rating)]);
    if (info.episode_run_time) rows.push(['Episode length', fmtRuntime(info.episode_run_time) || String(info.episode_run_time)]);
    if (!rows.length) return '';
    return rows.map(([k, v]) => `<div class="fact"><b>${esc(k)}</b><span>${esc(v)}</span></div>`).join('');
  }

  /* ---------------- actor page ----------------
     One TMDB lookup per actor, then his catalogue is searched for every title
     that actor is credited in, with the same matcher the Top 10 uses: the same
     token normalisation, which is what makes Arabic titles match, and the year
     gate, so a remake does not stand in for the original. Anything the
     provider itself credits the name in is added on top. */
  let catIndex = null, catIndexKey = '';
  function catalogueIndex() {
    const key = ((App.data.vod || []).length) + ':' + ((App.data.series || []).length);
    if (catIndex && catIndexKey === key) return catIndex;
    const map = new Map();
    const add = (list) => (list || []).forEach((m) => {
      const k = Match.tokens(m.name).join(' ');
      if (!k) return;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(m);
    });
    add(App.data.vod); add(App.data.series);
    catIndex = map; catIndexKey = key;
    return map;
  }

  /* Keys worth scoring against a credit title: same first letter, and a length
     within a third of it. Nothing that fails this can clear the floor anyway. */
  function nearKeys(k) {
    const map = catalogueIndex();
    const first = String(k).charAt(0);
    const n = String(k).length;
    const slack = Math.max(3, Math.round(n * 0.34));
    const out = [];
    for (const key of map.keys()) {
      if (key.charAt(0) !== first) continue;
      if (Math.abs(key.length - n) > slack) continue;
      out.push(key);
    }
    return out;
  }

  function actorMatches(person) {
    const map = catalogueIndex();
    const seen = new Set();
    const out = [];
    /* A provider lists one film under two categories with two stream ids: the
       actor page counts the title once, not once per listing. */
    const push = (m) => {
      const id = (m.kind || 'movie') + ':' + Match.tokens(m.name).join(' ') + ':' + (Match.yearOf(m) || '');
      if (seen.has(id)) return;
      seen.add(id); out.push(m);
    };
    for (const c of (person && person.credits) || []) {
      const k = Match.tokens(c.title).join(' ');
      let cands = map.get(k);
      if (!cands) {
        /* No exact title: ask the app's own matcher, and take the best only
           when it clears the same floor the Top 10 row uses for a poster it is
           willing to show, with a margin the score alone can separate. A
           near-miss is refused rather than shown as a credit. */
        /* A credit with no exact title is compared against the catalogue, and
           the catalogue is 16,000 rows: walking every key for every credit is
           what made this page slow. A first-letter and length prefilter cuts
           the candidates to a handful before any distance is computed. */
        let best = null, second = 0;
        for (const key of nearKeys(k)) {
          const sim = Match.similarity(k, key);
          if (!best || sim > best.sim) { second = best ? best.sim : 0; best = { sim, list: map.get(key) }; }
          else if (sim > second) second = sim;
        }
        if (!best || best.sim < Match.FLOOR) continue;
        if (second && best.sim - second < Match.TIE) continue;
        cands = best.list;
      }
      for (const m of cands) {
        /* The year gate: when both sides know the year, they have to agree
           within a year, or a remake answers for the original. */
        const have = Match.yearOf(m);
        if (have && c.year && Math.abs(Number(have) - Number(c.year)) > 1) continue;
        push(m);
      }
    }
    /* Union with what the provider itself says: a name in the provider's own
       cast line counts even when TMDB does not list the title. */
    const lists = [App.data.vod, App.data.series];
    for (const list of lists) for (const m of list || []) {
      const cast = String(m.cast || '');
      if (!cast) continue;
      if (cast.toLowerCase().split(/[,;|]/).some((n) => n.trim() === String(person.name || '').toLowerCase())) push(m);
    }
    return out;
  }

  const Actor = {
    async open(name, from) {
      const host = $('#detail');
      host.classList.remove('hidden');
      host.innerHTML = `<button class="detail-back ctl icon ghost" data-back-detail title="Back (Esc)"><span class="ct">${ICONS.back}<span class="lbl">Back</span></span></button>
        <div class="actor-head"><div class="actor-face"><span>${esc(initials(name))}</span></div>
          <div class="actor-id"><div class="detail-eyebrow">Actor</div><h1>${esc(name)}</h1>
          <div class="actor-count" id="actor-count">Looking through your catalogue…</div></div></div>
        <div class="detail-body-wrap"><div id="actor-grid"></div></div>`;
      const grid = $('#actor-grid', host);
      const count = $('#actor-count', host);
      let r = null;
      try { r = await API.actor(name); } catch (e) { r = null; }
      if (!host.isConnected) return;
      const person = r && r.person;
      if (person && person.profile) {
        const face = $('.actor-face', host);
        if (face) face.innerHTML = `<img src="${esc(person.profile)}" alt="" onerror="this.remove()"><span>${esc(initials(person.name))}</span>`;
      }
      const hits = person ? actorMatches(person) : [];
      if (count) {
        count.textContent = hits.length
          ? hits.length + (hits.length === 1 ? ' title in your catalogue' : ' titles in your catalogue')
          : 'Nothing in your catalogue with this name';
      }
      if (!hits.length) {
        /* A name the sheet just showed is never a dead end: with no lookup the
           page shows the title that carried the name, which is what he pressed
           it in. Nothing is claimed about the person beyond that. */
        const src = from && /:/.test(from) ? String(from).split(':') : null;
        const home = src ? (src[0] === 'series' ? App.data.series : src[0] === 'live' ? App.data.live : App.data.vod).find((x) => String(x.id) === String(src[1])) : null;
        if (home) {
          if (count) count.textContent = 'Listed in ' + (home.name || 'this title');
          grid.innerHTML = `<div class="grid more-grid">${posterCard(home)}</div>
            <div class="actor-empty">Your provider lists ${esc(name)} in ${esc(home.name || 'this title')}.</div>`;
          return;
        }
        grid.innerHTML = `<div class="actor-empty">${
          person
            ? `Your provider's catalogue has no title with ${esc(person.name)} in it. TMDB lists ${person.credits.length} credits for them, none of which match a title you carry.`
            : `No lookup result for ${esc(name)}, so there is nothing to match against your catalogue.`
        }</div>`;
        return;
      }
      grid.innerHTML = `<div class="grid more-grid">${hits.map((m) => posterCard(m)).join('')}</div>`;
    }
  };

  /* Build the row's index in idle time once the catalogue is on disk, so the
     first detail sheet does not pay for it. Stops as soon as it has one, or
     after a minute on the connect screen where there is no catalogue yet. */
  (function warmMore(attempt) {
    if (moreIndex) return;
    if (window.More && App.ready && App.ready.vod && App.ready.series) { moreWarm(); return; }
    if ((attempt || 0) > 100) return;
    setTimeout(() => warmMore((attempt || 0) + 1), 600);
  })();

  window.Billboard = Billboard;
  window.Views = { Connect, Detail, Actor, home, live, movies, series, search, favs, settings, bindEpgFor, renderGrid, listScreen };
})();
