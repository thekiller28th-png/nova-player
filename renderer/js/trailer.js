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
    if (handle.timer) clearTimeout(handle.timer);
  }

  const Trailer = {
    current: null,
    modal: null,
    lastError: '',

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

    async play(host, item, opts) {
      const o = opts || {};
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

      if (found) {
        const ok = await this._youtube(handle, found.key, { muted: o.muted !== false, controls: !!o.controls, onEnd: o.onEnd, onFail: o.onFail });
        if (ok) return handle;
        if (this.current !== handle) return null;
        console.info('[trailer] youtube unavailable or refused, using the stream opening');
        teardown(handle.player ? { node: handle.node, player: handle.player } : { node: handle.node });
        handle.node = null; handle.player = null;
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

      /* A player with no layout box constructs, accepts playVideo and then sits
         at BUFFERING forever. Give the mount real pixels before anything is
         asked of it, and keep them: the surface is hidden from the eye by the
         poster painted over it, never by display/visibility/zero size. */
      const hr = handle.host.getBoundingClientRect();
      if (hr.width < 4 || hr.height < 4) {
        mount.style.width = '640px';
        mount.style.height = '360px';
        mount.style.left = '0';
        mount.style.top = '0';
      }
      const readBox = () => {
        const r = mount.getBoundingClientRect();
        const cs = window.getComputedStyle(mount);
        let why = '';
        for (let el = mount; el && el !== document.documentElement; el = el.parentElement) {
          const s2 = window.getComputedStyle(el);
          if (s2.display === 'none') { why = 'display:none on ' + (el.className || el.tagName); break; }
          if (s2.visibility === 'hidden') { why = 'visibility:hidden on ' + (el.className || el.tagName); break; }
        }
        return { w: Math.round(r.width), h: Math.round(r.height), display: cs.display, vis: cs.visibility, why };
      };
      handle.box = readBox();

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
                handle.boxAtPlay = readBox();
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
                if (e.data === 1) { handle.host.classList.add('has-video'); give(true); }
                if (e.data === 0 && o.onEnd) o.onEnd();
              },
              onError: (e) => { handle.ytError = e && e.data != null ? e.data : -1; give(false); }
            }
          });
        } catch (e) { give(false); }
        setTimeout(() => {
          try {
            const f = mount.querySelector('iframe');
            if (f) { f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture'); f.setAttribute('allowfullscreen', ''); }
            handle.allow = f ? f.getAttribute('allow') : '';
            handle.embedSrc = f ? f.getAttribute('src') : '';
          } catch (e) {}
        }, 300);
        setTimeout(() => give(false), o.selftest ? 30000 : 9000);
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
          <button class="tm-close" data-tm-close title="Close">${UI.ICONS.close}</button>
          <div class="tm-stage"></div>
          <div class="tm-cap"><b>${UI.esc(item.name || '')}</b><span>Trailer</span></div>
        </div>`;
      document.body.appendChild(wrap);
      this.modal = { node: wrap, item, handle: null };
      wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-tm-close]')) this.closeModal(); });
      const onKey = (e) => { if (e.key === 'Escape') this.closeModal(); };
      document.addEventListener('keydown', onKey, true);
      wrap._onKey = onKey;

      const stage = wrap.querySelector('.tm-stage');
      const h = await this.play(stage, item, { muted: false, controls: true, maxSeconds: 90, onEnd: () => {} });
      if (!h) {
        // nothing playable: close quietly rather than show a broken player
        console.info('[trailer] nothing playable for', item.name || item.id);
        this.closeModal();
      }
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
    const ok = await this._youtube(handle, found.key, { muted: true, controls: false, standalone: true, onEnd: o.onEnd, onFail: o.onFail });
    if (!ok) { teardown(handle); return null; }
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
