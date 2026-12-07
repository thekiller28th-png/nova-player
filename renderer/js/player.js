'use strict';
/* Nova - video player: HLS, MPEG-TS and progressive, with audio/subtitle switching. */
(function () {
  const { $, $$, esc, fmtDur, ICONS, App } = UI;
  const API = window.API;

  const P = {
    open: false,
    item: null,
    url: '',
    hls: null,
    mpeg: null,
    hideTimer: null,
    saveTimer: 0,
    tracks: { audio: [], subs: [], levels: [] },

    host() { return $('#player'); },

    async play(opts) {
      const o = opts || {};
      const item = o.item || {};
      const kind = o.kind || item.kind || 'movie';
      const id = String(o.id || item.id || '');
      let ext = o.ext || item.ext || (kind === 'live' ? 'm3u8' : 'mp4');
      if (kind === 'live' && App.settings.streamFormat === 'ts') ext = 'ts';
      /* A caller that hands over a finished address (a direct_source, a trailer)
         may not know the container. The address itself says it, and both the
         engine choice and the resume point read this value. */
      if (o.url && !o.ext && !item.ext) {
        const m = String(o.url).match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
        if (m) ext = m[1].toLowerCase();
      }
      this.item = { kind, id, name: o.name || item.name || '', subtitle: o.subtitle || '', epgId: o.epgId || item.epgId || '', series: o.series || '', seriesId: o.seriesId || item.seriesId || '', subs: o.subs || item.subs || [],
        transient: !!o.transient, source: o.source || '',
        tconst: o.tconst || item.tconst || '', year: o.year || item.year || item.released || 0,
        /* What the meta line under the title is allowed to say: only fields the
           caller actually carries, and nothing is filled in when they are
           absent. */
        released: o.released || item.released || '', genre: o.genre || item.genre || '',
        duration: o.duration || item.duration || '',
        startAt: o.startAt || 0, endAt: o.endAt || 0, titleCard: o.titleCard || '', cardSeconds: o.cardSeconds || 0 };
      this.next = o.next || null;
      /* One record of what this attempt asked for and what came back. It exists
         so a failure can name its cause instead of saying "would not play". */
      this.diag = { kind, id, ext: ext || '', name: this.item.name || '', status: 0, type: '', bytes: 0, engine: '', code: '', detail: '', note: o.url ? 'played the address the panel supplied' : '' };
      /* The conversion is a last resort, tried once per attempt, and a
         converted stream has to be told where it began. */
      this.remuxTried = false;
      this.remuxAt = null;
      this.durOverride = 0;
      /* What is playing, in the two words anything outside this file acts on:
         a real trailer, or the film's own preview. Set from the same `source`
         string that chose the caption, so the field and the caption cannot
         disagree. `sourceName` keeps which source won, a different question. */
      const srcName = String(this.item.source || '');
      this.sourceName = srcName;
      this.source = o.transient ? (srcName === 'clip' ? 'preview' : 'trailer') : 'provider';
      /* A trailer is not a viewing: no resume point, and nothing written to
         Recent. */
      this.resume = o.transient ? null : (o.resume || null);
      this.imdbRetried = false;
      this.open = true;
      if (window.Trailer) Trailer.stopAll();
      if (window.Billboard) Billboard.pause();
      this.render();
      const host = this.host();
      host.classList.remove('hidden');
      host.dataset.source = this.source;
      document.body.style.overflow = 'hidden';
      try {
        /* A caller that already holds a playable URL (a trailer) skips the
           provider address builder entirely. */
        this.url = o.url ? String(o.url) : await API.streamUrl(kind, id, ext);
      } catch (e) {
        this.fail('Could not build the stream address', e.message || '');
        return;
      }
      this.attach(this.url, ext);
      if (App.settings.playerFull) {
        const h = this.host();
        try { const p = h.requestFullscreen && h.requestFullscreen(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
      }
      if (!o.transient) App.addRecent({ kind: kind === 'live' ? 'live' : kind, id, name: this.item.name, art: o.art || item.art || '', ext, epgId: this.item.epgId,
        seriesId: this.item.seriesId, series: this.item.series, subtitle: this.item.subtitle });
    },

    render() {
      const it = this.item;
      const isLive = it.kind === 'live';
      /* Year, runtime, genres, in that order, skipping what the item does not
         carry. A title with none of the three gets no line at all rather than a
         made-up one. */
      const metaBits = [];
      const metaYear = (String(it.released || it.year || '').match(/\d{4}/) || [''])[0];
      if (metaYear) metaBits.push(metaYear);
      if (it.duration) metaBits.push(String(it.duration));
      const metaGenre = String(it.genre || '').split(/[,/|]/).map((g) => g.trim()).filter(Boolean).slice(0, 3).join(', ');
      if (metaGenre) metaBits.push(metaGenre);
      const meta = metaBits.join(' \u00b7 ');
      this.host().innerHTML = `
        <video id="pl-video" playsinline></video>
        <div class="pl-center"><div class="pl-spinner" id="pl-spin"></div><div class="pl-big" id="pl-big">${ICONS.play}</div></div>
        <div class="pl-sub" id="pl-sub"></div>
        <div class="pl-top">
          <button class="pl-btn stroke ctl icon ghost" id="pl-back" title="Back (Esc)"><span class="ct">${ICONS.back}</span></button>
          <div class="pl-title"><b>${esc(it.name)}</b>${meta ? `<span class="pl-meta" id="pl-meta">${esc(meta)}</span>` : ''}<span id="pl-sub2">${esc(it.subtitle || '')}</span><span class="pl-runtime" id="pl-time">${isLive ? '' : '0:00 / 0:00'}</span></div>
        </div>
        <div class="pl-bottom">
          <div class="pl-progress" id="pl-progress" ${isLive ? 'style="display:none"' : ''}>
            <div class="pl-track"><div class="pl-buffer" id="pl-buf"></div><div class="pl-fill" id="pl-fill"></div><div class="pl-knob" id="pl-knob"></div></div>
            <div class="pl-tip" id="pl-tip">0:00</div>
          </div>
          <div class="pl-controls pbtns">
            <button class="pl-btn ctl icon pri play" id="pl-toggle"><span class="ct">${ICONS.play}</span></button>
            <div class="pl-vol" id="pl-vol">
              <button class="pl-btn stroke ctl icon ghost" id="pl-mute" title="Mute (M)"><span class="ct">${ICONS.vol}</span></button>
              <input class="pl-vol-range" id="pl-volrange" type="range" min="0" max="100" step="1" value="100" aria-label="Volume">
            </div>
            <span class="pl-live" id="pl-live" style="${isLive ? '' : 'display:none'}"><i></i>LIVE</span>
            <span class="spacer"></span>
            ${it.source === 'clip' && (window.TrailerOffer ? TrailerOffer.canOffer(it) : !!it.name) ? `<button class="pl-real" id="pl-real" title="Open the real trailer in your browser">Real trailer</button>` : ''}
            ${isLive ? '' : `<button class="pl-btn stroke ctl icon ghost" id="pl-list" title="Trailers"><span class="ct">${ICONS.list}</span></button>`}
            <button class="pl-ar" id="pl-ar" title="Aspect ratio (R)"><span class="ct ar-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="1.6"/><rect x="8.5" y="12" width="7" height="4" rx=".8"/></svg></span><span class="lbl" id="pl-ar-lbl">Auto</span></button>
            <span class="pl-time" id="pl-quality"></span>
            <button class="pl-btn stroke ctl icon ghost" id="pl-pip" title="Picture in picture"><span class="ct">${ICONS.grid}</span></button>
            <button class="pl-btn stroke ctl icon ghost" id="pl-audio" title="Audio track"><span class="ct">${ICONS.audio}</span></button>
            <button class="pl-btn stroke ctl icon ghost" id="pl-cc" title="Subtitles (C)"><span class="ct">${ICONS.cc}</span></button>
            <button class="pl-btn stroke ctl icon ghost fs" id="pl-full" title="Fullscreen (F)"><span class="ct">${ICONS.full}</span></button>
          </div>
        </div>
        <div class="pl-picker" id="pl-picker" hidden></div>`;
      this.wire();
    },

    wire() {
      const host = this.host();
      const video = $('#pl-video', host);
      const showUI = () => {
        host.classList.add('show-ui');
        host.classList.remove('idle');
        clearTimeout(this.hideTimer);
        this.hideTimer = setTimeout(() => {
          if (!video.paused) { host.classList.remove('show-ui'); host.classList.add('idle'); }
        }, 3200);
      };
      host.onmousemove = showUI;
      showUI();
      $('#pl-back', host).onclick = () => this.close();
      $('#pl-toggle', host).onclick = () => { video.paused ? video.play().catch(() => {}) : video.pause(); showUI(); };
      /* The mute button is the quick toggle and also opens the slider, so a
         click never costs the user a second target to find. */
      const volBox = $('#pl-vol', host), volRange = $('#pl-volrange', host);
      $('#pl-mute', host).onclick = () => { this.toggleMute(); volBox.classList.add('open'); };
      volBox.addEventListener('mouseleave', () => volBox.classList.remove('open'));
      volRange.addEventListener('input', () => this.setVolume(Number(volRange.value) / 100));
      volRange.addEventListener('focus', () => volBox.classList.add('open'));
      $('#pl-ar', host).onclick = () => { this.cycleAspect(1); showUI(); };
      this.applyAspect(this.aspectNow());
      $('#pl-full', host).onclick = () => this.fullscreen();
      /* Keep the bar behaving the same in and out of fullscreen: the controls
         still hide on idle, and the button still says what it will do. */
      const onFsChange = () => {
        const on = !!document.fullscreenElement;
        this.rememberFull(on);
        const b = $('#pl-full', host);
        if (b) b.title = on ? 'Exit fullscreen (F)' : 'Fullscreen (F)';
        showUI();
      };
      document.addEventListener('fullscreenchange', onFsChange);
      this._fsChange = onFsChange;
      $('#pl-pip', host).onclick = async () => { try { document.pictureInPictureElement ? await document.exitPictureInPicture() : await video.requestPictureInPicture(); } catch (e) {} };
      const listBtn = $('#pl-list', host);
      if (listBtn) listBtn.onclick = () => { this.togglePicker(); showUI(); };
      const real = $('#pl-real', host);
      if (real) real.onclick = () => this.offerReal();
      $('#pl-cc', host).onclick = () => this.menu('subs');
      $('#pl-audio', host).onclick = () => this.menu('audio');

      video.addEventListener('click', () => { video.paused ? video.play().catch(() => {}) : video.pause(); });
      video.addEventListener('dblclick', () => this.fullscreen());
      video.addEventListener('playing', () => { $('#pl-spin', host).style.display = 'none'; $('#pl-big', host).classList.remove('show'); this.syncToggle(); });
      /* A panel that is up has already said what happened. A spinner behind it
         says the app is still working on the thing it just gave up on. */
      video.addEventListener('waiting', () => { if (!this.panelUp) $('#pl-spin', host).style.display = 'block'; });
      video.addEventListener('pause', () => { this.syncToggle(); host.classList.add('show-ui'); });
      video.addEventListener('timeupdate', () => this.syncTime());
      video.addEventListener('progress', () => this.syncBuffer());
      video.addEventListener('loadedmetadata', () => { this.syncTime(); if (this.resume && this.resume > 5) { video.currentTime = this.resume; this.resume = null; } });
      /* A window on a stream: seek in, stop out. Used by the trailer chain's
         last resort, the film's own thirty seconds. */
      if (this.item && this.item.startAt) {
        video.addEventListener('loadedmetadata', () => { try { video.currentTime = this.item.startAt; } catch (e) {} }, { once: true });
      }
      if (this.item && this.item.endAt) {
        video.addEventListener('timeupdate', () => {
          if (!this.item || !this.item.endAt) return;
          if (video.currentTime >= this.item.endAt) { video.pause(); this.ended(); }
        });
      }
      if (this.item && this.item.titleCard) this.card(video);
      video.addEventListener('ended', () => this.ended());
      /* A plain video element says only a number: 2 network, 3 decode,
         4 source not supported. The number decides the sentence, and only the
         first of them is worth a retry. */
      video.addEventListener('error', async () => {
        if (this.recovering) return;
        const code = video.error && video.error.code;
        let key = window.StreamError.fromElement(code);
        let raw = 'element error ' + (code || 0);
        /* A 4 says only "I could not use what came back". That covers a title
           the panel no longer serves and a format this build cannot decode, and
           the two need different sentences, so the address is asked for its
           status once - on failure, never on the way in. One exit either way. */
        this.noteDiag({ code: 'element error ' + (code || 0) });
        if (Number(code) === 4 && this.url) {
          let pr = null;
          try { pr = await API.streamProbe(this.url); } catch (e) { pr = null; }
          if (!this.open) return;
          const st = Number(pr && pr.status) || 0;
          this.noteDiag({ status: st, type: pr && pr.type, bytes: pr && pr.bytes, detail: pr && pr.error });
          if (st === 404 || st === 410) { key = 'gone'; raw += ', HTTP ' + st; }
          else if (st === 401 || st === 403) { key = window.StreamError.byStatus(st, ''); raw += ', HTTP ' + st; }
        }
        this.failStream(key, raw);
      });

      const bar = $('#pl-progress', host);
      if (bar) {
        const seek = (e) => {
          const r = bar.getBoundingClientRect();
          const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          const d = this.durationOf();
          if (d > 0) this.seekTo(p * d);
        };
        let dragging = false;
        bar.addEventListener('mousedown', (e) => { dragging = true; seek(e); });
        window.addEventListener('mousemove', (e) => {
          if (dragging) seek(e);
          const r = bar.getBoundingClientRect();
          if (e.clientX >= r.left && e.clientX <= r.right && video.duration) {
            const p = (e.clientX - r.left) / r.width;
            const tip = $('#pl-tip', host);
            tip.style.left = (e.clientX - r.left) + 'px';
            tip.textContent = fmtDur(p * video.duration);
          }
        });
        window.addEventListener('mouseup', () => { dragging = false; });
      }

      this._keys = (e) => {
        if (!this.open) return;
        const tag = (e.target && e.target.tagName) || '';
        if (/INPUT|SELECT|TEXTAREA/.test(tag)) return;
        switch (e.key) {
          case ' ': case 'k': e.preventDefault(); video.paused ? video.play().catch(() => {}) : video.pause(); break;
          case 'ArrowRight': e.preventDefault(); this.seekTo(this.clock() + 10); break;
          case 'ArrowLeft': e.preventDefault(); this.seekTo(this.clock() - 10); break;
          case 'ArrowUp': e.preventDefault(); this.setVolume(video.volume + 0.05); break;
          case 'ArrowDown': e.preventDefault(); this.setVolume(video.volume - 0.05); break;
          case 'm': this.toggleMute(); break;
          case 'f': this.fullscreen(); break;
          case 'c': this.menu('subs'); break;
          case 'a': this.menu('audio'); break;
          case 'r': this.cycleAspect(e.shiftKey ? -1 : 1); break;
          case 'Escape': if (document.fullscreenElement) document.exitFullscreen(); else this.close(); break;
        }
        showUI();
      };
      document.addEventListener('keydown', this._keys);
      this.saveTimer = setInterval(() => this.persist(), 5000);
    },

    attach(url, ext) {
      const video = $('#pl-video', this.host());
      /* A conversion or a retry replaces the panel that was showing. */
      const stale = $('.pl-error', this.host());
      if (stale) stale.remove();
      this.destroyEngines();
      this.recovering = false;
      /* Kept, because try again has to re-open the same kind of stream the
         first attempt was: retrying an mp4 as a playlist was never going to
         work. */
      this.ext = ext || '';
      this.tsTries = 0;
      this.mediaTries = 0;
      this.outcome = '';
      this.panelUp = false;
      const isTs = /\.ts(\?|$)/i.test(url) || ext === 'ts';
      const isM3u8 = /\.m3u8(\?|$)/i.test(url) || ext === 'm3u8';
      this.noteDiag({ ext: ext || '', engine: isTs ? 'mpegts' : isM3u8 ? 'hls.js' : 'video' });
      const savedVol = Number(App.settings.volume);
      /* A saved zero is a muted session, not a reason to start silent: the last
         level he actually chose is what comes back. */
      const startVol = Number.isFinite(savedVol) ? (savedVol > 0 && savedVol <= 1 ? savedVol : this.lastLevel()) : 1;
      video.volume = startVol;
      if (Number.isFinite(savedVol) && savedVol > 0) App.settings.volumeLast = savedVol;
      /* Put the slider where the sound actually is before the first paint, or a
         restored 28% shows a thumb at 100. */
      this.syncMute();
      if (!video._volBound) {
        video._volBound = true;
        video.addEventListener('volumechange', () => {
          clearTimeout(video._volT);
          if (video.volume > 0 && !video.muted) App.settings.volumeLast = video.volume;
          video._volT = setTimeout(() => API.setSettings({
            volume: Math.round(video.volume * 100) / 100,
            volumeLast: Math.round((App.settings.volumeLast || video.volume) * 100) / 100
          }).catch(() => {}), 600);
        });
      }

      if (isTs && window.mpegts && window.mpegts.isSupported()) {
        this.tsTries = 0;
        this.startTs(url);
      } else if (isM3u8 && window.Hls && window.Hls.isSupported()) {
        const hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: this.item.kind === 'live',
          backBufferLength: 60,
          maxBufferLength: 30,
          manifestLoadingTimeOut: 15000,
          fragLoadingMaxRetry: 4
        });
        this.hls = hls;
        let netRetries = 0;
        hls.on(window.Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && netRetries < 3) {
            netRetries++;
            this.recovering = true;
            const again = () => {
              if (!this.open || this.hls !== hls) return;
              /* startLoad() restarts loading from a level, and there is no
                 level when the playlist itself never arrived, which is the
                 commonest failure of the three. That case asks for the
                 address again instead, or the retry is a no-op and the
                 spinner turns for ever with nothing said. */
              if (/manifest|levelLoadError|levelEmptyError/i.test(String(data.details || ''))
                  || !hls.levels || !hls.levels.length) hls.loadSource(url);
              else hls.startLoad();
            };
            setTimeout(again, 800 * netRetries);
            return;
          }
          /* Two attempts at recovery, then the truth: a codec the player
             cannot handle never recovers, and retrying it forever leaves the
             spinner turning with nothing said. */
          if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && this.mediaTries < 2) {
            this.mediaTries++;
            hls.recoverMediaError();
            return;
          }
          /* A signed trailer URL can run out or be refused. One re-read of the
             page, then the same URL again; a second failure is final. */
          if (this.item && this.item.transient && window.TrailerPlay && !this.imdbRetried
              && data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
            this.imdbRetried = true;
            window.TrailerPlay.replay(this.item).catch(() => {});
            return;
          }
          /* The engine's own words never reach the screen. They are mapped
             onto one of five sentences and kept for whoever asks for them. */
          this.failStream(window.StreamError.fromHls(data), (data.details || '') + (data.response && data.response.code ? ' (HTTP ' + data.response.code + ')' : '') + ' [' + data.type + '] ' + (data.reason || ''));
        });
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          this.recovering = false;
          netRetries = 0;
          this.readTracks();
          video.play().catch(() => {});
        });
        hls.on(window.Hls.Events.LEVEL_SWITCHED, () => this.syncQuality());
      } else {
        video.src = url;
        video.play().catch(() => {});
      }
      // external subtitles
      this.loadSubs();
    },

    readTracks() {
      const hls = this.hls;
      this.tracks.audio = (hls && hls.audioTracks) ? hls.audioTracks.map((t, i) => ({ i, name: t.name || t.lang || 'Track ' + (i + 1), lang: t.lang })) : [];
      this.tracks.subs = (hls && hls.subtitleTracks) ? hls.subtitleTracks.map((t, i) => ({ i, name: t.name || t.lang || 'Subtitle ' + (i + 1), lang: t.lang })) : [];
      if (!this._prefsApplied) { this._prefsApplied = true; this.applyTrackPrefs(); }
      if (this.tracks.audio.length > 1) $('#pl-audio', this.host()).style.color = 'var(--accent)';
      if (this.tracks.subs.length) $('#pl-cc', this.host()).style.color = 'var(--accent)';
    },

    async loadSubs() {
      const subs = this.item.subs || [];
      if (!subs.length) return;
      const video = $('#pl-video', this.host());
      for (const s of subs.slice(0, 6)) {
        try {
          const vtt = await API.subtitles(s.url);
          const blob = new Blob([vtt], { type: 'text/vtt' });
          const track = document.createElement('track');
          track.kind = 'subtitles';
          track.label = s.label || s.lang || 'Subtitle';
          track.srclang = s.lang || 'und';
          track.src = URL.createObjectURL(blob);
          video.appendChild(track);
          this.tracks.subs.push({ i: this.tracks.subs.length, name: track.label, external: track });
        } catch (e) {}
      }
      if (this.tracks.subs.length) $('#pl-cc', this.host()).style.color = 'var(--accent)';
    },

    menu(kind) {
      if (kind === 'audio' && this.hls) this.readTracks();
      const host = this.host();
      const old = $('.pl-menu', host);
      if (old) old.remove();
      const list = kind === 'audio' ? this.tracks.audio : this.tracks.subs;
      const title = kind === 'audio' ? 'Audio' : 'Subtitles';
      const box = document.createElement('div');
      box.className = 'pl-menu';
      const offBtn = kind === 'subs' ? `<button data-off="1" class="${!this.subsOn ? 'on' : ''}"><span>Off</span><span class="tick">${ICONS.check}</span></button>` : '';
      box.innerHTML = `<h4>${title}</h4>${offBtn}${list.length ? list.map((t, i) => `<button data-i="${t.i}" class="${(kind === 'audio' ? this.audioIdx : this.subsIdx) === t.i ? 'on' : ''}"><span>${esc(t.name)}</span><span class="tick">${ICONS.check}</span></button>`).join('') : `<button disabled style="color:var(--dim)">${kind === 'audio' ? 'This stream has one audio track' : 'No subtitles offered by the provider'}</button>`}`;
      host.appendChild(box);
      box.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.off) { this.setSubs(-1); }
        else if (b.dataset.i != null) { kind === 'audio' ? this.setAudio(Number(b.dataset.i)) : this.setSubs(Number(b.dataset.i)); }
        box.remove();
      });
      setTimeout(() => document.addEventListener('mousedown', function h(ev) {
        if (!box.contains(ev.target)) { box.remove(); document.removeEventListener('mousedown', h); }
      }), 10);
    },

    trackKey() {
      const it = this.item || {};
      return it.series ? 'series:' + it.series : (it.kind || 'movie') + ':' + it.id;
    },
    rememberTrack(kind, value) {
      const prefs = App.library.trackPrefs || (App.library.trackPrefs = {});
      const k = this.trackKey();
      prefs[k] = Object.assign({}, prefs[k], { [kind]: value });
      App.persist();
    },
    applyTrackPrefs() {
      const prefs = (App.library.trackPrefs || {})[this.trackKey()];
      if (!prefs) return;
      if (prefs.audio != null && this.tracks.audio[prefs.audio]) this.setAudio(prefs.audio, true);
      if (prefs.sub != null && this.tracks.subs.length) this.setSubs(prefs.sub, true);
    },
    setAudio(i, quiet) {
      this.audioIdx = i;
      if (this.hls && this.hls.audioTracks && this.hls.audioTracks[i]) this.hls.audioTrack = i;
      const t = this.tracks.audio[i];
      this.rememberTrack('audio', i);
      if (!quiet) App.toast('Audio: ' + (t ? t.name : i));
    },
    setSubs(i, quiet) {
      this.subsIdx = i;
      const video = $('#pl-video', this.host());
      const ext = this.tracks.subs.find(t => t.i === i && t.external);
      if (this.hls && this.hls.subtitleTracks && this.hls.subtitleTracks[i]) {
        this.hls.subtitleDisplay = true;
        this.hls.subtitleTrack = i;
        this.subsOn = true;
      } else if (ext) {
        [...video.textTracks].forEach(t => t.mode = 'disabled');
        ext.external.track.mode = 'showing';
        this.subsOn = true;
      } else {
        if (this.hls) { this.hls.subtitleDisplay = false; this.hls.subtitleTrack = -1; }
        [...video.textTracks].forEach(t => t.mode = 'disabled');
        this.subsOn = false;
      }
      this.rememberTrack('sub', i);
      if (!quiet) App.toast(i < 0 ? 'Subtitles off' : 'Subtitles on');
    },

    syncToggle() {
      const video = $('#pl-video', this.host());
      const b = $('#pl-toggle', this.host());
      if (b) b.innerHTML = video.paused ? ICONS.play : ICONS.pause;
    },
    /* The last level the user actually chose, so coming off zero restores it
       instead of jumping to full. Kept in settings, so it survives a restart. */
    lastLevel() {
      const v = Number(App.settings.volumeLast);
      return Number.isFinite(v) && v > 0 ? v : 0.7;
    },
    setVolume(level) {
      const video = $('#pl-video', this.host());
      if (!video) return;
      const nv = Math.max(0, Math.min(1, level));
      video.volume = nv;
      video.muted = nv === 0;
      if (nv > 0) App.settings.volumeLast = nv;
      this.syncMute();
    },
    toggleMute() {
      const video = $('#pl-video', this.host());
      if (!video) return;
      if (video.muted || video.volume === 0) {
        video.muted = false;
        if (video.volume === 0) video.volume = this.lastLevel();
      } else {
        App.settings.volumeLast = video.volume;
        video.muted = true;
      }
      this.syncMute();
    },
    syncMute() {
      const video = $('#pl-video', this.host());
      const b = $('#pl-mute', this.host());
      const r = $('#pl-volrange', this.host());
      if (b) b.innerHTML = VolIcon(video);
      /* Muted shows the slider at zero: dragging it off zero is what brings the
         sound back, and it comes back at the level the drag lands on. */
      if (r) r.value = String(Math.round((video.muted ? 0 : video.volume) * 100));
    },
    syncTime() {
      const video = $('#pl-video', this.host());
      if (!video) return;
      const fill = $('#pl-fill', this.host()), knob = $('#pl-knob', this.host()), time = $('#pl-time', this.host());
      const d = this.durationOf();
      const cur = this.clock();
      if (d > 0) {
        const p = Math.min(100, (cur / d) * 100);
        if (fill) fill.style.width = p + '%';
        if (knob) knob.style.left = p + '%';
        if (time) time.textContent = `${fmtDur(cur)} / ${fmtDur(d)}`;
      } else if (time) {
        time.textContent = fmtDur(cur);
      }
    },
    /* A converted stream arrives without an index, so the browser cannot report
       a duration for it. The converter measured one before it started, and a
       restart at a later second is offset by where that restart began. */
    durationOf() {
      const video = $('#pl-video', this.host());
      const d = video && video.duration;
      if (isFinite(d) && d > 0) return d;
      return (this.durOverride && isFinite(this.durOverride)) ? this.durOverride : 0;
    },
    clock() {
      const video = $('#pl-video', this.host());
      const at = video && isFinite(video.currentTime) ? video.currentTime : 0;
      return at + (this.remuxAt || 0);
    },
    /* A converted stream cannot be seeked inside the element: there is no index
       to jump through. A seek asks the converter for a fresh one starting at
       that second, which costs a second or two and no re-encode. */
    async seekTo(t) {
      const d = this.durationOf();
      let to = Number(t) || 0;
      if (d > 0) to = Math.min(d, Math.max(0, to));
      if (this.remuxAt == null) {
        const video = $('#pl-video', this.host());
        if (video) video.currentTime = to;
        return;
      }
      await this.seekRemux(to);
    },
    /* The conversion the app can do for itself: the bytes are fine and only the
       wrapper is wrong, which is the mkv case. Asked for once per attempt. */
    async tryRemux(ext, raw) {
      this.remuxTried = true;
      this.recovering = true;
      const S = window.StreamError;
      this.fail('Converting this stream', 'Your provider serves this one as .' + ext + '. Converting it so it can play here.', { retry: false });
      let r = null;
      try {
        r = await API.remux({ kind: this.diag.kind, id: this.diag.id, ext: ext, url: this.url, at: 0 });
      } catch (e) { r = { ok: false, reason: e.message }; }
      if (!this.open) { try { await API.remuxStop(); } catch (e) {} return; }
      if (!r || !r.ok) {
        this.recovering = false;
        this.noteDiag({ remux: (r && r.reason) || 'the converter did not start', bin: (r && r.bin) || '' });
        const o = S.container(ext, (r && r.reason) || '');
        this.fail(o.title, o.body, { retry: false, raw: raw });
        return;
      }
      this.noteDiag({ remux: r.mode + ' with the app\'s own converter', bin: r.bin || '', ext: 'mp4' });
      this.remuxAt = 0;
      this.durOverride = Number(r.duration) || 0;
      this.recovering = false;
      this.attach(r.url, 'mp4');
    },
    async seekRemux(t) {
      const to = Math.max(0, Math.round(Number(t) || 0));
      let r = null;
      try {
        r = await API.remux({ kind: this.diag.kind, id: this.diag.id, ext: this.diag.ext, url: this.url, at: to });
      } catch (e) { r = { ok: false, reason: e.message }; }
      if (!this.open) { try { await API.remuxStop(); } catch (e) {} return; }
      if (!r || !r.ok) { this.noteDiag({ remux: (r && r.reason) || 'the converter did not restart' }); return; }
      this.remuxAt = to;
      if (r.duration) this.durOverride = Number(r.duration) + to;
      this.attach(r.url, 'mp4');
      const video = $('#pl-video', this.host());
      if (video) video.currentTime = 0;
    },
    syncBuffer() {
      const video = $('#pl-video', this.host());
      const buf = $('#pl-buf', this.host());
      if (buf && video.buffered.length && isFinite(video.duration)) {
        buf.style.width = (video.buffered.end(video.buffered.length - 1) / video.duration) * 100 + '%';
      }
    },
    syncQuality() {
      if (!this.hls || !this.hls.levels) return;
      const l = this.hls.levels[this.hls.currentLevel];
      const q = $('#pl-quality', this.host());
      if (q && l && l.height) q.textContent = l.height + 'p';
    },

    persist() {
      const video = $('#pl-video', this.host());
      if (!video || this.item.kind === 'live') return;
      const d = this.durationOf();
      const cur = this.clock();
      if (!d || !isFinite(d) || d < 30) return;
      if (cur < 10) return;
      App.setProgress(this.item.kind + ':' + this.item.id, cur, d);
    },

    ended() {
      this.persist();
      if (this.next) {
        const n = this.next;
        App.toast('Next: ' + n.name);
        setTimeout(() => this.play(n), 600);
      }
    },

    /* Aspect ratio. Auto is the only mode that reads the stream: the video
       element reports the picture's own size and pixel aspect, and contain fits
       that frame without distortion. 16:9 and 4:3 fit the picture inside that
       frame; Fill stretches it to the window and Zoom crops it, both on purpose;
       Original draws it at its own pixel size. */
    ASPECTS: ['auto', '16x9', '4x3', 'fill', 'zoom', 'orig'],
    ASPECT_LABEL: { auto: 'Auto', '16x9': '16:9', '4x3': '4:3', fill: 'Fill', zoom: 'Zoom', orig: 'Original' },

    aspectNow() {
      const a = App.settings.aspect;
      return this.ASPECTS.indexOf(a) >= 0 ? a : 'auto';
    },

    applyAspect(mode) {
      const host = this.host();
      const m = this.ASPECTS.indexOf(mode) >= 0 ? mode : 'auto';
      this.ASPECTS.forEach((x) => host.classList.remove('ar-' + x));
      host.classList.add('ar-' + m);
      App.settings.aspect = m;
      const lbl = $('#pl-ar-lbl', host);
      if (lbl) lbl.textContent = this.ASPECT_LABEL[m];
      const b = $('#pl-ar', host);
      if (b) b.title = 'Aspect ratio: ' + this.ASPECT_LABEL[m] + ' (R)';
      return m;
    },

    setAspect(mode) {
      const m = this.applyAspect(mode);
      try { API.setSettings({ aspect: m }).catch(() => {}); } catch (e) {}
      return m;
    },

    cycleAspect(dir) {
      const cur = this.aspectNow();
      const i = this.ASPECTS.indexOf(cur);
      const n = this.ASPECTS.length;
      return this.setAspect(this.ASPECTS[(i + (dir < 0 ? n - 1 : 1)) % n]);
    },

    /* The title card over a clip: the app's own type, fading out after
       cardSeconds. It is what keeps a window on the film from reading as a
       broken trailer. */
    card(video) {
      const host = this.host();
      if (!host || !this.item || !this.item.titleCard) return;
      const old = host.querySelector('.pl-card');
      if (old) old.remove();
      const el = document.createElement('div');
      el.className = 'pl-card';
      el.innerHTML = '<b>' + esc(this.item.titleCard) + '</b>';
      host.appendChild(el);
      const secs = Math.max(800, (this.item.cardSeconds || 3.5) * 1000);
      requestAnimationFrame(() => el.classList.add('on'));
      this.cardTimer = setTimeout(() => { el.classList.remove('on'); setTimeout(() => { try { el.remove(); } catch (e) {} }, 700); }, secs);
    },

    /* Fullscreen is the player element, not the window: the window keeps its
       own size, so leaving fullscreen puts the picture back on exactly the
       rectangle it had, without a resize in between. The mode is remembered
       and reopened in, because a person who watches full screen watches full
       screen. */
    fullscreen() {
      const host = this.host();
      if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
      const p = host.requestFullscreen && host.requestFullscreen();
      if (p && p.catch) p.catch(() => {});
    },

    rememberFull(on) {
      App.settings.playerFull = !!on;
      try { API.setSettings({ playerFull: !!on }).catch(() => {}); } catch (e) {}
    },

    /* The address with the account taken out of it. A panel puts the username
       and password in the path as well as the query string, so both are
       replaced. What is left is the shape, which is what a diagnosis needs. */
    maskUrl(u) {
      return String(u || '')
        .replace(/(\/(?:live|movie|series|timeshift)\/)[^\/\s"']+\/[^\/\s"']+\//gi, '$1***/***/')
        .replace(/([?&](?:username|password)=)[^&\s"']*/gi, '$1***');
    },

    noteDiag(patch) {
      if (!this.diag) this.diag = {};
      Object.keys(patch || {}).forEach((k) => {
        const v = patch[k];
        if (v !== undefined && v !== null && v !== '') this.diag[k] = v;
      });
    },

    /* The one line under the sentence: status, what was asked for, the
       container, and the engine's own code. No engine prose. */
    diagBrief() {
      const g = this.diag || {};
      const bits = [];
      bits.push(g.status ? ('HTTP ' + g.status) : 'no HTTP answer');
      if (g.kind) bits.push(g.kind);
      bits.push('.' + (g.ext || 'mp4'));
      if (g.engine) bits.push(g.engine + (g.code ? ' ' + g.code : ''));
      return bits.join(' \u00b7 ');
    },

    /* Everything a person can paste back, and nothing that names the account. */
    diagText(version) {
      const g = this.diag || {};
      const L = [];
      L.push('Cinema stream failure' + (version ? ' (app ' + version + ')' : ''));
      L.push('Title: ' + (g.name || 'unknown') + (g.kind ? ' [' + g.kind + ']' : ''));
      if (g.id) L.push('Stream id: ' + g.id);
      const sid = g.seriesId || (this.item && this.item.seriesId) || '';
      if (sid) L.push('Series id: ' + sid);
      L.push('Container tried: .' + (g.ext || 'mp4') + (g.ext ? '' : ' (the panel named none)'));
      L.push('Address: ' + this.maskUrl(this.url || ''));
      L.push('HTTP: ' + (g.status ? g.status : 'no answer') + (g.type ? ' ' + g.type : '') + (g.bytes ? ' ' + g.bytes + ' bytes' : ''));
      L.push('Engine: ' + (g.engine || 'unknown') + (g.code ? ' ' + g.code : ''));
      if (g.detail) L.push('Detail: ' + g.detail);
      if (g.remux) L.push('Converter: ' + g.remux + (g.bin ? ' (' + g.bin + ')' : ''));
      if (g.note) L.push('Note: ' + g.note);
      return L.join('\n');
    },

    async copyDiag() {
      let version = '';
      try { const i = await window.nova.info(); version = (i && i.version) || ''; } catch (e) {}
      const text = this.diagText(version);
      try { await API.copy(text); return true; } catch (e) {}
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand && document.execCommand('copy');
        ta.remove();
        return !!ok;
      } catch (e) { return false; }
    },

    fail(title, body, opts) {
      const o = opts || {};
      /* The internals used to live behind a chord, because the panel is the one
         thing he judges the app by. That cost two round trips on a single show:
         every failure read "this stream would not play" and named nothing. The
         sentence still stays plain; the cause now sits under it in one line,
         with a copy button, so the next report is evidence. */
      window.__novaErr = title + ' :: ' + (body || '') + (o.raw ? ' :: ' + o.raw : '');
      const host = this.host();
      const old = $('.pl-error', host);
      if (old) old.remove();
      if (this._rawKeys) { document.removeEventListener('keydown', this._rawKeys); this._rawKeys = null; }
      /* One state at a time: the spinner stops, and cannot come back while
         the panel is up. */
      this.panelUp = true;
      const spin = $('#pl-spin', host);
      if (spin) spin.style.display = 'none';
      const d = document.createElement('div');
      d.className = 'pl-error';
      const brief = this.diagBrief();
      d.innerHTML = `<div><h3>${esc(title)}</h3><p>${esc(body || '')}</p>`
        + (brief ? `<p class="pl-err-why">${esc(brief)}</p>` : '')
        + '<div style="display:flex;gap:8px;justify-content:center;margin-top:16px">'
        + (o.retry === false ? '' : '<button class="btn ctl ghost" id="pl-retry"><span class="ct"><span class="lbl">Try again</span></span></button>')
        + '<button class="btn ctl ghost" id="pl-copy"><span class="ct"><span class="lbl">Copy details</span></span></button>'
        + '<button class="btn ctl ghost" id="pl-close2"><span class="ct"><span class="lbl">Close</span></span></button></div>'
        + '<pre class="pl-err-raw" hidden></pre></div>';
      host.appendChild(d);
      const copyBtn = $('#pl-copy', d);
      if (copyBtn) copyBtn.onclick = async () => {
        const ok = await this.copyDiag();
        const lbl = $('.lbl', copyBtn);
        if (lbl) lbl.textContent = ok ? 'Copied' : 'Copy failed';
        setTimeout(() => { const l = $('.lbl', copyBtn); if (l) l.textContent = 'Copy details'; }, 2400);
      };
      const raw = $('.pl-err-raw', d);
      if (raw && o.raw) {
        raw.textContent = String(o.raw);
        this._rawKeys = (e) => {
          if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) { raw.hidden = !raw.hidden; }
        };
        document.addEventListener('keydown', this._rawKeys);
      }
      const again = $('#pl-retry', d);
      if (again) again.onclick = () => {
        /* Not in the same tick. A full slot is not released in a millisecond,
           and a button that seems to do nothing reads as a broken app. */
        again.disabled = true;
        const lbl = $('.lbl', again);
        if (lbl) lbl.textContent = 'Trying again';
        d.classList.add('waiting');
        setTimeout(() => {
          if (!this.open) return;
          d.remove();
          this.attach(this.url, this.ext);
        }, 1500);
      };
      $('#pl-close2', d).onclick = () => this.close();
    },

    /* One sentence per outcome, from lib/stream-error.js, and try again only
       where a retry can actually fix it. */
    failStream(key, raw) {
      const S = window.StreamError;
      /* A container this player cannot open is a different answer from a stream
         that arrived broken, and it is the one a series usually hits: a panel
         can serve one show as mkv while the films beside it are mp4. When the
         engine refuses bytes it was given and the container is one no Chromium
         can demux, the panel names the container instead of guessing. */
      const bad = S.containerOutcome(key, this.diag && this.diag.ext, this.diag && this.diag.status);
      /* A container the engine will not open is the one failure worth trying to
         convert rather than report: the bytes arrived and only the wrapper is
         wrong. Once per attempt, so a stream that cannot be converted does not
         loop. */
      if (bad && !this.remuxTried) { this.tryRemux(bad, raw); return; }
      const o = bad ? S.container(bad) : S.get(key);
      this.outcome = o.key;
      this.recovering = false;
      this.fail(o.title, o.body, { retry: o.retry, raw: raw });
    },

    /* The .ts path, re-enterable so a network blip can be waited out instead
       of ending the stream on the first one. */
    startTs(url) {
      const video = $('#pl-video', this.host());
      if (!video) return;
      if (this.mpeg) { try { this.mpeg.destroy(); } catch (e) {} this.mpeg = null; }
      const live = !!(this.item && this.item.kind === 'live');
      const p = window.mpegts.createPlayer({ type: 'mpegts', isLive: live, url }, {
        enableWorker: true, lazyLoad: false, liveBufferLatencyChasing: live,
        liveBufferLatencyMaxLatency: 3.0, liveBufferLatencyMinRemain: 0.6, autoCleanupSourceBuffer: true
      });
      this.mpeg = p;
      p.on(window.mpegts.Events.ERROR, (t, d) => {
        const kind = window.StreamError.fromMpegts(t, d);
        const raw = String(t || '') + (d && (d.msg || d.type) ? ' / ' + (d.msg || d.type) : '');
        this.noteDiag({ code: String(t || ''), detail: String((d && (d.msg || d.type)) || '') });
        /* Three tries, 800ms apart, exactly like the playlist path. The guard
           that used to be here read a flag only the playlist path ever set, so
           a .ts channel went to the panel on the first blip. */
        if (kind === 'unreachable' && this.tsTries < 3 && this.open) {
          this.tsTries++;
          this.recovering = true;
          setTimeout(() => { if (this.open) this.startTs(url); }, 800 * this.tsTries);
          return;
        }
        this.recovering = false;
        this.failStream(kind, raw);
      });
      p.attachMediaElement(video);
      p.load();
      video.play().catch(() => {});
    },

    destroyEngines() {
      if (this.hls) { try { this.hls.destroy(); } catch (e) {} this.hls = null; }
      if (this.mpeg) { try { this.mpeg.destroy(); } catch (e) {} this.mpeg = null; }
    },

    /* ---------------- the trailer picker ----------------
       The list IMDb states for this title, grouped: the show itself first, then
       seasons ascending, and inside a group the source's own order. It opens on
       the first page and fills in behind the viewer: a season that has not been
       fetched yet says so, and only a finished walk is allowed to say a season
       has none. */
    togglePicker() { if (this.pickerOpen) this.closePicker(); else this.openPicker(); },

    closePicker() {
      this.pickerOpen = false;
      this.pickerTok = (this.pickerTok || 0) + 1;
      const p = $('#pl-picker', this.host());
      if (p) { p.hidden = true; p.innerHTML = ''; }
      const b = $('#pl-list', this.host());
      if (b) b.classList.remove('on');
    },

    async openPicker() {
      const it = this.item;
      const p = $('#pl-picker', this.host());
      if (!it || !p) return;
      this.pickerOpen = true;
      this.pickerMore = false;
      this.pickerFail = null;
      const btn = $('#pl-list', this.host());
      if (btn) btn.classList.add('on');
      p.hidden = false;
      p.innerHTML = '<div class="pk-state looking">Looking for trailers</div>';
      const tok = (this.pickerTok = (this.pickerTok || 0) + 1);
      let g = null;
      try { g = await API.trailerGallery({ tconst: it.tconst || '', name: it.name || '', year: it.year || 0, kind: it.kind }); } catch (e) { g = null; }
      if (tok !== this.pickerTok || !this.pickerOpen) return;
      /* A failed read is said out loud, with a way to try again and a way out
         to IMDb. It is never drawn as an empty list. */
      if (!g || !g.ok) { this.picker = null; this.pickerFail = (g && g.reason) || 'error'; this.paintPicker(); return; }
      this.picker = g;
      this.paintPicker();
      let seasonCount = g.totals ? g.totals.seasonCount : null;
      /* A series whose season count the page did not state needs one read for
         it, so that a season with nothing can be told apart from one that has
         not been fetched. It comes after the list is on screen, never before. */
      if (it.kind === 'series' && !(seasonCount > 1)) {
        let s = null;
        try { s = await API.trailerSeasons({ tconst: g.tconst || it.tconst || '', name: it.name || '', year: it.year || 0 }); } catch (e) { s = null; }
        if (tok !== this.pickerTok || !this.pickerOpen) return;
        if (s && s.ok && s.seasonCount) seasonCount = s.seasonCount;
      }
      /* Phase two: keep paging behind the panel the viewer is already reading,
         and repaint only when the answer lands. A walk that stopped early is
         kept on the record: what is on screen is then a partial list, and the
         panel says so rather than pretending the list is finished. */
      if (g.more) {
        let g2 = null;
        try { g2 = await API.trailerGallery({ tconst: g.tconst, name: it.name || '', year: it.year || 0, kind: it.kind, continue: true, seasonCount: seasonCount }); } catch (e) { g2 = null; }
        if (tok !== this.pickerTok || !this.pickerOpen) return;
        if (g2 && g2.ok) {
          this.picker = g2;
          this.pickerFail = g2.complete ? null : (g2.stop || 'partial');
        } else {
          this.pickerFail = 'error';
        }
        this.paintPicker();
      }
    },

    paintPicker() {
      const g = this.picker;
      const p = $('#pl-picker', this.host());
      if (!p) return;
      const more = !!this.pickerMore;
      const fail = this.pickerFail;
      const dur = (s) => { const n = Number(s); if (!n) return ''; const m = Math.floor(n / 60); const r = Math.round(n % 60); return m + ':' + String(r < 10 ? '0' + r : r); };
      const row = (v) => `<button class="pk-row" data-vid="${esc(v.videoId || '')}">` +
        `<span class="pk-k">${esc(v.kindLabel || v.kind || '')}</span>` +
        `<span class="pk-n">${esc(v.name || 'Untitled')}</span>` +
        (dur(v.seconds) ? `<span class="pk-d">${dur(v.seconds)}</span>` : '') +
        `</button>`;
      const complete = !!(g && g.totals && g.totals.complete);
      /* A read is either still running or it has stopped. Stopped means it came
         back with a reason, or the answer it holds says no further page is
         coming: the panel may only say it is looking while a walk is running. */
      const stopped = !!fail || !!(g && !g.more && !complete);
      /* Only a series has a show-level list and seasons. A film's own group is
         its trailers, and heading it "Series" states something the item is not. */
      const isSeries = !!(this.item && this.item.kind === 'series');
      const shown = (g && g.order ? g.order : []).reduce((n, e) => n + (e.items || []).length + (more ? (e.extras || []).length : 0), 0);
      /* One group on a film says nothing the panel title has not already said:
         the count is folded into the title and the group header is not drawn. */
      const oneFilmGroup = !isSeries && !!g && (g.order || []).length === 1;
      const body = (g && g.order ? g.order : []).map((entry) => {
        const label = entry.group === 'series' ? (isSeries ? 'Series' : 'Trailers')
          : (isSeries ? 'Season ' + entry.group : 'Trailers');
        const items = entry.items || [];
        const extras = more ? (entry.extras || []) : [];
        const list = items.concat(extras);
        const state = entry.state || (list.length ? 'has' : (complete ? 'none' : 'unknown'));
        let inner;
        if (list.length) {
          inner = list.map(row).join('') + (entry.hidden ? `<div class="pk-note">${entry.hidden} more in this group</div>` : '');
        } else if (state === 'none') {
          inner = '<div class="pk-state">No trailers</div>';
        } else if (stopped) {
          /* With rows on screen the panel already says the list is not whole, so
             an empty group only has to say it was not read; with nothing on
             screen the sentence itself has to be here. */
          inner = '<div class="pk-state">' + (shown ? 'Not read' : 'The list could not be read') + '</div>';
        } else {
          inner = '<div class="pk-state looking">Still looking</div>';
        }
        const count = list.length ? list.length + (list.length === 1 ? ' video' : ' videos') : (state === 'none' ? 'none' : '');
        if (oneFilmGroup) return `<div class="pk-group">${inner}</div>`;
        return `<div class="pk-group"><div class="pk-head"><b>${esc(label)}</b><span>${esc(count)}</span></div>${inner}</div>`;
      }).join('');
      /* Three states, never two. An empty list is only "No trailers" when the
         source stated there are none; anything else says it is still looking,
         and a read that failed says so and offers a way on. */
      let inner = body;
      if (!g) {
        /* Three different things, three different sentences. "No match" is a
           statement about the title and is only said when IMDb answered; a
           lookup that never reached IMDb says so instead. */
        const why = fail === 'no-match' ? 'No IMDb match for this title'
          : (fail === 'unreachable' ? 'Could not reach IMDb'
            : (fail === 'no-name' ? 'Nothing to look up for this title' : 'Could not read the trailer list'));
        inner = `<div class="pk-state">${why}</div>`;
      } else if (!body) {
        inner = complete ? '<div class="pk-state">No trailers</div>'
          : (stopped ? '<div class="pk-state">The list could not be read</div>' : '<div class="pk-state looking">Still looking</div>');
      }
      /* One honest line instead of a column of empty season rows: the source
         gave no per-video season data, so there is nothing to put in them. */
      if (g && g.seasonsUnavailable) {
        inner += '<div class="pk-note">Per-season lists were not available for this title</div>';
      }
      /* A partial or failed read keeps its rows and says underneath that it is
         not the whole list, with the two honest ways forward. */
      const foot = (stopped || !complete)
        ? `<div class="pk-foot">${shown ? `<span class="pk-state${stopped ? '' : ' looking'}">${stopped ? 'The list could not be read' : 'Still looking'}</span>` : ''}` +
          `<button class="pk-again" id="pk-again">Try again</button>` +
          (stopped ? '<button class="pk-again" id="pk-imdb">Open on IMDb</button>' : '') + '</div>'
        : '';
      const extrasCount = g && g.picker ? g.picker.extrasCount : 0;
      /* A film's single group is the whole panel, so its count rides in the
         title instead of in a header under it. */
      const titleCount = oneFilmGroup && shown ? ' \u00b7 ' + shown + (shown === 1 ? ' video' : ' videos') : '';
      p.innerHTML = `<div class="pk-top"><span class="pk-title">Trailers${esc(titleCount)}</span>` +
        (extrasCount ? `<button class="pk-toggle${more ? ' on' : ''}" id="pk-more">${more ? 'Hide extras' : 'More'}</button>` : '') +
        `<button class="pk-x" id="pk-close" title="Close">${ICONS.close}</button></div>` +
        `<div class="pk-body">${inner}</div>` + foot;
      const x = $('#pk-close', p);
      if (x) x.onclick = () => this.closePicker();
      const m = $('#pk-more', p);
      if (m) m.onclick = () => { this.pickerMore = !this.pickerMore; this.paintPicker(); };
      const again = $('#pk-again', p);
      if (again) again.onclick = () => this.openPicker();
      const im = $('#pk-imdb', p);
      if (im) im.onclick = () => {
        const it = this.item || {};
        const t = String(it.tconst || '');
        API.openExternal(/^tt\d+$/.test(t) ? 'https://www.imdb.com/title/' + t + '/'
          : 'https://www.imdb.com/find/?q=' + encodeURIComponent(it.name || ''));
      };
      $$('.pk-row', p).forEach((b) => { b.onclick = () => this.playPick(b.getAttribute('data-vid')); });
    },

    /* A row plays in this player when the title's own page still carries that
       video's address. The page carries only the newest handful, so an older
       one opens on IMDb instead: never a different video, and never a dead
       button. */
    async playPick(videoId) {
      const it = this.item || {};
      if (!videoId) return;
      let r = null;
      try { r = await API.trailerVideo({ videoId: videoId, tconst: it.tconst || '', name: it.name || '', year: it.year || 0 }); } catch (e) { r = null; }
      if (r && r.ok && r.url) {
        this.closePicker();
        this.play({ url: r.url, ext: r.ext || 'mp4', transient: true, source: r.source || 'imdb', tconst: r.tconst || it.tconst || '',
          kind: it.kind, id: it.id, name: it.name });
        return;
      }
      /* The page no longer carries this video, so the only honest thing to do is
         open that exact video on IMDb - but never silently: the row says what is
         about to happen and the viewer chooses. */
      if (r && r.url) this.confirmExternal(r.url);
    },

    confirmExternal(url) {
      const p = document.querySelector('.pl-picker');
      if (!p) return;
      const old = p.querySelector('.pk-confirm');
      if (old) old.remove();
      const box = document.createElement('div');
      box.className = 'pk-confirm';
      box.innerHTML = '<span class="pk-confirm-t">This video is no longer on the title page. Opening it on IMDb in your browser.</span>' +
        '<button class="btn ctl ghost pk-confirm-go"><span class="ct"><span class="lbl">Open on IMDb</span></span></button>' +
        '<button class="btn ctl ghost pk-confirm-no"><span class="ct"><span class="lbl">Cancel</span></span></button>';
      p.appendChild(box);
      /* The panel is waiting on him now, not on the network: a header still
         saying "Looking for trailers" would read as work in progress. */
      const states = [...p.querySelectorAll('.pk-state')];
      states.forEach((el) => { el.dataset.wasDisplay = el.style.display; el.style.display = 'none'; });
      const close = () => {
        try { box.remove(); } catch (e) {}
        states.forEach((el) => { el.style.display = el.dataset.wasDisplay || ''; });
      };
      box.querySelector('.pk-confirm-no').onclick = close;
      box.querySelector('.pk-confirm-go').onclick = () => { close(); API.openExternal(url); };
    },

    /* The browser offer: shown only when the film's own clip is what played,
       and it opens the real trailer's own address, resolved, never a search. */
    async offerReal() {
      const it = this.item || {};
      let r = null;
      try { r = await API.trailerYoutube({ name: it.name || '', year: it.year || 0, tconst: it.tconst || '' }); } catch (e) { r = null; }
      /* The trailer's own page when the list could be read, the title's gallery
         page when only its IMDb number is known, and a search only for a name
         that is a title. A row named after its broadcast date gets no button at
         all rather than a search for the date, and a button that has nothing to
         open is taken away instead of quietly doing nothing. */
      const url = (window.TrailerOffer && TrailerOffer.offerTarget)
        ? TrailerOffer.offerTarget(it, r)
        : ((r && r.ok && r.url) ? String(r.url) : '');
      if (url) API.openExternal(url);
      else { const b = $('#pl-real', this.host()); if (b) b.remove(); }
      return url;
    },

    close() {
      if (!this.open) return;
      /* Nothing outlives the player: the converter is stopped here as well as
         by the request ending, so a closed player leaves no ffmpeg running. */
      try { API.remuxStop(); } catch (e) {}
      this.remuxAt = null;
      this.durOverride = 0;
      this.closePicker();
      this.picker = null;
      this.pickerFail = null;
      this.source = '';
      this.sourceName = '';
      try { const h = this.host(); if (h) h.dataset.source = ''; } catch (e) {}
      this.persist();
      clearInterval(this.saveTimer);
      if (this.cardTimer) { clearTimeout(this.cardTimer); this.cardTimer = null; }
      document.removeEventListener('keydown', this._keys);
      if (this._rawKeys) { document.removeEventListener('keydown', this._rawKeys); this._rawKeys = null; }
      if (this._fsChange) { document.removeEventListener('fullscreenchange', this._fsChange); this._fsChange = null; }
      this.destroyEngines();
      const host = this.host();
      host.classList.add('hidden');
      host.classList.remove('show-ui', 'idle');
      host.innerHTML = '';
      document.body.style.overflow = '';
      this.open = false;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
  };

  window.Player = P;
  /* The player's own state, reachable from outside the app: the gate reads
     App.player.source to tell a real trailer from the film's own preview. */
  App.player = P;
})();
