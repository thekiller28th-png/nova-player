'use strict';
/* Nova - helpers, icons, shared state. */
(function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  /* time-left for Continue watching: "42m left", "1h 12m left".
     Returns '' when the duration is unknown or the title is finished, so the
     card shows nothing rather than a broken string. */
  function fmtLeft(pos, dur) {
    pos = Number(pos) || 0; dur = Number(dur) || 0;
    if (!dur || !isFinite(dur) || dur <= 0) return '';
    const rem = dur - pos;
    if (!isFinite(rem) || rem <= 30) return '';
    const m = Math.round(rem / 60);
    if (m < 1) return 'under a minute left';
    if (m < 60) return m + 'm left';
    const h = Math.floor(m / 60), mm = m % 60;
    return h + 'h' + (mm ? ' ' + mm + 'm' : '') + ' left';
  }
  function isFinished(pos, dur) {
    pos = Number(pos) || 0; dur = Number(dur) || 0;
    return !!dur && isFinite(dur) && dur - pos <= 30;
  }
  /* runtime from whatever the provider sends: "5400", "90", "5400 secs",
     "01:30:00", "90 min". '' when it is missing or zero. */
  function fmtRuntime(v) {
    if (v == null || v === '') return '';
    let mins = 0;
    if (typeof v === 'number') mins = v > 1000 ? Math.round(v / 60) : v;
    else {
      const s = String(v).trim();
      const hms = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
      if (hms) {
        mins = hms[3] !== undefined ? Number(hms[1]) * 60 + Number(hms[2]) : Number(hms[1]) * 60 + Number(hms[2]);
      } else {
        const n = parseFloat(s.replace(/[^\d.]/g, ''));
        if (isFinite(n)) mins = /sec/i.test(s) || n > 1000 ? Math.round(n / 60) : Math.round(n);
      }
    }
    if (!mins || !isFinite(mins) || mins <= 0) return '';
    if (mins < 60) return mins + ' min';
    const h = Math.floor(mins / 60), m = mins % 60;
    return h + 'h' + (m ? ' ' + m + 'm' : '');
  }
  function fmtClock(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  function initials(name) {
    const raw = String(name || '?');
    const words = raw.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    /* Arabic has no capitals and its letters join, so two of them read as a
       syllable rather than as initials: a name in Arabic script gets one. */
    if (/[\u0600-\u06FF]/.test(raw)) return words[0][0];
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  function dayLabel(ts) {
    const d = new Date(ts * 1000);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  /* The gold palette and the rail-haze background only paint when <html>
     carries both t10 and v15: every one of those rules is written .v15 … and a
     missing class is a silent recolour, not an error. Say it out loud instead. */
  (function assertTheme() {
    try {
      const c = ' ' + (document.documentElement.className || '') + ' ';
      const missing = ['t10', 'v15'].filter((k) => c.indexOf(' ' + k + ' ') === -1);
      if (missing.length) console.error('[theme] <html> is missing ' + missing.join(', ') + ': the gold palette and the rail-haze background will not paint');
    } catch (e) {}
  })();

  const ICONS = {
    play: '<svg class="ic-play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h3.5v14H7zm6.5 0H17v14h-3.5z"/></svg>',
    plus: '<svg class="ic-plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4.5 4.5L19 7"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="m12 4 2.5 5.2 5.5.8-4 3.9 1 5.6-5-2.8-5 2.8 1-5.6-4-3.9 5.5-.8z"/></svg>',
    heart: '<svg class="ic-heart" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-9.2A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.8C19 15.6 12 20 12 20z"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="8.2"/><path d="M12 11v5.5M12 7.9v.1"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
    close: '<svg class="ic-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    chevL: '<svg class="ic-left" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m14.5 6-6 6 6 6"/></svg>',
    chevR: '<svg class="ic-right" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m9.5 6 6 6-6 6"/></svg>',
    /* Three volume states, used everywhere a volume control appears so the
       player and the hover panel cannot disagree: muted, low (under half),
       high. The speaker body carries its own fill so a control that renders
       stroke-only icons still shows a solid cone. */
    vol: '<svg class="ic-vol" viewBox="0 0 24 24" fill="currentColor"><path fill="currentColor" d="M4 9.5h3.2L12 5.5v13L7.2 14.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M17.8 6.4a7.6 7.6 0 0 1 0 11.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    volLow: '<svg viewBox="0 0 24 24" fill="currentColor"><path fill="currentColor" d="M4 9.5h3.2L12 5.5v13L7.2 14.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    mute: '<svg viewBox="0 0 24 24" fill="currentColor"><path fill="currentColor" d="M4 9.5h3.2L12 5.5v13L7.2 14.5H4z"/><path d="m16 9.5 5 5m0-5-5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    full: '<svg class="ic-full" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    exitFull: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
    cc: '<svg class="ic-cc" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M10.2 10.1a3.1 3.1 0 1 0 0 3.8M17.6 10.1a3.1 3.1 0 1 0 0 3.8"/></svg>',
    audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 14V10M8 17V7M12 19V5M16 16V8M20 13v-2"/></svg>',
    tv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="12" rx="2"/><path d="m8 3 4 4 4-4"/></svg>',
    film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M8 4.5v15M16 4.5v15M3 12h18"/></svg>',
    series: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3" y="5" width="13" height="10" rx="1.6"/><path d="M6 19h13M16 8h5v10.5a1.5 1.5 0 0 1-1.5 1.5H16z"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="7" height="7" rx="1.4"/><rect x="13" y="4" width="7" height="7" rx="1.4"/><rect x="4" y="13" width="7" height="7" rx="1.4"/><rect x="13" y="13" width="7" height="7" rx="1.4"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M8 7h12M8 12h12M8 17h12M4 7h.1M4 12h.1M4 17h.1"/></svg>',
    guide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18M9 10v10M15 10v10"/></svg>',
    settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="3.1"/><path d="M12 3.5v2.2M12 18.3v2.2M4.9 7.9l1.9 1.1M17.2 15l1.9 1.1M4.9 16.1l1.9-1.1M17.2 9l1.9-1.1"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 6 4 12l6 6M4 12h16"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5 7h14M9 7V5h6v2M7 7l.8 12h8.4L17 7"/></svg>',
    external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5M19 5l-8 8M11 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5"/></svg>',
    logo: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 17V7.6h2.1L15 14V7.6h2V17h-2.1L9 10.5V17z"/></svg>'
  };

  /* muted / low / high for any media element. One function, so the player's
     button and the hover panel's button always show the same state. */
  function VolIcon(el) {
    if (!el || el.muted || el.volume === 0) return ICONS.mute;
    return el.volume < 0.5 ? ICONS.volLow : ICONS.vol;
  }
  window.VolIcon = VolIcon;

  /* ---------- shared state ---------- */
  const App = {
    view: 'home',
    user: null,
    server: null,
    library: { favorites: [], recent: [], progress: {} },
    settings: { streamFormat: 'm3u8', buffer: 30, subtitleSize: 100, autoPlayNext: true, trailerAudio: 'off', autoRefresh: '1d' },
    data: { liveCats: [], vodCats: [], seriesCats: [], live: [], vod: [], series: [] },
    filters: { live: '', vod: '', series: '' },
    loaded: false,
    saveTimer: null,

    favKey(item) { return item.kind + ':' + item.id; },
    isFav(item) { return this.library.favorites.some(f => f.kind === item.kind && String(f.id) === String(item.id)); },
    toggleFav(item) {
      const k = this.favKey(item);
      const i = this.library.favorites.findIndex(f => this.favKey(f) === k);
      if (i >= 0) this.library.favorites.splice(i, 1);
      else this.library.favorites.unshift({ kind: item.kind, id: String(item.id), name: item.name, art: item.art || '', ext: item.ext || '', epgId: item.epgId || '' });
      this.persist();
      return i < 0;
    },
    addRecent(item) {
      const k = this.favKey(item);
      this.library.recent = this.library.recent.filter(r => this.favKey(r) !== k);
      /* A Continue watching tile resumes what it names, so the entry keeps the
         series an episode belongs to and the line the player showed for it. */
      this.library.recent.unshift({ kind: item.kind, id: String(item.id), name: item.name, art: item.art || '', ext: item.ext || '', epgId: item.epgId || '',
        seriesId: item.seriesId || '', series: item.series || '', subtitle: item.subtitle || '', at: Date.now() });
      if (this.library.recent.length > 40) this.library.recent.length = 40;
      this.persist();
    },
    setProgress(key, pos, dur) {
      this.library.progress[key] = { pos: Math.round(pos), dur: Math.round(dur), at: Date.now() };
      this.persist();
    },
    getProgress(key) { return this.library.progress[key] || null; },
    persist() {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => API.setLibrary(this.library).catch(() => {}), 400);
    },
    toast(msg, ms) {
      const t = document.getElementById('toast');
      t.textContent = msg;
      t.classList.add('show');
      clearTimeout(this._tt);
      this._tt = setTimeout(() => t.classList.remove('show'), ms || 2200);
    }
  };


  /* ---------- artwork loader ----------
     Every poster, backdrop and channel logo goes through here. Two jobs:
     1. nothing is requested until the card is near the viewport (IntersectionObserver,
        700px margin), so a 3000-item grid only fetches what is on screen;
     2. at most MAX images decode at once, so a fast scroll never queues a hundred
        simultaneous decodes and drops frames. */
  const Img = (() => {
    const MAX = 6;
    const queue = [];
    let active = 0, ticking = false;
    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(hit, { rootMargin: '700px 0px' })
      : null;

    function hit(entries) {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        queue.push(e.target);
      }
      pump();
    }
    function start(img) {
      const url = img.dataset.src;
      delete img.dataset.src;
      if (!url) return;
      let done = false;
      const fin = () => {
        if (done) return;
        done = true;
        active--;
        pump();
      };
      img.addEventListener('load', fin, { once: true });
      img.addEventListener('error', fin, { once: true });
      active++;
      img.src = url;
      if (img.decode) img.decode().then(fin, () => {});
    }
    function pump() {
      while (active < MAX && queue.length) start(queue.shift());
    }
    function scan(root) {
      const list = (root || document).querySelectorAll('img[data-src]');
      for (const img of list) { if (io) io.observe(img); else { queue.push(img); } }
      if (!io) pump();
    }
    let raf = 0;
    function schedule() {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; scan(document); });
    }
    /* Scan only what was added. Watching the whole document and re-scanning it
       on every mutation made a windowed grid pay a full-document query on each
       repaint. */
    function watch() {
      if (typeof MutationObserver === 'undefined') return;
      new MutationObserver((records) => {
        let any = false;
        for (const rec of records) {
          for (const node of rec.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.matches && node.matches('img[data-src]')) { if (io) io.observe(node); else queue.push(node); any = true; }
            const inner = node.querySelectorAll ? node.querySelectorAll('img[data-src]') : [];
            for (const img of inner) { if (io) io.observe(img); else queue.push(img); any = true; }
          }
        }
        if (any && !io) pump();
      }).observe(document.body, { childList: true, subtree: true });
      scan(document);
    }
    /* drop observer entries for a subtree about to be replaced, so recycled
       rows do not keep detached images alive */
    function release(root) {
      if (!io || !root) return;
      for (const img of root.querySelectorAll('img[data-src]')) { try { io.unobserve(img); } catch (e) {} }
    }
    return { scan, watch, pump, release, stats() { return { active, queued: queue.length }; } };
  })();

  /* ---------- shared markup ---------- */
  function artInner(item, big) {
    /* Poster first, then the wide frame, then a tile that is meant to be empty.
       The number one card of a Top 10 row is the worst place in the app to show
       a blank box, and a title whose provider sends only a backdrop had one. */
    if (item && !item.art && item.backdrop) {
      return `<img data-src="${esc(item.backdrop)}" alt="" decoding="async" onload="this.nextElementSibling.style.display='none'" onerror="this.style.display='none'"><div class="art-fallback"><span>${esc(initials(item.name))}</span></div>`;
    }
    if (item && item.art) {
      /* The initials tile is drawn first and the picture covers it when it
         arrives. The other way round leaves a blank box for as long as the
         image takes, which on a slow disk is exactly what an empty Top 10
         number one looked like. */
      return `<img data-src="${esc(item.art)}" alt="" decoding="async" onload="this.nextElementSibling.style.display='none'" onerror="this.style.display='none'"><div class="art-fallback"><span>${esc(initials(item.name))}</span></div>`;
    }
    return `<div class="art-fallback"><span>${esc(initials(item && item.name))}</span></div>`;
  }
  function posterCard(item, opts) {
    const o = opts || {};
    /* What the IMDb index needs to place this title: the provider's own
       imdb_id when there is one, otherwise the name and the year. */
    const rtYear = (String(item.released || item.year || '').match(/\d{4}/) || [''])[0];
    const fav = App.isFav(item);
    const prog = App.getProgress(item.kind + ':' + item.id);
    const pct = prog && prog.dur ? Math.min(100, (prog.pos / prog.dur) * 100) : 0;
    const sub = item.kind === 'movie' ? (item.rating ? `${dayLabel(item.added || 0)}` : 'Movie') : (item.genre || 'Series');
    return `<article class="poster" data-open="${esc(item.kind)}" data-id="${esc(item.id)}" data-rt-name="${esc(item.name || '')}" data-rt-year="${esc(rtYear)}" data-rt-tconst="${esc(item.imdbId || item.imdb_id || '')}">
      <div class="poster-art">${artInner(item)}
        ${pct ? `<div style="position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.2)"><div style="height:100%;width:${pct}%;background:var(--accent)"></div></div>` : ''}
        <button class="fav-btn ctl icon ghost xs ${fav ? 'on' : ''}" data-fav="${esc(item.kind)}" data-id="${esc(item.id)}" title="${fav ? 'Remove from My list' : 'Add to My list'}"><span class="ct">${ICONS.heart}</span></button>
        <button class="tr-btn ctl ghost xs" data-trailer="${esc(item.kind)}" data-id="${esc(item.id)}" title="Play trailer"><span class="ct">${ICONS.play}<span class="lbl">Trailer</span></span></button>
      </div>
      <div class="poster-cap"><b${/^[\u0600-\u06FF]/.test(String(item.name || '')) ? ' class="ar" dir="rtl"' : ''}>${esc(item.name)}</b><span>${esc(o.sub != null ? o.sub : sub)}</span></div>
    </article>`;
  }
  function channelCard(ch) {
    const fav = App.isFav(ch);
    return `<article class="chan-card" data-open="live" data-id="${esc(ch.id)}">
      <div class="chan-logo ${ch.art ? '' : 'fallback'}">
        ${ch.art ? `<img data-src="${esc(ch.art)}" alt="" decoding="async" onerror="this.style.display='none';this.parentNode.classList.add('fallback');this.nextElementSibling.style.display='block'"><span class="mono" style="display:none">${esc(initials(ch.name))}</span>` : `<span class="mono">${esc(initials(ch.name))}</span>`}
        <button class="fav-btn ctl icon ghost xs ${fav ? 'on' : ''}" data-fav="live" data-id="${esc(ch.id)}" title="My list"><span class="ct">${ICONS.heart}</span></button>
      </div>
      <div class="chan-info">
        <div class="chan-top"><b>${esc(ch.name)}</b><span class="live-pill"><i></i>LIVE</span></div>
        <div class="chan-now" data-now="${esc(ch.id)}">${esc(ch.num ? 'Channel ' + ch.num : '')}</div>
        ${App.epgAvailable ? `<div class="chan-next" data-next="${esc(ch.id)}"></div><div class="chan-prog" data-prog="${esc(ch.id)}"><i></i></div>` : ''}
      </div>
    </article>`;
  }
  function skelRow(n) { return `<div class="loading-row">${Array.from({ length: n || 6 }, () => '<div class="skel"></div>').join('')}</div>`; }
  function emptyState(title, body) { return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(body || '')}</p></div>`; }

  window.UI = { $, $$, esc, pad, fmtDur, fmtLeft, isFinished, fmtRuntime, fmtClock, initials, dayLabel, ICONS, App, Img, posterCard, channelCard, artInner, skelRow, emptyState };
})();
