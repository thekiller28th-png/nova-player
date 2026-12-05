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
      this.item = { kind, id, name: o.name || item.name || '', subtitle: o.subtitle || '', epgId: o.epgId || item.epgId || '', series: o.series || '', subs: o.subs || item.subs || [] };
      this.next = o.next || null;
      this.resume = o.resume || null;
      this.open = true;
      this.render();
      const host = this.host();
      host.classList.remove('hidden');
      document.body.style.overflow = 'hidden';
      try {
        this.url = await API.streamUrl(kind, id, ext);
      } catch (e) {
        this.fail('Could not build the stream address', e.message || '');
        return;
      }
      this.attach(this.url, ext);
      App.addRecent({ kind: kind === 'live' ? 'live' : kind, id, name: this.item.name, art: o.art || item.art || '', ext, epgId: this.item.epgId });
    },

    render() {
      const it = this.item;
      const isLive = it.kind === 'live';
      this.host().innerHTML = `
        <video id="pl-video" playsinline></video>
        <div class="pl-center"><div class="pl-spinner" id="pl-spin"></div><div class="pl-big" id="pl-big">${ICONS.play}</div></div>
        <div class="pl-sub" id="pl-sub"></div>
        <div class="pl-top">
          <button class="pl-btn stroke" id="pl-back" title="Back (Esc)">${ICONS.back}</button>
          <div class="pl-title"><b>${esc(it.name)}</b><span id="pl-sub2">${esc(it.subtitle || '')}</span></div>
          <div class="pl-actions">
            <button class="pl-btn stroke" id="pl-audio" title="Audio track">${ICONS.audio}</button>
            <button class="pl-btn stroke" id="pl-cc" title="Subtitles (C)">${ICONS.cc}</button>
            <button class="pl-btn stroke" id="pl-full" title="Fullscreen (F)">${ICONS.full}</button>
          </div>
        </div>
        <div class="pl-bottom">
          <div class="pl-progress" id="pl-progress" ${isLive ? 'style="display:none"' : ''}>
            <div class="pl-track"><div class="pl-buffer" id="pl-buf"></div><div class="pl-fill" id="pl-fill"></div><div class="pl-knob" id="pl-knob"></div></div>
            <div class="pl-tip" id="pl-tip">0:00</div>
          </div>
          <div class="pl-controls">
            <button class="pl-btn" id="pl-toggle">${ICONS.play}</button>
            <button class="pl-btn stroke" id="pl-mute">${ICONS.vol}</button>
            <span class="pl-time" id="pl-time">${isLive ? '' : '0:00 / 0:00'}</span>
            <span class="pl-live" id="pl-live" style="${isLive ? '' : 'display:none'}"><i></i>LIVE</span>
            <span class="spacer"></span>
            <span class="pl-time" id="pl-quality"></span>
            <button class="pl-btn stroke" id="pl-pip" title="Picture in picture">${ICONS.grid}</button>
          </div>
        </div>`;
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
        }, 2600);
      };
      host.onmousemove = showUI;
      showUI();
      $('#pl-back', host).onclick = () => this.close();
      $('#pl-toggle', host).onclick = () => { video.paused ? video.play().catch(() => {}) : video.pause(); showUI(); };
      $('#pl-mute', host).onclick = () => { video.muted = !video.muted; this.syncMute(); };
      $('#pl-full', host).onclick = () => this.fullscreen();
      $('#pl-pip', host).onclick = async () => { try { document.pictureInPictureElement ? await document.exitPictureInPicture() : await video.requestPictureInPicture(); } catch (e) {} };
      $('#pl-cc', host).onclick = () => this.menu('subs');
      $('#pl-audio', host).onclick = () => this.menu('audio');

      video.addEventListener('click', () => { video.paused ? video.play().catch(() => {}) : video.pause(); });
      video.addEventListener('dblclick', () => this.fullscreen());
      video.addEventListener('playing', () => { $('#pl-spin', host).style.display = 'none'; $('#pl-big', host).classList.remove('show'); this.syncToggle(); });
      video.addEventListener('waiting', () => { $('#pl-spin', host).style.display = 'block'; });
      video.addEventListener('pause', () => { this.syncToggle(); host.classList.add('show-ui'); });
      video.addEventListener('timeupdate', () => this.syncTime());
      video.addEventListener('progress', () => this.syncBuffer());
      video.addEventListener('loadedmetadata', () => { this.syncTime(); if (this.resume && this.resume > 5) { video.currentTime = this.resume; this.resume = null; } });
      video.addEventListener('ended', () => this.ended());
      video.addEventListener('error', () => {
        if (!this.recovering) this.fail('This stream would not play', 'The provider did not deliver a playable stream. It may be offline, at its connection limit, or in a format this player cannot decode.');
      });

      const bar = $('#pl-progress', host);
      if (bar) {
        const seek = (e) => {
          const r = bar.getBoundingClientRect();
          const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          if (video.duration && isFinite(video.duration)) video.currentTime = p * video.duration;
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
          case 'ArrowRight': e.preventDefault(); if (isFinite(video.duration)) video.currentTime = Math.min(video.duration, video.currentTime + 10); break;
          case 'ArrowLeft': e.preventDefault(); if (isFinite(video.duration)) video.currentTime = Math.max(0, video.currentTime - 10); break;
          case 'ArrowUp': e.preventDefault(); video.volume = Math.min(1, video.volume + 0.05); break;
          case 'ArrowDown': e.preventDefault(); video.volume = Math.max(0, video.volume - 0.05); break;
          case 'm': video.muted = !video.muted; this.syncMute(); break;
          case 'f': this.fullscreen(); break;
          case 'c': this.menu('subs'); break;
          case 'a': this.menu('audio'); break;
          case 'Escape': if (document.fullscreenElement) document.exitFullscreen(); else this.close(); break;
        }
        showUI();
      };
      document.addEventListener('keydown', this._keys);
      this.saveTimer = setInterval(() => this.persist(), 5000);
    },

    attach(url, ext) {
      const video = $('#pl-video', this.host());
      this.destroyEngines();
      this.recovering = false;
      const isTs = /\.ts(\?|$)/i.test(url) || ext === 'ts';
      const isM3u8 = /\.m3u8(\?|$)/i.test(url) || ext === 'm3u8';
      video.volume = 1;

      if (isTs && window.mpegts && window.mpegts.isSupported()) {
        const p = window.mpegts.createPlayer({ type: 'mpegts', isLive: this.item.kind === 'live', url }, {
          enableWorker: true, lazyLoad: false, liveBufferLatencyChasing: this.item.kind === 'live',
          liveBufferLatencyMaxLatency: 3.0, liveBufferLatencyMinRemain: 0.6, autoCleanupSourceBuffer: true
        });
        this.mpeg = p;
        p.on(window.mpegts.Events.ERROR, (t, d) => { if (t !== 'NetworkError' || !this.recovering) this.fail('This stream would not play', String(d || t || '')); });
        p.attachMediaElement(video);
        p.load();
        video.play().catch(() => {});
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
            setTimeout(() => hls.startLoad(), 800 * netRetries);
            return;
          }
          if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); return; }
          this.fail('This stream would not play', (data.details || '') + (data.response && data.response.code ? ' (HTTP ' + data.response.code + ')' : ''));
        });
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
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

    setAudio(i) {
      this.audioIdx = i;
      if (this.hls && this.hls.audioTracks && this.hls.audioTracks[i]) this.hls.audioTrack = i;
      const t = this.tracks.audio[i];
      App.toast('Audio: ' + (t ? t.name : i));
    },
    setSubs(i) {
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
      App.toast(i < 0 ? 'Subtitles off' : 'Subtitles on');
    },

    syncToggle() {
      const video = $('#pl-video', this.host());
      const b = $('#pl-toggle', this.host());
      if (b) b.innerHTML = video.paused ? ICONS.play : ICONS.pause;
    },
    syncMute() {
      const video = $('#pl-video', this.host());
      const b = $('#pl-mute', this.host());
      if (b) b.innerHTML = video.muted || video.volume === 0 ? ICONS.mute : ICONS.vol;
    },
    syncTime() {
      const video = $('#pl-video', this.host());
      if (!video) return;
      const fill = $('#pl-fill', this.host()), knob = $('#pl-knob', this.host()), time = $('#pl-time', this.host());
      const d = video.duration;
      if (isFinite(d) && d > 0) {
        const p = (video.currentTime / d) * 100;
        if (fill) fill.style.width = p + '%';
        if (knob) knob.style.left = p + '%';
        if (time) time.textContent = `${fmtDur(video.currentTime)} / ${fmtDur(d)}`;
      } else if (time) {
        time.textContent = fmtDur(video.currentTime);
      }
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
      if (!isFinite(video.duration) || video.duration < 30) return;
      if (video.currentTime < 10) return;
      App.setProgress(this.item.kind + ':' + this.item.id, video.currentTime, video.duration);
    },

    ended() {
      this.persist();
      if (this.next) {
        const n = this.next;
        App.toast('Next: ' + n.name);
        setTimeout(() => this.play(n), 600);
      }
    },

    fullscreen() {
      const host = this.host();
      if (document.fullscreenElement) document.exitFullscreen();
      else host.requestFullscreen().catch(() => {});
    },

    fail(title, body) {
      const host = this.host();
      const old = $('.pl-error', host);
      if (old) old.remove();
      const d = document.createElement('div');
      d.className = 'pl-error';
      d.innerHTML = `<div><h3>${esc(title)}</h3><p>${esc(body || '')}</p><div style="display:flex;gap:8px;justify-content:center;margin-top:16px"><button class="btn btn-ghost" id="pl-retry">Try again</button><button class="btn btn-ghost" id="pl-close2">Close</button></div></div>`;
      host.appendChild(d);
      $('#pl-retry', d).onclick = () => { d.remove(); this.attach(this.url, /\.ts(\?|$)/i.test(this.url) ? 'ts' : 'm3u8'); };
      $('#pl-close2', d).onclick = () => this.close();
    },

    destroyEngines() {
      if (this.hls) { try { this.hls.destroy(); } catch (e) {} this.hls = null; }
      if (this.mpeg) { try { this.mpeg.destroy(); } catch (e) {} this.mpeg = null; }
    },

    close() {
      if (!this.open) return;
      this.persist();
      clearInterval(this.saveTimer);
      document.removeEventListener('keydown', this._keys);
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
})();
