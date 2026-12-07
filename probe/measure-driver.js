'use strict';
/* Measurement module for the UI probe.
   main.js loads this when NOVA_E2E_DRIVER points at it. It reads geometry and
   state out of the renderer and counts the clicks that arrive, and it takes the
   probe's actions in through act.req and delivers them into the page's own
   input pipeline (Chromium's Input domain). That is the only way a press is
   safe here: a Win32 click goes to whatever window owns the foreground, and on
   this runner that was a maximised terminal, so the gate pressed its Minimize
   button while the app sat behind it. An injected press is hit-tested by the
   page at the page's own coordinates, so it lands on the app whatever is in
   front, and the event the page receives is the one a real mouse produces. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const OUT = process.env.PROBE_OUT || 'C:\\probe\\out';
try { fs.mkdirSync(OUT, { recursive: true }); } catch (e) {}
const write = (n, o) => { try { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o)); } catch (e) {} };
const line = (n, s) => { try { fs.appendFileSync(path.join(OUT, n), s + '\r\n'); } catch (e) {} };

/* The app logs its own boot marks through console.log; keep a timestamped copy. */
const origLog = console.log;
console.log = function (...a) {
  try {
    const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    if (s.startsWith('NOVA T')) line('marks.log', Date.now() + '\t' + s);
  } catch (e) {}
  return origLog.apply(console, a);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seen = { started: Date.now(), window: null, firstPoster: null, rowsReady: null };

/* One action, in the page's own input pipeline. Coordinates are CSS pixels in
   the viewport, which is the space the state file's rects are read in. */
async function actRun(dbg, w, req) {
  if (!dbg) return { ok: false, error: 'no debugger attached' };
  if (!dbg.isAttached()) dbg.attach('1.3');
  const t = String(req.t || '');
  const x = Number(req.x || 0);
  const y = Number(req.y || 0);
  if (t === 'at') {
    /* Where a control actually is, in the page, after asking the page to bring
       it inside the viewport. A sheet taller than the window puts its own
       buttons below the fold, and a press at those coordinates lands on
       nothing: that cost two runs before this existed. The scroll is the
       smallest that puts the element in view, and nothing at all when the
       element is already inside it: scrolling a control that was already in
       view moved the page out from under the pointer and dropped the hover
       that keeps a shelf arrow visible. */
    const sel = String(req.sel || '');
    const blk = String(req.block || 'nearest');
    const inl = String(req.inline || 'nearest');
    const js = '(() => { const e = document.querySelector(' + JSON.stringify(sel) + '); if (!e) return null;'
      + ' const inside = () => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.left >= 0 && b.bottom <= window.innerHeight && b.right <= window.innerWidth; };'
      + ' if (!inside()) { try { e.scrollIntoView({ block: ' + JSON.stringify(blk) + ', inline: ' + JSON.stringify(inl) + ' }); } catch (er) {} }'
      + ' const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);'
      + ' return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), w: Math.round(b.width), h: Math.round(b.height),'
      + ' iw: window.innerWidth, ih: window.innerHeight, opacity: String(cs.opacity), pointerEvents: String(cs.pointerEvents),'
      + ' hitTag: (document.elementFromPoint(Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)) || {}).tagName || "",'
      + ' hitCls: String(((document.elementFromPoint(Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)) || {}).className) || "").slice(0, 60),'
      + ' isTarget: (() => { const at = document.elementFromPoint(Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)); if (!at) return false; try { return !!(at === e || (e.contains && e.contains(at)) || (at.closest && at.closest(' + JSON.stringify(sel) + ') === e)); } catch (er) { return false; } })() }; })()';
    const v = await Promise.race([
      w.webContents.executeJavaScript(js, true),
      new Promise((res) => setTimeout(() => res({ __probeTimeout: true }), 4000))
    ]);
    if (v && v.__probeTimeout) return { ok: false, error: 'the page did not answer while looking for ' + sel };
    if (!v) return { ok: false, error: 'the page has no element for ' + sel };
    if (v.isTarget) { global.__probeAim = { sel: sel, x: v.x, y: v.y }; }
    const inView = v.isTarget && Number(v.opacity) > 0 && v.pointerEvents !== 'none' && v.w > 0 && v.h > 0 && v.x > 0 && v.y > 0 && v.x < v.iw && v.y < v.ih;
    return { ok: inView, value: v, error: inView ? undefined : ('after bringing it into view the element still sits outside the page: centre ' + v.x + ',' + v.y + ' in ' + v.iw + 'x' + v.ih) };
  }
  if (t === 'size') {
    /* The size is pinned from the app's own window object, not through a Win32
       handle: the app restores whatever size the last run left it at, and a
       short window puts the sheet's own buttons below the fold. */
    const wantW = Number(req.w || 1280);
    const wantH = Number(req.h || 960);
    const b0 = w.getBounds();
    if (w.isMaximized()) w.unmaximize();
    w.setContentSize(wantW, wantH);
    await sleep(400);
    const b1 = w.getBounds();
    let page = { iw: 0, ih: 0 };
    try { page = await w.webContents.executeJavaScript('({ iw: window.innerWidth, ih: window.innerHeight })', true); } catch (e) { }
    const ok = Math.abs(page.iw - wantW) <= 2 && Math.abs(page.ih - wantH) <= 2;
    return { ok: ok, value: { w: b1.width, h: b1.height, iw: page.iw, ih: page.ih }, error: ok ? undefined : ('the window would not take the size: asked ' + wantW + 'x' + wantH + ', it is ' + b1.width + 'x' + b1.height) };
  }
  if (t === 'mouse') {
    const type = String(req.type || 'mouseMoved');
    const press = type === 'mousePressed';
    const rel = type === 'mouseReleased';
    const p = {
      type: type, x: x, y: y,
      button: String(req.button || 'left'),
      buttons: Number(req.buttons != null ? req.buttons : (press ? 1 : 0)),
      clickCount: Number(req.clickCount != null ? req.clickCount : ((press || rel) ? 1 : 0))
    };
    if (req.modifiers) p.modifiers = Number(req.modifiers);
    if (type === 'mouseWheel') { p.deltaX = Number(req.dx || 0); p.deltaY = Number(req.dy || 0); }
    let hit = null;
    if (press) {
      const aim = global.__probeAim;
      const sel = aim && Math.abs(aim.x-x)<3 && Math.abs(aim.y-y)<3 ? aim.sel : '';
      hit = await w.webContents.executeJavaScript('(() => { const e = document.elementFromPoint('+x+','+y+'); const target = '+JSON.stringify(sel)+'; const t = target ? document.querySelector(target) : e; if (!e || !t) return {landed:false, x:'+x+', y:'+y+', why:"no element at point"}; const c=getComputedStyle(t); return {tag:e.tagName, cls:String(e.className||""), id:e.id, x:'+x+', y:'+y+', aim:target||"page point", opacity:c.opacity, landed: Number(c.opacity)>0 && c.pointerEvents!=="none" && (t===e || t.contains(e)), why:"hit test and opacity"}; })()', true);
      line('presses.log', JSON.stringify({at:Date.now(), hit}));
      if (!hit || !hit.landed) return {ok:false, hit, error:'press did not land: '+JSON.stringify(hit)};
    }
    /* When a measurement asks for it, the page stamps each press and release
       into its own clock, so a press beat can be read against the row's frames
       instead of against the probe's sleep timings. */
    if (type === 'mousePressed' || type === 'mouseReleased') {
      try {
        await w.webContents.executeJavaScript('(() => { if (!window.__pressMarks) return false; window.__pressMarks.push({ type: ' + JSON.stringify(type) + ', t: performance.now(), x: ' + x + ', y: ' + y + ' }); return true; })()', true);
      } catch (e) { }
    }
    await dbg.sendCommand('Input.dispatchMouseEvent', p);
    return { ok: true, hit: hit };
  }
  if (t === 'key') {
    const p = {
      type: String(req.type || 'keyDown'),
      key: String(req.key || ''),
      code: String(req.code || req.key || ''),
      windowsVirtualKeyCode: Number(req.keyCode || 0),
      nativeVirtualKeyCode: Number(req.keyCode || 0)
    };
    if (req.text) { p.text = String(req.text); p.unmodifiedText = String(req.text); }
    if (req.modifiers) p.modifiers = Number(req.modifiers);
    await dbg.sendCommand('Input.dispatchKeyEvent', p);
    return { ok: true };
  }
  if (t === 'insert') {
    await dbg.sendCommand('Input.insertText', { text: String(req.text || '') });
    return { ok: true };
  }
  if (t === 'eval') {
    const v = await Promise.race([
      w.webContents.executeJavaScript(String(req.code || 'true'), true),
      new Promise((res) => setTimeout(() => res({ __probeTimeout: true }), 4000))
    ]);
    if (v && v.__probeTimeout === true) return { ok: false, error: 'the page did not answer within 4 s' };
    return { ok: true, value: v };
  }
  return { ok: false, error: 'unknown action ' + t };
}

const PROBE = `(() => {
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null;
    const b = e.getBoundingClientRect();
    if (!b.width || !b.height) return null;
    return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
  const n = (sel) => document.querySelectorAll(sel).length;
  const ph = document.querySelector('.ph');
  const view = document.querySelector('.view.active, .view.on');
  const ddList = document.querySelector('#view-movies .dd-list');
  const inView = (b) => b && b.width > 40 && b.height > 40 && b.top >= 0 && b.left >= 0 &&
                       b.bottom <= window.innerHeight && b.right <= window.innerWidth;
  let card0 = null;
  let searchCard0 = null;
  let searchCards = [];
  for (const c of document.querySelectorAll('#view-search .poster')) {
    const b = c.getBoundingClientRect();
    if (!inView(b)) continue;
    const kind = String(c.dataset.kind || c.dataset.type || (c.closest('.chan-card') ? 'channel' : ''));
    const nm = (() => { const q = c.querySelector('.poster-cap b'); return q ? String(q.textContent || '').trim() : ''; })();
    searchCards.push({ rect: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)], kind: kind, name: nm });
    if (!searchCard0) searchCard0 = [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
  }
  for (const c of document.querySelectorAll('#view-home .poster, #view-home .t10-card, #view-home .chan-card')) {
    const b = c.getBoundingClientRect();
    if (inView(b)) { card0 = [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; break; }
  }
  /* The More like this row, and a trace of every sheet that has been open:
     how many cards it held at each sample, how long until it first filled, and
     which titles, so two sheets can be compared card for card. */
  const detOpen = !!((document.querySelector('#detail .detail-body-wrap') || document.querySelector('#detail .detail-inner')) && !(document.querySelector('#detail') || {}).classList.contains?.('hidden'));
  const moreBox = document.querySelector('#detail #more-row');
  const moreCards = moreBox ? [...moreBox.querySelectorAll('.poster')] : [];
  const moreNames = moreCards.map((c) => { const b = c.querySelector('.poster-cap b'); return b ? String(b.textContent || '').trim() : ''; });
  const moreIds = moreCards.map((c) => String(c.getAttribute('data-id') || ''));
  const mt = window.__mltTrace || (window.__mltTrace = { episodes: 0, cur: null, all: [] });
  if (detOpen && !mt.cur) {
    mt.episodes++;
    mt.cur = { n: mt.episodes, start: Date.now(), samples: 0, firstCount: null, minCount: 999, maxCount: 0, filledAfterMs: null, names: [], ids: [] };
  }
  if (!detOpen && mt.cur) { if (mt.all.length < 8) mt.all.push(mt.cur); mt.cur = null; }
  if (mt.cur) {
    mt.cur.samples++;
    const mc = moreCards.length;
    if (mt.cur.firstCount === null) mt.cur.firstCount = mc;
    if (mc < mt.cur.minCount) mt.cur.minCount = mc;
    if (mc > mt.cur.maxCount) mt.cur.maxCount = mc;
    if (mc > 0 && mt.cur.filledAfterMs === null) mt.cur.filledAfterMs = Date.now() - mt.cur.start;
    if (mc > 0) { mt.cur.names = moreNames.slice(0, 14); mt.cur.ids = moreIds.slice(0, 14); }
  }
  return {
    ts: Date.now(),
    dpr: window.devicePixelRatio, iw: window.innerWidth, ih: window.innerHeight,
    boot: (document.getElementById('boot') || {}).className || '',
    shell: (document.getElementById('shell') || {}).className || '',
    view: view ? view.id : '',
    posters: n('#view-home .poster'), rows: n('#view-home .row'),
    moviePosters: n('#view-movies .poster'), liveCards: n('#view-live .chan-card'),
    detailOpen: !!((document.querySelector('#detail .detail-body-wrap') || document.querySelector('#detail .detail-inner')) && !(document.querySelector('#detail') || {}).classList.contains?.('hidden')),
    castCards: n('#cast-row .cast-card'), castFaces: n('#cast-row .cast-face img'),
    firstActor: (document.querySelector('#cast-row .cast-card') || {}).dataset ? document.querySelector('#cast-row .cast-card').dataset.actor : '',
    actorCount: (document.querySelector('#actor-count') || {}).textContent || '',
    actorGrid: n('#actor-grid .poster'), actorFace: n('.actor-face img'),
    actorEmpty: (document.querySelector('#actor-grid .actor-empty') || {}).textContent || '',
    searchCards: n('#view-search .poster'),
    /* The player keeps its markup after it closes: player.js only adds the
       hidden class to the host. So an element that exists is not a player that
       is up, and every gate that means "the player is open" asks this. */
    playerOpen: (() => {
      const h = document.getElementById('player');
      return !!h && !h.classList.contains('hidden') && !!h.querySelector('#pl-video');
    })(),
    /* What is actually the thing on screen: the home view with nothing over it.
       A check that judges pixels reads this first. */
    homeShowing: (() => {
      const p = document.getElementById('player'), d = document.getElementById('detail');
      const covered = (!!p && !p.classList.contains('hidden')) || (!!d && !d.classList.contains('hidden'));
      return !!(view && view.id === 'view-home') && !covered;
    })(),
    playerUI: !!document.querySelector('.player.show-ui'),
    /* What a viewer would see at boot: no player, no video element, and no call
       to Player.play. The build that failed at 06:30 opened straight into its
       full-screen player from the billboard's own background attempt. */
    playerVideos: n('#player video'),
    playerHidden: (() => { const h = document.getElementById('player'); return !h || h.classList.contains('hidden'); })(),
    plPlays: (window.__probePlays || 0),
    /* Where the back button's hit area actually ends, asked of the page itself
       in CSS space: for each offset past the drawn circle's right edge, which
       element is at that point. 'B' means the point belongs to the button. */
    /* What the trailer sheet is doing, read from the app's own objects: the
       player's clock, its state code, its error code, and the caption. */
    trailer: (() => {
      const w = document.querySelector('.trailer-modal');
      if (!w) return { open: false };
      const stage = w.querySelector('.tm-stage');
      const ifr = stage ? stage.querySelector('iframe') : null;
      const vid = stage ? stage.querySelector('video') : null;
      const cap = w.querySelector('.tm-kind');
      const cur = (window.Trailer && window.Trailer.current) || null;
      let time = null, state = null, states = null, err = null;
      try { if (cur && cur.player && cur.player.getCurrentTime) { time = cur.player.getCurrentTime(); state = cur.player.getPlayerState ? cur.player.getPlayerState() : null; } } catch (e) { time = 'threw'; }
      try { if (cur && cur.states) states = cur.states.slice(-8); } catch (e) {}
      try { if (cur && cur.ytError != null) err = cur.ytError; } catch (e) {}
      return {
        open: true,
        kind: cap ? String(cap.textContent || '').trim() : '',
        title: (w.querySelector('.tm-cap b') || {}).textContent || '',
        iframe: ifr ? String(ifr.src || '').slice(0, 200) : '',
        iframeBox: ifr ? [ifr.offsetWidth, ifr.offsetHeight] : null,
        videoSrc: vid ? String(vid.currentSrc || vid.src || '').slice(0, 160) : '',
        ytMsgs: window.__ytMsgs || 0,
        time: time, state: state, states: states, err: err,
        lastError: (window.Trailer && window.Trailer.lastError) || '',
        stageText: stage ? String(stage.innerText || '').trim().slice(0, 140) : ''
      };
    })(),
    /* The trailer state as the user sees it: the caption, everything that is
       visibly clickable in it, and any spinner or play button. Read by text and
       visibility rather than by class names the app is free to change, so the
       probe keeps working when the trailer markup is rewritten. */
    trailerUI: (() => {
      const w = document.querySelector('.trailer-modal');
      const empty = { open: false, kind: '', stageText: '', modalText: '', hasIframe: false, hasVideo: false,
                      stageCls: '', controls: [], spinners: [], playish: [] };
      if (!w) return empty;
      const stage = w.querySelector('.tm-stage');
      const vis = (e) => { try { const cs = getComputedStyle(e); const b = e.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01 && b.width > 2 && b.height > 2; } catch (er) { return false; } };
      const lab = (e) => String(e.innerText || e.textContent || e.getAttribute('aria-label') || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      const box = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
      const ctrls = [];
      for (const e of w.querySelectorAll('button, [role=button], a[href], .btn, [class*=btn], [data-tm]')) {
        if (!vis(e)) continue;
        ctrls.push({ text: lab(e), cls: String(e.className || '').slice(0, 50), rect: box(e) });
      }
      const spins = [];
      for (const e of w.querySelectorAll('[class*=spin], [class*=load], [class*=skel], [class*=wait], [class*=buffer], [role=progressbar], progress')) {
        if (!vis(e)) continue;
        const b2 = e.getBoundingClientRect();
        const cs3 = getComputedStyle(e);
        const round = (parseFloat(cs3.borderTopLeftRadius) || 0) >= Math.min(b2.width, b2.height) * 0.4;
        const anim = cs3.animationName && cs3.animationName !== 'none';
        if (!round && !anim) continue;
        if (b2.width > Math.max(120, (stage ? stage.getBoundingClientRect().width : 900) * 0.2)) continue;
        spins.push({ cls: String(e.className || '').slice(0, 50), text: lab(e) });
      }
      const plays = [];
      for (const e of (stage || w).querySelectorAll('[class*=play], [aria-label*=lay], [title*=lay], .tm-play, [data-play]')) {
        if (!vis(e)) continue;
        plays.push({ cls: String(e.className || '').slice(0, 50), text: lab(e) });
      }
      const kind = w.querySelector('.tm-kind');
      return {
        open: true,
        kind: kind ? String(kind.textContent || '').trim() : '',
        stageText: stage ? String(stage.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 220) : '',
        modalText: String(w.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300),
        hasIframe: !!(stage && stage.querySelector('iframe')),
        hasVideo: !!(stage && stage.querySelector('video')),
        stageCls: stage ? String(stage.className || '') : '',
        controls: ctrls, spinners: spins, playish: plays
      };
    })(),
    /* The billboard picture: its own pixels against the box it is drawn in.
       A 300x450 poster stretched over a 1900px hero is what "blurry" means, so
       the numbers are read here rather than judged from a screenshot alone. */
    heroTitle: (() => { const h = document.querySelector('#view-home .hero h1') || document.querySelector('.hero h1'); return h ? String(h.textContent || '').trim() : ''; })(),
    /* The sheet draws its title as a logo: drawLogo replaces the h1's children
       with an <img alt="name">, so textContent is empty on a sheet that plainly
       shows its title. The alt is the name the app painted, so it is read here. */
    detailTitle: (() => { const h = document.querySelector('#detail h1'); if (!h) return ''; const t = String(h.textContent || '').trim(); if (t) return t; const im = h.querySelector('img'); return im ? String(im.alt || '').trim() : ''; })(),
    detailCta: (() => { const c = document.querySelector('#detail .cta'); return c ? String(c.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) : ''; })(),
    hero: (() => {
      const h = document.querySelector('#view-home .hero') || document.querySelector('.hero');
      const a = h ? h.querySelector('.hero-art') : null;
      const img = a ? a.querySelector('img') : null;
      const vid = a ? a.querySelector('video') : null;
      if (!img) return { present: false, art: !!a, video: !!vid };
      const b = img.getBoundingClientRect();
      return {
        present: true, video: !!vid,
        src: String(img.currentSrc || img.src || '').slice(0, 160),
        nw: img.naturalWidth || 0, nh: img.naturalHeight || 0,
        cls: img.className || '',
        portrait: (img.dataset && img.dataset.portrait) || '',
        boxW: Math.round(b.width), boxH: Math.round(b.height)
      };
    })(),
    /* Every Top 10 row on the home view, plus a sticky record of whether any
       card was ever blank at any sample since the app started. A card is blank
       when neither a loaded picture nor an initials tile is showing. */
    t10: (() => {
      const rows = [];
      for (const sec of document.querySelectorAll('#view-home .shelf')) {
        const row = sec.querySelector('.t10-row');
        if (!row) continue;
        const cards = [];
        for (const c of row.querySelectorAll('.t10-card')) {
          const art = c.querySelector('.t10-art');
          const img = art ? art.querySelector('img') : null;
          const fb = art ? art.querySelector('.art-fallback') : null;
          const cs = fb ? getComputedStyle(fb) : null;
          const imgShown = !!(img && img.style.display !== 'none' && (img.naturalWidth || 0) > 0);
          const fbShown = !!(cs && cs.display !== 'none');
          cards.push({
            name: ((c.querySelector('.t10-cap b') || {}).textContent || '').trim(),
            id: (c.dataset && c.dataset.id) || '', kind: (c.dataset && c.dataset.open) || '',
            nw: img ? (img.naturalWidth || 0) : 0,
            imgShown: imgShown, fallbackShown: fbShown,
            initials: fb ? String(fb.textContent || '').trim() : '',
            blank: !imgShown && !fbShown
          });
        }
        rows.push({
          label: ((sec.querySelector('.shelf-head h2') || {}).textContent || '').trim(),
          sub: ((sec.querySelector('.shelf-head .more') || {}).textContent || '').trim(),
          count: cards.length, cards: cards
        });
      }
      const hist = window.__t10Hist || (window.__t10Hist = { samples: 0, maxBlank: 0, maxRows: 0, labels: [] });
      hist.samples++;
      if (rows.length > hist.maxRows) { hist.maxRows = rows.length; hist.labels = rows.map((x) => x.label); }
      let bl = 0;
      for (const r of rows) for (const c of r.cards) if (c.blank) bl++;
      if (bl > hist.maxBlank) hist.maxBlank = bl;
      return { rows: rows, hist: hist };
    })(),
    /* The hover panel: whether hovering a card plays something, what it plays,
       and whether the clock moves. A still frame and a playing clip look the
       same in a screenshot, so the numbers are what separate them. */
    hoverPanel: (() => {
      const panel = document.querySelector('.ph');
      if (!panel || !panel.classList.contains('on')) return { on: false };
      const vid = panel.querySelector('video');
      const ifr = panel.querySelector('iframe');
      const art = panel.querySelector('.ph-art');
      const act = (window.Preview && window.Preview.active) || null;
      return {
        on: true,
        video: !!vid,
        videoCount: panel.querySelectorAll('video').length,
        iframe: !!ifr,
        videoSrc: vid ? String(vid.currentSrc || vid.src || '').slice(0, 120) : '',
        videoHost: vid ? (() => { try { return new URL(vid.currentSrc || vid.src || '', location.href).host; } catch (e) { return ''; } })() : '',
        time: vid ? Math.round((vid.currentTime || 0) * 10) / 10 : null,
        paused: vid ? !!vid.paused : null,
        readyState: vid ? vid.readyState : null,
        iframeSrc: ifr ? String(ifr.src || '').slice(0, 140) : '',
        artMode: art ? String(art.getAttribute('data-mode') || '') : '',
        ytMsgs: window.__ytMsgs || 0,
        tier: act ? String(act.tier || '') : '',
        mode: act ? String(act.mode || '') : '',
        previewEnabled: (window.App && window.App.settings) ? (window.App.settings.preview !== false) : null,
        pending: (window.Preview && window.Preview.pending) || '',
        failedKeys: (window.Preview && window.Preview.failed) ? Object.keys(window.Preview.failed).slice(0, 6) : [],
        lastError: (window.Trailer && window.Trailer.lastError) || ''
      };
    })(),
    /* The trailer as it now arrives: not always in the modal any more. On
       1.2.2 the resolved trailer plays in the app's own player, and the player's
       subtitle is what says Preview or Trailer. Read both surfaces so a verdict
       describes the one the user actually got. */
    trailerPlayer: (() => {
      const host = document.querySelector('#player');
      const vid = document.querySelector('#pl-video');
      const open = !!(host && vid && !host.classList.contains('hidden'));
      if (!open) return { open: false, subtitle: '', title: '', time: null, readyState: null, paused: null, controls: [], spinners: [], fullscreen: !!document.fullscreenElement };
      const vis = (e) => { try { const cs = getComputedStyle(e); const b = e.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01 && b.width > 2 && b.height > 2; } catch (er) { return false; } };
      const lab = (e) => String(e.innerText || e.textContent || e.getAttribute('aria-label') || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      const ctrls = [];
      for (const e of host.querySelectorAll('button, [role=button], [class*=btn]')) {
        if (vis(e)) ctrls.push({ text: lab(e), cls: String(e.className || '').slice(0, 50) });
      }
      /* A buffering ring, not a buffered-range bar. [class*=buf] on its own
         matches the thin bar that shows how much is buffered, which is on
         screen the whole time a film plays; counting that as a spinner is how a
         playing trailer got called a hang. A spinner is round or animated and
         small next to the picture. */
      const spins = [];
      for (const e of host.querySelectorAll('[class*=spin], [class*=load], [class*=skel], [class*=wait], [class*=buffer], [role=progressbar], progress')) {
        if (!vis(e)) continue;
        const b = e.getBoundingClientRect();
        const cs2 = getComputedStyle(e);
        const round = (parseFloat(cs2.borderTopLeftRadius) || 0) >= Math.min(b.width, b.height) * 0.4;
        const anim = cs2.animationName && cs2.animationName !== 'none';
        if (!round && !anim) continue;
        if (b.width > Math.max(120, host.getBoundingClientRect().width * 0.2)) continue;
        spins.push({ cls: String(e.className || '').slice(0, 50), text: lab(e) });
      }
      /* Which source won, as the app itself reports it. The build side is
         adding this; until it lands every candidate is empty and the verdict
         falls back to what the pixels and the caption show. Any of these
         locations is read, and the one that answered is named. */
      const srcCands = [];
      const push = (k, v) => { const t = String(v == null ? '' : v).trim(); if (t) srcCands.push([k, t]); };
      try { push('App.player.source', window.App && App.player && App.player.source); } catch (er) { }
      try { push('App.playerState.source', window.App && App.playerState && App.playerState.source); } catch (er) { }
      try { push('App.lastTrailer.source', window.App && App.lastTrailer && App.lastTrailer.source); } catch (er) { }
      try { push('#player data-source', host.dataset && host.dataset.source); } catch (er) { }
      try { push('#pl-video data-source', vid.dataset && vid.dataset.source); } catch (er) { }
      const sub = document.querySelector('#pl-sub2');
      const ttl = document.querySelector('.pl-title b');
      return {
        open: true,
        subtitle: sub ? String(sub.textContent || '').trim() : '',
        title: ttl ? String(ttl.textContent || '').trim() : '',
        time: Math.round((vid.currentTime || 0) * 10) / 10,
        readyState: vid.readyState, paused: !!vid.paused,
        /* The player asks for fullscreen when it opens, so Escape is two
           presses in the shipped code: one to leave fullscreen, one to close.
           Reading it here is what tells the two apart from "Escape is dead". */
        fullscreen: !!document.fullscreenElement,
        controls: ctrls, spinners: spins,
        playedSourceKey: srcCands.length ? srcCands[0][0] : '',
        playedSource: srcCands.length ? srcCands[0][1] : '',
        playedSourceAll: srcCands.map((c) => c[0] + '=' + c[1]).join(' | ')
      };
    })(),
    /* Where the hover panel sits over the card it belongs to: for a few points
       down that card, which element is on top. This answers "does the panel
       swallow the click a person makes on the card they are hovering", which a
       screenshot cannot answer and a click result alone can mislead about. */
    cardHitMap: (() => {
      const panel = document.querySelector('.ph');
      const on = !!(panel && panel.classList.contains('on'));
      const card = searchCard0 || card0;
      if (!card) return { on: on, card: null, points: [] };
      const at = (fx, fy) => {
        const e = document.elementFromPoint(card[0] + card[2] * fx, card[1] + card[3] * fy);
        if (!e) return 'none';
        const inPanel = !!(panel && panel.contains(e));
        const inCard = !!(e.closest && e.closest('.poster, .t10-card, .chan-card'));
        return e.tagName.toLowerCase() + '.' + String(e.className || '').split(' ')[0] +
               (inPanel ? ' [hoverpanel]' : '') + (inCard ? ' [card]' : '');
      };
      return { on: on, card: card,
               points: [[0.18, at(0.5, 0.18)], [0.3, at(0.5, 0.3)], [0.5, at(0.5, 0.5)], [0.7, at(0.5, 0.7)]] };
    })(),
    mlt: { present: !!moreBox, count: moreCards.length, names: moreNames.slice(0, 14), ids: moreIds.slice(0, 14) },
    mltTrace: mt,
    plTopOpacity: (() => { const t = document.querySelector('.pl-top'); return t ? getComputedStyle(t).opacity : ''; })(),
    hitBackCentre: (() => {
      const b = document.querySelector('#pl-back');
      if (!b) return '';
      const r = b.getBoundingClientRect();
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!e) return 'none';
      return (e === b || b.contains(e)) ? 'B' : (e.tagName.toLowerCase() + '.' + String(e.className || '').split(' ')[0]);
    })(),
    ringMap: (() => {
      const b = document.querySelector('#pl-back');
      if (!b) return '';
      const r = b.getBoundingClientRect();
      const cy = r.top + r.height / 2;
      const out = [];
      for (let off = -2; off <= 12; off++) {
        const e = document.elementFromPoint(r.right + off, cy);
        let tag = '-';
        if (e) tag = (e === b || b.contains(e)) ? 'B' : (e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : ''));
        out.push(off + ':' + tag);
      }
      return out.join(' ');
    })(),
    /* The shelf's own scroll position, so the probe can measure a glide's
       curve and whether a press on the arrow interrupts it. */
    /* Every shelf, not only the first one: the arrow lives on whichever row is
       long enough to overflow, and reading only the first wrap reported "no
       arrow on screen" while later rows had one. Opacity comes back too, so a
       hover-only arrow can be told from a missing one. */
    /* Every shelf arrow on the page and where it lives. The home rows carry
       none today, so this line is how a future build that adds them shows up. */
    arrowCensus: (() => {
      const rows = [...document.querySelectorAll('.shelf, .shelf-wrap')];
      const out = [];
      for (const w of rows) {
        const n = w.querySelectorAll('.shelf-arrow').length;
        const head = String((w.querySelector('.shelf-head h2') || {}).textContent || '').trim();
        const where = w.closest('#detail') ? ('detail sheet: ' + head) : ('home: ' + head);
        out.push(where + '=' + n);
      }
      return { total: document.querySelectorAll('.shelf-arrow').length, rows: out };
    })(),
    shelf: (() => {
      const rr = (e) => { if (!e) return null; const b = e.getBoundingClientRect();
        if (!b.width || !b.height) return null; return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
      const wraps = [...document.querySelectorAll('.shelf-wrap, .shelf')];
      const withArrow = [];
      for (const w of wraps) {
        const nx = w.querySelector('.shelf-arrow-next');
        if (!nx) continue;
        withArrow.push({ w: w, nx: nx, pv: w.querySelector('.shelf-arrow-prev') });
      }
      const pick = withArrow.find((x) => !x.nx.classList.contains('is-off') && rr(x.nx)) || withArrow[0] || null;
      if (!pick) return { ok: false, wraps: wraps.length, arrows: withArrow.length };
      const row = pick.w.querySelector('.row');
      const cs = getComputedStyle(pick.nx);
      return { ok: true,
        wraps: wraps.length, arrows: withArrow.length,
        left: row ? Math.round(row.scrollLeft) : -1,
        max: row ? Math.round(row.scrollWidth - row.clientWidth) : -1,
        next: rr(pick.nx), prev: rr(pick.pv),
        nextOff: pick.nx.classList.contains('is-off'),
        prevOff: !!(pick.pv && pick.pv.classList.contains('is-off')),
        nextOpacity: Number(cs.opacity), nextDisplay: cs.display,
        nextClass: String(pick.nx.className).slice(0, 60) };
    })(),
    /* The billboard print's own transform. Two identical pictures four seconds
       apart are only a frozen billboard if this number did not move either; if
       it moved and the bytes did not, the capture is what is stale. */
    heroPrint: (() => {
      const el = document.querySelector('#view-home .hero-art') || document.querySelector('#view-home .hero');
      if (!el) return { ok: false };
      const reduce = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return null; } })();
      const t = getComputedStyle(el).transform;
      const m = /matrix\(([^)]+)\)/.exec(t);
      let scale = null;
      if (m) { const n = m[1].split(',').map(Number); scale = n.length >= 4 ? Math.round(Math.sqrt(n[0] * n[0] + n[1] * n[1]) * 10000) / 10000 : null; }
      return { ok: true, transform: String(t).slice(0, 60), scale: scale, cls: String(el.className || '').slice(0, 40), reduce: reduce };
    })(),
    /* The row's scroll position, sampled inside the page every 40 ms, so a
       glide's curve does not depend on how often this state file can be read.
       Every sample carries a sequence number, so a reader can ask for the ones
       after a point it marked. */
    now: Math.round(performance.now()),
    at: Date.now(),
    frames: window.__frameCount || 0,
    shelfSeq: (window.__shelfSampler ? window.__shelfSampler.seq : 0),
    shelfTrace: (window.__shelfSampler ? window.__shelfSampler.buf.slice(-160) : []),
    /* The sheet itself: whether it is up, whether its close button exists and
       is visible, whether a title or a spinner is painted, and the title as a
       data attribute when the app sets one. 'Sheet open' with a spinner and no
       close button is a different fault from a close button that does nothing. */
    detailState: (() => {
      const d = document.getElementById('detail');
      if (!d) return { open: false };
      const open = !d.classList.contains('hidden');
      /* The sheet's own way out is a back button ([data-back-detail]); the
         close selector is kept separate because both have existed. */
      const bb = d.querySelector('[data-back-detail]');
      const bbBox = bb ? bb.getBoundingClientRect() : null;
      const bbVis = !!bbBox && bbBox.width > 2 && bbBox.height > 2 && getComputedStyle(bb).display !== 'none' && Number(getComputedStyle(bb).opacity) > 0.05;
      const cb = d.querySelector('[data-close-detail]');
      let closeVis = false, closeRect = null;
      if (cb) {
        const b = cb.getBoundingClientRect();
        const cs = getComputedStyle(cb);
        closeVis = b.width > 2 && b.height > 2 && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
        closeRect = [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
      }
      const h = d.querySelector('.detail-head h1, .detail-title h1, .detail-title, h1, h2');
      const img = h ? h.querySelector('img') : null;
      const spins = [...d.querySelectorAll('[class*=spin],[class*=load],progress')].filter((e) => {
        const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2; }).length;
      return { open: open, backButton: !!bb, backVisible: bbVis, backRect: bbBox ? [Math.round(bbBox.left), Math.round(bbBox.top), Math.round(bbBox.width), Math.round(bbBox.height)] : null,
        closeButton: !!cb, closeVisible: closeVis, closeRect: closeRect,
        titleText: h ? String(h.textContent || '').trim().slice(0, 80) : '',
        titleImage: img ? String(img.currentSrc || img.src || '').slice(0, 90) : '',
        titleAttr: String(d.dataset.title || ''), kindAttr: String(d.dataset.kind || ''),
        spinners: spins,
        buttons: [...d.querySelectorAll('button')].slice(0, 8).map((b) => (String(b.textContent || '').trim().slice(0, 14) || '(no text)') + ' [' + Object.keys(b.dataset).map((k) => k + '=' + b.dataset[k]).join(' ') + ']') };
    })(),
    /* The first shelf's own header and the titles in it, so a populated
       snapshot can be told from a shelf that renders nothing. */
    shelfInfo: (() => {      const secs = [...document.querySelectorAll('.shelf')];
      const headers = secs.map((x) => String((x.querySelector('.shelf-head h2') || {}).textContent || '').trim());
      const sec = secs.find((x) => /trending/i.test(String((x.querySelector('.shelf-head h2') || {}).textContent || '')));
      if (!sec) return { ok: false, headers: headers };
      const titles = [...sec.querySelectorAll('.poster-cap b')].map((e) => String(e.textContent || '').trim()).filter(Boolean);
      return { ok: true, headers: headers, header: 'Trending now', count: titles.length, titles: titles.slice(0, 10) };
    })(),
    /* What the trailer picker is showing at the moment it is read. */
    picker: (() => {
      const p = document.querySelector('.pl-picker');
      if (!p || p.hidden) return { open: false };
      const groups = [...p.querySelectorAll('.pk-group')];
      const heads = groups.map((g) => String((g.querySelector('.pk-head b') || {}).textContent || '').trim()).slice(0, 8);
      const rows = p.querySelectorAll('.pk-row').length;
      const states = [...p.querySelectorAll('.pk-state')].map((e) => String(e.textContent || '').trim()).slice(0, 6);
      const spins = [...p.querySelectorAll('[class*=spin],[class*=load],progress')].filter((e) => {
        const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2; }).length;
      const b = p.getBoundingClientRect();
      return { open: true, groups: groups.length, heads, rows, states, spinners: spins,
        rect: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)],
        text: String(p.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 140) };
    })(),
    /* The card caption: how tall it is, how many lines the meta line takes and
       whether it overflows its own box, which is what the clamp is for. */
    /* The caption on the card with the longest title on screen, because a clamp
       test on a caption with no text cannot fail. It reports the words it
       measured, whether the title was actually cut, and whether the cut is an
       ellipsis, so the verdict can be checked against the pixels. */
    caption: (() => {
      const onScreen = (e) => {
        const b = e.getBoundingClientRect();
        return b.width >= 40 && b.height >= 10 && b.top >= 0 && b.left >= 0 &&
               b.bottom <= window.innerHeight && b.right <= window.innerWidth;
      };
      /* Every card that draws a caption draws it the same way: a <b> title and
         a <span> line under the art. The Top 10 cards use .t10-cap and the
         Continue watching cards .cw-cap, so all three are read here rather than
         the poster caption alone. */
      const caps = [...document.querySelectorAll('.poster-cap, .t10-cap, .cw-cap')].filter(onScreen);
      const cards = document.querySelectorAll('.poster, .t10-card, .cw-card').length;
      if (!caps.length) return { ok: false, why: 'no caption is fully inside the viewport', cards: cards, drawn: document.querySelectorAll('.poster-cap, .t10-cap, .cw-cap').length };
      let best = null, bestLen = -1;
      for (const c of caps) {
        const b = c.querySelector('b');
        const t = b ? String(b.textContent || '').trim() : '';
        if (t.length > bestLen) { bestLen = t.length; best = c; }
      }
      const cap = best;
      const meta = cap.querySelector('span');
      const ttl = cap.querySelector('b');
      const chipEl = [...cap.querySelectorAll('*')].find((e) => e !== ttl && e !== meta && String(e.textContent || '').trim());
      /* How many lines a run of text actually draws, read from the range's own
         client rects. Dividing the box height by lineHeight gave 15 lines in a
         15 px box when lineHeight computed to 'normal', which parseFloat reads
         as NaN: the old reading was an artefact of that fallback, not a fact
         about the caption. */
      const lineCount = (el) => {
        if (!el) return null;
        try {
          const rng = document.createRange();
          rng.selectNodeContents(el);
          const rects = [...rng.getClientRects()].filter((r) => r.height > 0);
          if (rects.length) return new Set(rects.map((r) => Math.round(r.top))).size;
        } catch (e) {}
        const lh = parseFloat(getComputedStyle(el).lineHeight);
        return lh ? Math.max(1, Math.round(el.getBoundingClientRect().height / lh)) : null;
      };
      const cb = cap.getBoundingClientRect();
      const mb = meta ? meta.getBoundingClientRect() : null;
      const tb = ttl ? ttl.getBoundingClientRect() : null;
      const cs = meta ? getComputedStyle(meta) : null;
      const ct = ttl ? getComputedStyle(ttl) : null;
      return { ok: true, count: caps.length,
        capW: Math.round(cb.width), capH: Math.round(cb.height),
        title: ttl ? String(ttl.textContent || '').trim().slice(0, 80) : '',
        titleH: tb ? Math.round(tb.height) : null,
        titleLines: lineCount(ttl),
        titleLineHeight: ct ? String(ct.lineHeight) : '',
        titleCut: ttl ? (ttl.scrollWidth > ttl.clientWidth + 1) : null,
        titleEllipsis: ct ? (String(ct.textOverflow || '') === 'ellipsis') : null,
        titleClamp: ct ? String(ct.webkitLineClamp || ct.lineClamp || '') : '',
        metaH: mb ? Math.round(mb.height) : null,
        metaLines: lineCount(meta),
        metaLineHeight: cs ? String(cs.lineHeight) : '',
        metaOverflow: meta ? (meta.scrollWidth > meta.clientWidth + 1) : null,
        metaText: meta ? String(meta.textContent || '').trim().slice(0, 60) : '',
        chip: chipEl ? String(chipEl.textContent || '').trim().slice(0, 24) : '' };
    })(),
    searchVal: (document.getElementById('search-input') || {}).value || '',
    phOn: !!(ph && ph.classList.contains('on')),
    phArtBg: (ph ? (getComputedStyle(ph.querySelector('.ph-art')).backgroundImage || '').slice(0, 90) : ''),
    phStillBg: (ph ? (getComputedStyle(ph.querySelector('.ph-still')).backgroundImage || '').slice(0, 90) : ''),
    phStillClass: (ph ? ph.querySelector('.ph-still').className : ''),
    ddOpen: !!(ddList && !ddList.hidden),
    ddOpts: n('#view-movies .dd-opt'),
    ddLabel: (document.querySelector('#view-movies .dd-label') || {}).textContent || '',
    clicks: window.__probeClicks || {},
    opens: window.__probeOpens || [],
    posterClicks: window.__probePosterClicks || 0,
    docClicks: window.__probeDocClicks || 0,
    lastClick: window.__probeLastClick || '',
    lastCard: window.__probeLastCard || null,
    hitWin: (() => {
      const out = {};
      for (const k of ['min', 'max', 'close']) {
        const el = document.querySelector('[data-win=' + k + ']');
        if (!el) { out[k] = 'absent'; continue; }
        const b = el.getBoundingClientRect();
        const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        out[k] = at ? (at.closest('[data-win]') === el ? 'itself' : 'other:' + at.tagName.toLowerCase() + '.' + String(at.className || '').replace(/\s+/g, '.').slice(0, 30)) : 'none';
      }
      return out;
    })(),
    hitSearchCard: (() => { if (!searchCard0) return ''; const e = document.elementFromPoint(searchCard0[0] + searchCard0[2] / 2, searchCard0[1] + searchCard0[3] / 2); return e ? (e.tagName.toLowerCase() + '.' + String(e.className || '').replace(/\s+/g, '.') + (e.closest('.poster') ? ' [poster]' : e.closest('.ph') ? ' [hoverpanel]' : '')) : 'none'; })(),
    winStates: window.__probeWinStates || 0,
    winSeq: window.__probeWinSeq || [],
    maxTitle: (document.querySelector('[data-win="max"]') || {}).title || '',
    rects: {
      max: r('[data-win="max"]'), min: r('[data-win="min"]'), close: r('[data-win="close"]'),
      search: r('#searchbox'), navHome: r('.nav [data-view="home"]'), navMovies: r('.nav [data-view="movies"]'),
      poster0: r('#view-home .poster'), card0: card0, searchCards: searchCards.slice(0, 8),
      heroMore: r('#view-home [data-open-detail]'), heroPlay: r('#view-home [data-open]'),
      ph: r('.ph'), phPlay: r('.ph [data-ph="play"]'), phOpen: r('.ph [data-ph="open"]'),
      detailPlay: r('[data-play]'), detailClose: r('[data-close-detail]'),
      plBack: r('#pl-back'), plVideo: r('#pl-video'),
      catBtn: r('#view-movies .cat-dd .dd-btn'), ddOpt0: r('#view-movies .dd-opt'),
      castCard0: r('#cast-row .cast-card'), detailBack: r('[data-back-detail]'),
      searchInput: r('#search-input'), searchCard0: searchCard0,
      detailTrailer: r('#detail [data-trailer]'), tmClose: r('.trailer-modal .tm-close'),
      plList: r('#pl-list'),
      mltRow: r('#detail #more-row .shelf-wrap') || r('#detail #more-row .row'),
      mltArrowNext: r('#detail #more-row .shelf-arrow-next')
    }
  };
})()`;

/* Counts clicks that actually arrive on a control, so "the click never landed"
   can be told apart from "the click landed and nothing happened". */
const HOOK = `(() => { try {
  const map = { max: '[data-win="max"]', plBack: '#pl-back', phPlay: '.ph [data-ph="play"]',
                phOpen: '.ph [data-ph="open"]', catBtn: '#view-movies .cat-dd .dd-btn',
                navMovies: '.nav [data-view="movies"]', navHome: '.nav [data-view="home"]',
                tmBrowser: '[data-tm-browser]', tmClose: '.trailer-modal [data-tm-close]',
                detailTrailer: '#detail [data-trailer]' };
  window.__probeClicks = window.__probeClicks || {};
  for (const k in map) {
    const e = document.querySelector(map[k]);
    if (e && !e.__probeHooked) {
      e.__probeHooked = 1;
      e.addEventListener('click', () => { window.__probeClicks[k] = (window.__probeClicks[k] || 0) + 1; }, true);
    }
  }
  if (window.Player && typeof window.Player.play === 'function' && !window.__probePlaysHooked) {
    window.__probePlaysHooked = 1;
    window.__probePlays = 0;
    const origPlay = window.Player.play;
    window.Player.play = function () { window.__probePlays++; return origPlay.apply(this, arguments); };
  }
  if (!window.__frameCount) {
    window.__frameCount = 0;
    const tick = () => { window.__frameCount++; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  if (!window.__shelfSampler) {
    window.__shelfSampler = { seq: 0, buf: [] };
    setInterval(() => {
      try {
        const rows = [...document.querySelectorAll('#detail #more-row .row, .shelf-wrap .row, .shelf .row')];
        const row = rows.find((r) => r.scrollWidth > r.clientWidth + 2);
        if (!row) return;
        const s = window.__shelfSampler;
        s.buf.push({ s: s.seq++, t: Math.round(performance.now()), l: Math.round(row.scrollLeft) });
        if (s.buf.length > 240) s.buf.shift();
      } catch (e) { }
    }, 40);
  }
  if (!window.__probeDocHooked) {
    window.__probeDocHooked = 1;
    window.__probePosterClicks = 0;
    window.__probeDocClicks = 0;
    window.__probeLastClick = '';
    document.addEventListener('click', (e) => {
      try {
        window.__probeDocClicks = (window.__probeDocClicks || 0) + 1;
        const t = e.target;
        window.__probeLastClick = t ? (t.tagName.toLowerCase() + '.' + String(t.className || '').replace(/\s+/g, '.')) : '';
        if (t && t.closest && t.closest('.poster')) {
          window.__probePosterClicks++;
          try {
            const c = t.closest('.poster');
            const shelf = c.closest('.shelf');
            const head = shelf ? String((shelf.querySelector('.shelf-head h2') || {}).textContent || '').trim() : '';
            const view = c.closest('[id^=view-]');
            window.__probeLastCard = {
              kind: String(c.dataset.kind || c.dataset.type || ''),
              kindFrom: (c.dataset.kind || c.dataset.type) ? 'card' : 'row',
              id: String(c.dataset.id || ''),
              name: String((c.querySelector('.poster-cap b') || {}).textContent || '').trim().slice(0, 60),
              row: head || (view ? view.id : ''),
              cls: String(c.className || '').slice(0, 60)
            };
          } catch (e) { }
        }
      } catch (er) {}
    }, true);
  }
  if (window.API && !window.__probeOpenHooked) {
    /* The renderer's route to the shell is API.openExternal (api.js), and the
       1.2.6 modal called API.open, which does not exist: hooking only the name
       one build happens to use would have reported "the renderer asked for
       nothing" for a press that never reached the app at all. Both names are
       recorded, plus the preload's own nova.open. */
    window.__probeOpenHooked = 1;
    window.__probeOpens = [];
    const wrapOpen = (obj, name) => {
      if (!obj || typeof obj[name] !== 'function' || obj[name].__probeWrapped) return;
      const orig = obj[name].bind(obj);
      const wrapped = function (u) {
        try { window.__probeOpens.push(String(u || '').slice(0, 160)); } catch (e) {}
        return orig.apply(null, arguments);
      };
      wrapped.__probeWrapped = 1;
      try { obj[name] = wrapped; } catch (e) {}
    };
    wrapOpen(window.API, 'open');
    wrapOpen(window.API, 'openExternal');
    if (window.nova) wrapOpen(window.nova, 'open');
  }
  if (window.nova && window.nova.onWinState && !window.__probeWinHooked) {
    window.__probeWinHooked = 1;
    window.__probeWinSeq = [];
    window.nova.onWinState((r) => {
      window.__probeWinStates = (window.__probeWinStates || 0) + 1;
      window.__probeWinSeq.push(!!(r && r.maximized));
      if (window.__probeWinSeq.length > 12) window.__probeWinSeq.shift();
    });
  }
} catch (e) {} return true; })()`;

/* What the app hands to the operating system, recorded in the main process.
   The app's own job ends at "open this exact url in the user's browser": the
   click asks the renderer to open it, the renderer asks main, main asks the
   shell. This records the last link of that chain with the url intact, so the
   hand-off can be proven on a machine that has no browser signed in, and the
   browser actually appearing stays a recorded fact rather than a requirement. */
try {
  const shellRef = require('electron').shell;
  if (shellRef && typeof shellRef.openExternal === 'function' && !shellRef.openExternal.__probeWrapped) {
    const origOpen = shellRef.openExternal.bind(shellRef);
    const wrapped = function (u, ...rest) {
      try { line('opens.log', String(u || '').slice(0, 300)); } catch (e) {}
      return origOpen(u, ...rest);
    };
    wrapped.__probeWrapped = 1;
    shellRef.openExternal = wrapped;
  }
} catch (e) { try { line('timeline.log', 'openExternalHookFailed\t' + (e && e.message)); } catch (e2) {} }

app.whenReady().then(async () => {
  try { line('userdata.log', app.getPath('userData')); } catch (e) {}
  /* What the app itself asks the network for, as it asks: this is the only
     honest answer to "did the player ever reach googlevideo" and "did the hero
     ever ask TMDB for a wide frame". Query strings are dropped and any key is
     redacted before anything is written down. */
  try {
    const ses = require('electron').session.defaultSession;
    ses.webRequest.onBeforeRequest((d, cb) => {
      try {
        const u = String(d.url || '');
        if (/googlevideo|ytimg|youtube|themoviedb|tmdb/i.test(u)) {
          const clean = u.replace(/(api_key|apikey)=[^&]*/gi, '$1=REDACTED').slice(0, 260);
          line('net.log', Date.now() + '\t' + (d.resourceType || '') + '\t' + clean);
        }
      } catch (e) {}
      cb({});
    });
  } catch (e) {}
  /* Two launches in one process would put two loops on the same request
     file, and one of them can take a request and answer nothing. Only the
     first loop runs; a second one says so and stops. */
  if (global.__driverLoop) { line('timeline.log', 'secondLoop\trefused'); return; }
  global.__driverLoop = 1;
  let w = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    w = BrowserWindow.getAllWindows()[0];
    if (w) break;
    await sleep(40);
  }
  if (!w) { line('timeline.log', 'noWindow'); return; }
  seen.window = Date.now();
  line('timeline.log', 'window\t' + seen.window);
  /* The gate measures the experience a viewer gets, so the machine's own
     accessibility setting must not be allowed to still the billboard and
     then be read as a frozen hero. Motion is emulated as allowed, and the
     page-side flag is printed beside the transforms so the reading can be
     checked rather than assumed. */
  let dbg = null;
  try {
    dbg = w.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    line('timeline.log', 'motionEmulated\tno-preference');
  } catch (e) { line('timeline.log', 'motionEmulateFailed\t' + (e && e.message)); }
  let beats = 0;
  for (;;) {
    if (++beats % 25 === 0) { try { line('timeline.log', 'beat\t' + beats + '\t' + Date.now()); } catch (e) { } }
    /* A hidden or minimised window throttles its own timers and its capture
       never answers, which is how a run loses ten shots and reads a page that
       is not moving. Nothing in this gate wants the window hidden, so it is
       brought back and the timeline says it happened. */
    try {
      if (w && !w.isDestroyed()) {
        if (w.isMinimized()) { w.restore(); line('timeline.log', 'winRestored\t' + Date.now()); }
        if (!w.isVisible()) { w.show(); w.focus(); line('timeline.log', 'winReshown\t' + Date.now()); }
      }
    } catch (e) { }
    try { await w.webContents.executeJavaScript(HOOK, true); } catch (e) {}
    let s = null;
    try { s = await w.webContents.executeJavaScript(PROBE, true); } catch (e) { s = null; }
    /* The window the app is actually using, from the app itself. Enumerating the
       desktop picks up the hidden IMDb warm-up reader the app opens ten seconds
       after load, and a hidden window has no rect: that is what put the gate on
       a 0x0 window while the real one was on screen the whole time. */
    try {
      const hb = w.getNativeWindowHandle();
      const hw = hb.length >= 8 ? hb.readBigUInt64LE(0).toString() : String(hb.readUInt32LE(0));
      write('window.json', { hwnd: hw, bounds: w.getBounds(), visible: w.isVisible(), minimized: w.isMinimized(), title: w.getTitle(), at: Date.now() });
    } catch (e) { }
    if (s) {
      if (!seen.firstPoster && s.posters > 0) { seen.firstPoster = Date.now(); line('timeline.log', 'firstPoster\t' + seen.firstPoster + '\t' + s.posters); }
      if (!seen.rowsReady && s.posters >= 12 && s.rows >= 3) { seen.rowsReady = Date.now(); line('timeline.log', 'rowsReady\t' + seen.rowsReady + '\t' + s.rows + '/' + s.posters); }
      s.firstWindow = seen.window; s.firstPoster = seen.firstPoster; s.rowsReady = seen.rowsReady;
      write('latest.json', s);
    }
    /* An action, taken into the page's own input pipeline. The probe writes
       act.req with what it wants done in CSS pixels and reads act.out back, so
       a press never depends on which window owns the foreground. */
    try {
      const reqPath = path.join(OUT, 'act.req');
      if (fs.existsSync(reqPath)) {
        let req = null;
        try { req = JSON.parse(fs.readFileSync(reqPath, 'utf8')); } catch (e) { req = null; }
        try { fs.unlinkSync(reqPath); } catch (e) { }
        if (req && req.id) {
          const tAct = Date.now();
          let out = { id: req.id, ok: false };
          try { out = Object.assign(out, await Promise.race([actRun(dbg, w, req), new Promise((res) => setTimeout(() => res({ ok: false, error: 'the action did not answer within 5 s' }), 5000))])); } catch (e) { out.error = String((e && e.message) || e); }
          out.ms = Date.now() - tAct;
          try { fs.writeFileSync(path.join(OUT, 'act.out'), JSON.stringify(out)); } catch (e) { }
          const hitTxt = (out.hit && out.hit.tag) ? ('\t' + out.hit.tag + (out.hit.id ? '#' + out.hit.id : '') + (out.hit.cls ? '.' + String(out.hit.cls).split(' ')[0] : '')) : '';
          line('timeline.log', 'actDone\t' + req.id + '\t' + (out.ok ? 'ok' : 'fail') + '\t' + out.ms + (out.error ? '\t' + String(out.error).slice(0, 80) : '') + hitTxt);
        }
      }
    } catch (e) { line('timeline.log', 'actFailed\t' + (e && e.message)); }
    /* Screenshot on request. The window can be wider than the runner's desktop
       (1920 on a 1024x768 screen), where a screen copy loses everything past
       the edge and PrintWindow hands back a stale frame; the app's own surface
       is complete and fresh either way. */
    try {
      const reqPath = path.join(OUT, 'shot.req');
      if (fs.existsSync(reqPath)) {
        const req = String(fs.readFileSync(reqPath, 'utf8') || '').replace(/[^\x21-\x7e]/g, '').trim();
        if (req && /^[A-Za-z0-9_.-]{1,80}$/.test(req)) {
          line('timeline.log', 'shotStart\t' + req + '\t' + Date.now());
          /* capturePage can hang, and while it hangs the whole loop stops:
             no state file, no samples, and every later read returns the same
             stale snapshot as if it were live. It gets a deadline and a note. */
          const cap = await Promise.race([
            w.capturePage(),
            new Promise((res) => setTimeout(() => res(null), 4000))
          ]);
          if (!cap) {
            line('timeline.log', 'shotTimeout\t' + req);
            try { fs.writeFileSync(path.join(OUT, req + '.fail'), 'the capture did not answer within 4 s'); } catch (e) { }
          } else {
            fs.writeFileSync(path.join(OUT, req + '.png'), cap.toPNG());
            const sz = cap.getSize();
            write(req + '.json', { name: req, w: sz.width, h: sz.height, at: Date.now() });
            line('timeline.log', 'shotDone\t' + req + '\t' + sz.width + 'x' + sz.height + '\t' + Date.now());
          }
        }
        try { fs.unlinkSync(reqPath); } catch (e) { }
      }
    } catch (e) { line('timeline.log', 'shotFailed\t' + (e && e.message)); }
    await sleep(Number(process.env.PROBE_INTERVAL || 180));
  }
}).catch((e) => line('timeline.log', 'driverFatal\t' + (e && e.message)));
