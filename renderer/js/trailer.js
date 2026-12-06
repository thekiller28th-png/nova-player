'use strict';
/* Nova - trailers.

   One video plays at a time, anywhere in the app. Every entry point goes
   through here: the home billboard, the trailer button on a card, the trailer
   button on a detail page. Starting anything tears down whatever was playing.

   Source order, silently: TMDB trailer (YouTube, embedded in this window) ->
   the title's own opening seconds from the provider stream -> nothing (the
   caller keeps its still backdrop). */
(function () {
  const { App } = UI;
  const API = window.API;

  /* Count what the embedded player posts back. Commands going in with no
     messages coming out is an origin mismatch, not a slow network. */
  if (!window.__ytMsgs) {
    window.__ytMsgs = 0;
    window.addEventListener('message', (e) => {
      if (/youtube\.com|youtube-nocookie\.com/.test(String(e.origin || ''))) window.__ytMsgs++;
    });
  }

  let ytPromise = null;
  function loadYT() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (ytPromise) return ytPromise;
    ytPromise = new Promise((resolve, reject) => {
      let done = false;
      const fail = (why) => {
        if (done) return;
        done = true;
        Trailer.ytError = why;
        reject(new Error(why));
      };
      window.onYouTubeIframeAPIReady = () => { if (!done) { done = true; Trailer.ytError = null; resolve(window.YT); } };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => fail('script-error');
      document.head.appendChild(s);
      setTimeout(() => fail('timeout'), 7000);
    });
    return ytPromise;
  }

  function teardown(handle) {
    if (!handle) return;
    try { if (handle.player && handle.player.destroy) handle.player.destroy(); } catch (e) {}
    try { if (handle.hls) handle.hls.destroy(); } catch (e) {}
    try { if (handle.mpeg) handle.mpeg.destroy(); } catch (e) {}
    if (handle.video) {
      try { handle.video.pause(); handle.video.removeAttribute('src'); handle.video.load(); } catch (e) {}
    }
    if (handle.node && handle.node.parentNode) handle.node.parentNode.removeChild(handle.node);
    /* YT.Player replaces the mount div with its own iframe, so handle.node can
       already be detached while a dead iframe is still sitting in the host. In
       the hover panel that iframe is a black rectangle over the artwork, which
       is exactly what a failed trailer used to leave behind. Clear anything the
       mount left in the host. */
    if (handle.host) {
      for (const n of Array.from(handle.host.querySelectorAll('.yt-mount, iframe'))) { try { n.remove(); } catch (e) {} }
    }
    if (handle.timer) clearTimeout(handle.timer);
  }

  const Trailer = {
    current: null,
    modal: null,
    lastError: '',
    /* Whether this machine can play the YouTube embed at all. Learned from the
       first attempt and remembered, so a machine where the embed is refused
       never shows a button that cannot work. null = not tried yet. */
    /* Whether to try the embed at all. YouTube answers 150 for one video whose
       owner disabled embedding, and that is a fact about the video, not about
       the machine. This used to be written to localStorage on the first failure
       and read back for six hours, so a single bad title turned every trailer
       in the app into the film's opening. Now it takes three failures in a row
       to pause the embed, the pause is ten minutes, and it dies with the
       process. */
    _emb: { fail: 0, until: 0 },
    get embedOK() { return this._emb.until > Date.now() ? false : null; },
    setEmbedOK(ok) {
      if (ok) { this._emb.fail = 0; this._emb.until = 0; return; }
      this._emb.fail++;
      if (this._emb.fail >= 3) this._emb.until = Date.now() + 10 * 60 * 1000;
    },

    busy() { return !!(this.current || this.modal); },

    /* Billboard sound: off on a fresh install, and once he turns it on it stays
       on for the session and across launches. */
    unmuted() { return App.settings.trailerAudio === 'on'; },
    setUnmuted(on) {
      App.settings.trailerAudio = on ? 'on' : 'off';
      API.setSettings({ trailerAudio: App.settings.trailerAudio }).catch(() => {});
      const h = this.current;
      if (!h) return;
      try {
        if (h.player) { on ? h.player.unMute() : h.player.mute(); }
        if (h.video) h.video.muted = !on;
      } catch (e) {}
    },

    /* ---------- billboard / inline background playback ---------- */
    stop() {
      if (this.current) { teardown(this.current); this.current = null; }
    },
    stopAll() {
      this.stop();
      this.closeModal();
    },

    /* The viewer asked for this title's trailer: the chain gets the first shot,
       and when it answers it plays in the app's own player. Only an act by the
       viewer reaches this. The home billboard calls playInline() below, which
       has no route to the player at all - a page load is not an act, and a
       billboard that escalates into the full-screen player is an app nobody can
       use. test/trailer-path.test.js holds that line. */
    async play(host, item, opts) {
      const o = opts || {};
      if (window.TrailerPlay && !o.selftest) {
        const played = await window.TrailerPlay.start(item, { again: !!o.again });
        if (played) { this.stop(); return { host: host, item: item, source: 'imdb' }; }
      }
      return this.playInline(host, item, o);
    },

    /* Inline only: the title's trailer in the caller's own element, or nothing
       at all. Never the full-screen player, never a retry. */
    async playInline(host, item, opts) {
      const o = opts || {};
      /* An open modal owns the one video. The billboard and the card previews
         both call this, and without this guard their stop() tears the modal's
         element out of the DOM a moment after it is mounted. */
      if (this.modal && !o.fromModal) return null;
      this.stop();
      if (!host || !item) return null;
      if (window.P && P.open) return null;
      if (window.Preview) Preview.stop();
      const handle = { host, item, node: null, player: null, video: null, hls: null, mpeg: null, timer: null };
      this.current = handle;

      // 1. TMDB trailer
      let found = null;
      try {
        const r = await API.trailerFind({ kind: item.kind, id: item.id, name: item.name, released: item.released, added: item.added });
        if (r && r.trailer && r.trailer.key) found = r.trailer;
        else if (r && r.reason) this.lastError = r.reason;
        else if (r && r.error) this.lastError = r.error;
      } catch (e) { this.lastError = e.message || 'lookup failed'; }
      if (this.current !== handle) return null;

      if (found && this.embedOK === false && !o.selftest) {
        console.info('[trailer] embed refused on this machine earlier, going straight to the preview');
        /* Only the sheet can do anything with "there is a trailer but this
           window cannot play it": it says Preview and offers the browser. The
           billboard and the hover panel get null and keep their own still or
           clip, because a preview handle with no node in them is an empty
           panel. */
        if (!o.fromModal) { if (this.current === handle) this.current = null; if (o.onFail) o.onFail(); return null; }
        /* The key has to travel here too: this is the blacklist path, and it
           returns before the line that sets it below, which is how the sheet
           lost its browser button. */
        handle.trailerKey = found.key;
        handle.source = 'preview';
        return handle;
      }
      if (found) {
        /* The key travels with the handle so a caller that ends up without a
           playable trailer can still send him to it in his own browser. */
        handle.trailerKey = found.key;
        const ok = await this._youtube(handle, found.key, { muted: o.muted !== false, controls: !!o.controls, onEnd: o.onEnd, onFail: o.onFail });
        if (ok) return handle;
        if (this.current !== handle) return null;
        console.info('[trailer] youtube refused; the sheet offers the browser');
        teardown(handle.player ? { node: handle.node, player: handle.player, host: handle.host } : { node: handle.node, host: handle.host });
        handle.node = null; handle.player = null;
        /* A trailer exists, this window just cannot play it. Hand the caller a
           preview handle so the sheet can say what it is and offer the one
           route that works, instead of falling through to "no trailer". */
        if (!o.fromModal) { if (this.current === handle) this.current = null; if (o.onFail) o.onFail(); return null; }
        /* The key has to travel here too: this is the blacklist path, and it
           returns before the line that sets it below, which is how the sheet
           lost its browser button. */
        handle.trailerKey = found.key;
        handle.source = 'preview';
        return handle;
      }

      // No confident trailer: no video at all. The caller keeps its still.
      console.info('[trailer] no confident trailer for', item && item.name);
      if (this.current === handle) this.current = null;
      if (o.onFail) o.onFail();
      return null;
    },

    /* Mounted by the hover preview too: one muted trailer in a card. */
    async _youtube(handle, videoId, o) {
      const YT = await loadYT().catch(() => null);
      if (!YT) return false;
      if (!o.standalone && this.current !== handle) return false;
      const mount = document.createElement('div');
      mount.className = 'yt-mount';
      handle.host.appendChild(mount);
      handle.node = mount;

      /* The player must be handed a laid-out box. Two things matter here:
         (a) the mount gets explicit pixels, not a percentage of a host that
         may itself be unlaid-out, and (b) we measure the mount *before*
         YT.Player replaces it, because the API swaps that element for its
         iframe - measuring it afterwards always reads 0x0 and tells us
         nothing. The iframe is measured separately once it exists. */
      const hr = handle.host.getBoundingClientRect();
      let mw = Math.round(hr.width), mh = Math.round(hr.height);
      if (!(mw > 8 && mh > 8)) { mw = 960; mh = 540; }
      mount.style.cssText = 'position:absolute;left:0;top:0;width:' + mw + 'px;height:' + mh + 'px;';
      const measure = (el) => {
        if (!el || !el.isConnected) return { w: 0, h: 0, display: 'detached', vis: 'detached', why: 'not-in-document' };
        const cs = window.getComputedStyle(el);
        let why = '';
        for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
          const s2 = window.getComputedStyle(a);
          if (s2.display === 'none') { why = 'display:none on ' + (a.className || a.tagName); break; }
          if (s2.visibility === 'hidden') { why = 'visibility:hidden on ' + (a.className || a.tagName); break; }
        }
        return { w: el.offsetWidth, h: el.offsetHeight, display: cs.display, vis: cs.visibility, why };
      };
      handle.box = measure(mount);
      if (!(handle.box.w > 0 && handle.box.h > 0)) {
        handle.boxError = 'mount had no box before construction: ' + JSON.stringify(handle.box);
        console.error('[trailer] ' + handle.boxError);
        try { throw new Error(handle.boxError); } catch (err) { console.error(err && err.stack); }
      }

      /* The origin playerVar has to equal the page's own origin exactly. A
         file:// page has no origin at all, so it is omitted rather than
         invented: a made-up origin is one YouTube accepts the player for and
         then silently refuses commands from. */
      const pageOrigin = (location.protocol === 'http:' || location.protocol === 'https:') ? location.origin : '';
      handle.pageOrigin = pageOrigin || 'null';
      handle.playerOrigin = pageOrigin || '(omitted)';
      handle.msg0 = window.__ytMsgs || 0;

      let settled = false;
      return new Promise((resolve) => {
        const give = (ok) => { if (settled) return; settled = true; resolve(ok); };
        try {
          handle.player = new YT.Player(mount, {
            videoId,
            playerVars: Object.assign({
              autoplay: 1, mute: o.muted ? 1 : 0, controls: o.controls ? 1 : 0, modestbranding: 1,
              rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, disablekb: o.controls ? 0 : 1,
              enablejsapi: 1
            }, pageOrigin ? { origin: pageOrigin, widget_referrer: pageOrigin + '/' } : {}),
            events: {
              onReady: (e) => {
                /* The embed has answered: a caller waiting with a deadline starts
                   its clock here, not when the iframe was created, because a
                   slow connection spends that time fetching the player itself. */
                if (o.onSignal) { try { o.onSignal('ready'); } catch (_) {} }
                const ifr = mount.querySelector('iframe') || handle.host.querySelector('iframe');
                if (ifr) {
                  ifr.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
                  ifr.setAttribute('allowfullscreen', '');
                }
                handle.allow = ifr ? (ifr.getAttribute('allow') || '') : '';
                handle.embedSrc = ifr ? (ifr.getAttribute('src') || '') : '';
                handle.boxAtPlay = measure(ifr);
                if (!(handle.boxAtPlay.w > 0 && handle.boxAtPlay.h > 0)) {
                  handle.boxError = 'player iframe had no box at playVideo: ' + JSON.stringify(handle.boxAtPlay);
                  console.error('[trailer] ' + handle.boxError);
                  try { throw new Error(handle.boxError); } catch (err) { console.error(err && err.stack); }
                  give(false);
                  return;
                }
                try { o.muted ? e.target.mute() : e.target.unMute(); e.target.playVideo(); } catch (_) {}
                if (o.selftest) {
                  handle.samples = [];
                  const tick = setInterval(() => {
                    let st = null, t = null, fr = null, du = null;
                    try {
                      st = e.target.getPlayerState();
                      t = e.target.getCurrentTime();
                      fr = e.target.getVideoLoadedFraction ? e.target.getVideoLoadedFraction() : null;
                      du = e.target.getDuration ? e.target.getDuration() : null;
                    } catch (_) {}
                    handle.samples.push([Math.round(performance.now()), st, +(t || 0).toFixed(2), fr == null ? null : +fr.toFixed(2), du == null ? null : Math.round(du)]);
                    if (handle.samples.length > 70) clearInterval(tick);
                  }, 500);
                  handle.poll = tick;
                  setTimeout(() => clearInterval(tick), 32000);
                }
              },
              onStateChange: (e) => {
                if (!handle.states) handle.states = [];
                handle.states.push([Math.round(performance.now()), e.data]);
                // 1 = playing: only now do we accept the trailer, and only now
                // does the surface become visible, so nothing composites early
                if (e.data === 3 && o.onSignal) { try { o.onSignal('buffering'); } catch (_) {} }
                if (e.data === 1) { if (o.onSignal) { try { o.onSignal('playing'); } catch (_) {} } this.setEmbedOK(true); handle.host.classList.add('has-video'); give(true); }
                if (e.data === 0 && o.onEnd) o.onEnd();
              },
              onError: (e) => { handle.ytError = e && e.data != null ? e.data : -1; give(false); }
            }
          });
        } catch (e) { give(false); }
        /* Belt and braces: the iframe can appear a tick after onReady. */
        setTimeout(() => {
          try {
            const f = mount.querySelector('iframe') || handle.host.querySelector('iframe');
            if (f) {
              if (!f.getAttribute('allow')) f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
              f.setAttribute('allowfullscreen', '');
              handle.allow = f.getAttribute('allow') || '';
              handle.embedSrc = f.getAttribute('src') || '';
              if (!handle.boxAtPlay) handle.boxAtPlay = measure(f);
            }
          } catch (e) {}
        }, 300);
        setTimeout(() => {
          /* Slow is not the same as refused. Only a player error that says so
             (101/150 = the owner does not allow embedding) is remembered; a
             title that was merely still buffering gets another try next time. */
          if (!o.selftest && handle.ytError) this.setEmbedOK(false);
          give(false);
        }, o.selftest ? 30000 : 12000);
      });
    },

    /* ---------- modal ---------- */
    async openModal(item) {
      this.stopAll();
      if (!item) return;
      if (window.P && P.open) { P.close && P.close(); }
      if (window.Preview) Preview.stop();
      if (window.Billboard) Billboard.pause();

      const wrap = document.createElement('div');
      wrap.className = 'trailer-modal';
      wrap.innerHTML = `<div class="tm-box">
          <button class="tm-close ctl icon ghost" data-tm-close title="Close"><span class="ct">${UI.ICONS.close}</span></button>
          <div class="tm-stage"></div>
          <div class="tm-cap"><b>${UI.esc(item.name || '')}</b><span class="tm-kind">Trailer</span></div>
        </div>`;
      document.body.appendChild(wrap);
      this.modal = { node: wrap, item, handle: null };
      wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-tm-close]')) this.closeModal(); });
      const onKey = (e) => { if (e.key === 'Escape') this.closeModal(); };
      document.addEventListener('keydown', onKey, true);
      wrap._onKey = onKey;

      const stage = wrap.querySelector('.tm-stage');
      const kindEl = wrap.querySelector('.tm-kind');
      /* The viewer pressed Trailer: this is the one path allowed to spend a
         chain attempt on a title that already missed this launch. */
      const h = await this.play(stage, item, { fromModal: true, again: true, muted: false, controls: true, maxSeconds: 90, onEnd: () => {} });
      /* The trailer is playing in the app's own player, so this sheet has
         nothing to show and closes instead of sitting behind the player. */
      if (h && h.source === 'imdb') { this.closeModal(); return; }
      if (h && h.source === 'preview') {
        /* The embed cannot play here. Use the film itself, a third of the way
           in, and say Preview rather than pretend it is a trailer. */
        if (kindEl) kindEl.textContent = 'Preview';
        this._browserFallback(wrap, h.trailerKey);
        const ph = await this.stagePreview(stage, item);
        if (ph) { this.current = ph; this.modal.handle = ph; return; }
        if (kindEl) kindEl.textContent = 'Preview';
        stage.innerHTML = '<div class="tm-empty">This trailer cannot play inside the app.</div>';
        return;
      }
      if (!h) {
        /* Nothing to stream as a trailer. Play the title itself, say it is a
           preview, and say why: a sheet that closes in the same second reads as
           a broken button, and that is what he had. */
        console.info('[trailer] no trailer for', item.name || item.id);
        if (kindEl) kindEl.textContent = 'Preview \u00b7 no trailer found';
        const ph = await this.stagePreview(stage, item);
        if (ph) { this.current = ph; this.modal.handle = ph; return; }
        if (kindEl) kindEl.textContent = 'No trailer';
        stage.innerHTML = '<div class="tm-empty">No trailer for this title.</div>';
      }
    },

    /* YouTube's embedded player can be refused outright inside this app (error
       150 on every video, including ones that play in the same user's Chrome),
       and no player option fixes that: the origin, the user agent and the
       cookies were all measured and none of them change the answer. The watch
       page in his own browser does play it, so the modal offers that rather
       than only pretending the film's opening is the trailer. */
    _browserFallback(wrap, key) {
      if (!key || !wrap || wrap.querySelector('[data-tm-browser]')) return;
      const bar = wrap.querySelector('.tm-cap');
      if (!bar) return;
      const b = document.createElement('button');
      b.className = 'tm-browser ctl ghost';
      b.setAttribute('data-tm-browser', '');
      b.innerHTML = '<span class="ct"><span class="lbl">Open trailer in browser</span></span>';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        try { API.open('https://www.youtube.com/watch?v=' + encodeURIComponent(key)); } catch (_) {}
      });
      bar.appendChild(b);
    },

    /* A mid-film moment in the modal, using the same attach/seek path the card
       preview uses so there is one implementation of "play from inside". */
    async stagePreview(host, item) {
      if (!host || !item) return null;
      const v = document.createElement('video');
      v.className = 'preview-video on';
      v.playsInline = true; v.preload = 'auto'; v.controls = true;
      v.muted = true;
      host.appendChild(v);
      const handle = { host, item, node: v, video: v, hls: null, mpeg: null, timer: null, source: 'preview' };
      let url = null;
      try {
        const kind = item.kind === 'live' ? 'live' : item.kind === 'series' ? 'series' : 'movie';
        const ext = item.kind === 'live' ? (App.settings.streamFormat === 'ts' ? 'ts' : 'm3u8') : (item.ext || 'mp4');
        url = await API.streamUrl(kind, item.id, ext);
      } catch (e) { url = null; }
      if (!url) { try { v.remove(); } catch (e) {} return null; }
      /* Self-contained on purpose: the card preview owns Preview.active and
         calls Preview.stop() when a card is left, which would tear this
         element out of the modal mid-film. */
      const seekIn = () => {
        if (isFinite(v.duration) && v.duration > 12) { try { v.currentTime = Math.round(v.duration / 3); } catch (e) {} }
      };
      v.addEventListener('loadedmetadata', seekIn, { once: true });
      v.addEventListener('playing', () => {
        v.classList.add('on');
        /* The stage's black scrim keeps the player hidden until it is really
           playing. A preview is playing, so drop it. */
        try { host.classList.add('has-video'); } catch (e) {}
        try { v.muted = false; } catch (e) {}
      }, { once: true });
      try {
        if (/\.m3u8(\?|$)/i.test(url) && window.Hls && window.Hls.isSupported()) {
          const hls = new window.Hls({ enableWorker: true, maxBufferLength: 8, manifestLoadingTimeOut: 8000 });
          handle.hls = hls;
          hls.on(window.Hls.Events.ERROR, (_e, d) => { if (d && d.fatal) window.__spDbg = 'hls: ' + d.type + '/' + d.details; });
          hls.loadSource(url); hls.attachMedia(v);
        } else if (/\.ts(\?|$)/i.test(url) && window.mpegts && window.mpegts.isSupported()) {
          const mp = window.mpegts.createPlayer({ type: 'mpegts', isLive: item.kind === 'live', url }, { enableWorker: true, lazyLoad: false });
          handle.mpeg = mp; mp.attachMediaElement(v); mp.load();
        } else {
          v.src = url;
        }
        const pr = v.play(); if (pr && pr.catch) pr.catch(() => {});
      } catch (e) { try { v.remove(); } catch (_) {} return null; }
      return handle;
    },

    closeModal() {
      const m = this.modal;
      if (!m) return;
      this.modal = null;
      if (this.current) this.stop();          // destroy the player, do not hide it
      if (m.node._onKey) document.removeEventListener('keydown', m.node._onKey, true);
      if (m.node.parentNode) m.node.parentNode.removeChild(m.node);
      if (this.current && m.node.contains(this.current.host)) this.stop();
      if (window.Billboard) Billboard.resume();
    }
  };

  /* hover preview: the title's trailer, muted, in the card */
  Trailer.previewInto = async function (host, item, opts) {
    const o = opts || {};
    if (!host || !item) return null;
    const handle = { host, item, node: null, player: null, video: null, hls: null, mpeg: null, timer: null };
    let found = null;
    try {
      const r = await API.trailerFind({ kind: item.kind, id: item.id, name: item.name, released: item.released, added: item.added });
      if (r && r.trailer && r.trailer.key) found = r.trailer;
    } catch (e) {}
    if (!found) return null;
    /* Which tier TMDB answered with travels with the handle, so the badge can
       say Teaser when it is a teaser instead of calling everything a trailer. */
    handle.tier = found.tier || (String(found.type || '').toLowerCase() === 'teaser' ? 'teaser' : 'trailer');
    /* The embed is paused for ten minutes after three refusals in a row. A
       hover must not spend the window finding that out again: no trailer means
       null, and Preview.start goes straight to the clip. */
    if (this.embedOK === false && !o.selftest) return null;
    /* A caller that cannot afford to wait passes a deadline. The clock starts
       at the embed's own ready or buffering signal, not at iframe creation, so a
       slow line gets the full window to actually start playing. Once anything
       has played the deadline is disarmed: a trailer that started is kept, and
       nothing swaps sources under him after playback began. */
    let timer = null, playing = false;
    const fire = { fn: null };
    const deadline = o.trailerTimeout ? new Promise((res) => { fire.fn = res; }) : null;
    /* The clock is armed as soon as the embed is asked for, not only when it
       signals ready: a client that refuses the embed outright (error 150) never
       signals anything, and waiting on a promise that never settles is how the
       panel used to sit blank with no clip behind it. A signal re-arms the
       window, so a slow line still gets its full time once the player answers. */
    const arm = () => {
      if (!o.trailerTimeout || playing) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { if (!playing && fire.fn) fire.fn('deadline'); }, o.trailerTimeout);
    };
    arm();
    const onSignal = (what) => {
      if (what === 'playing') { playing = true; if (timer) { clearTimeout(timer); timer = null; } return; }
      arm();
    };
    const yt = this._youtube(handle, found.key, { muted: true, controls: false, standalone: true, onEnd: o.onEnd, onFail: o.onFail, onSignal: onSignal });
    const ok = deadline ? await Promise.race([yt, deadline]) : await yt;
    if (timer) { clearTimeout(timer); timer = null; }
    if (ok !== true) { teardown(handle); return null; }
    if (o.maxSeconds) handle.timer = setTimeout(() => { if (o.onEnd) o.onEnd(); }, o.maxSeconds * 1000);
    return handle;
  };

  Trailer.killHandle = function (h) { teardown(h); };

  /* Used by NOVA_SELFTEST=trailer: mount one known video id and report whether
     it actually reached a playing state, with YouTube's error code if it did
     not. Nothing else in the app calls this. */
  Trailer.selfTest = async function (host, videoId, videoId2) {
    const first = await this._selfOne(host, videoId);
    let second = null;
    if (videoId2) {
      const h2 = document.createElement('div');
      h2.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px;z-index:99998;background:#000';
      document.body.appendChild(h2);
      second = await this._selfOne(h2, videoId2);
      try { h2.remove(); } catch (e) {}
    }
    first.second = second;
    return first;
  };

  Trailer._selfOne = async function (host, videoId) {
    this.ytError = null;
    const handle = { host, item: { name: 'selftest' }, node: null, player: null, ytError: null };
    const yt = await loadYT().then(() => 'loaded').catch((e) => (e && e.message) || 'failed');
    if (yt !== 'loaded') return { playing: false, state: null, time: null, error: null, stage: 'script-' + yt };
    const ok = await this._youtube(handle, videoId, { muted: true, controls: false, standalone: true, selftest: true });
    const p = handle.player;
    let state = null, time = null, frac = null, dur = null;
    try { state = p && p.getPlayerState ? p.getPlayerState() : null; } catch (e) {}
    try { time = p && p.getCurrentTime ? p.getCurrentTime() : null; } catch (e) {}
    try { frac = p && p.getVideoLoadedFraction ? p.getVideoLoadedFraction() : null; } catch (e) {}
    try { dur = p && p.getDuration ? p.getDuration() : null; } catch (e) {}
    if (handle.poll) clearInterval(handle.poll);
    return {
      playing: !!ok, state, time, error: handle.ytError, stage: ok ? 'playing' : 'player',
      states: handle.states || [], iframes: document.querySelectorAll('iframe').length,
      box: handle.box || null, boxAtPlay: handle.boxAtPlay || null,
      fraction: frac == null ? null : +Number(frac).toFixed(2), duration: dur == null ? null : Math.round(Number(dur)),
      samples: (handle.samples || []).slice(0, 12),
      pageOrigin: handle.pageOrigin, playerOrigin: handle.playerOrigin,
      msgs: (window.__ytMsgs || 0) - (handle.msg0 || 0), allow: handle.allow || '',
      embed: String(handle.embedSrc || '').replace(/^https?:\/\/[^/]+/, '')
    };
  };

  window.Trailer = Trailer;
})();
