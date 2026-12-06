'use strict';
/* Nova - the slide-up guide. */
(function () {
  const { $, $$, esc, fmtClock, initials, ICONS, App } = UI;
  const API = window.API;
  const HOUR = 240;      // px per hour
  const ROW = 52;
  const HOURS = 8;

  const G = {
    open: false,
    from: 0,
    channels: [],
    data: {},

    async show() {
      const host = $('#guide');
      if (!this.channels.length) this.channels = (App.data.live || []).slice(0, 400);
      if (!this.channels.length) { App.toast('No channels loaded yet'); return; }
      host.classList.remove('hidden');
      this.open = true;
      const now = new Date();
      now.setMinutes(0, 0, 0);
      this.from = Math.floor(now.getTime() / 1000) - 3600;
      this.skeleton();
      await this.load();
      this.paint();
      this._keys = (e) => { if (e.key === 'Escape') this.hide(); };
      document.addEventListener('keydown', this._keys);
    },
    hide() {
      const host = $('#guide');
      host.classList.add('hidden');
      host.innerHTML = '';
      this.open = false;
      document.removeEventListener('keydown', this._keys);
    },
    skeleton() {
      const host = $('#guide');
      const d = new Date();
      host.innerHTML = `
        <div class="guide-head">
          <h3>TV guide</h3>
          <span class="date">${esc(d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}</span>
          <span class="spacer"></span>
          <button class="chip-btn ctl ghost sm" id="g-now"><span class="ct"><span class="lbl">Now</span></span></button>
          <button class="chip-btn ctl icon ghost sm" id="g-prev"><span class="ct">${ICONS.chevL}</span></button>
          <button class="chip-btn ctl icon ghost sm" id="g-next"><span class="ct">${ICONS.chevR}</span></button>
          <button class="pl-btn stroke ctl icon ghost" id="g-close"><span class="ct">${ICONS.close}</span></button>
        </div>
        <div class="guide-body">
          <div class="guide-channels"><div id="gch"></div></div>
          <div class="guide-scroll" id="gscroll"><div class="guide-ruler" id="gruler"></div><div class="guide-rows" id="grows"></div></div>
        </div>`;
      $('#g-close', host).onclick = () => this.hide();
      $('#g-now', host).onclick = () => { const n = new Date(); n.setMinutes(0, 0, 0); this.from = Math.floor(n.getTime() / 1000) - 3600; this.load().then(() => this.paint()); };
      $('#g-prev', host).onclick = () => { this.from -= HOURS * 3600; this.load().then(() => this.paint()); };
      $('#g-next', host).onclick = () => { this.from += HOURS * 3600; this.load().then(() => this.paint()); };
    },
    async load() {
      const ids = [...new Set(this.channels.map(c => c.epgId || c.id))].slice(0, 300);
      const to = this.from + HOURS * 3600;
      this.data = {};
      try { this.data = await API.epgWindow(ids, this.from, to) || {}; } catch (e) { this.data = {}; }
    },
    paint() {
      const host = $('#guide');
      const width = HOURS * HOUR;
      const scroll = $('#gscroll', host);
      const ruler = $('#gruler', host);
      ruler.style.width = width + 'px';
      const hours = [];
      for (let i = 0; i <= HOURS; i++) {
        const t = new Date((this.from + i * 3600) * 1000);
        hours.push(`<div class="guide-hour" style="left:${i * HOUR}px;width:${HOUR}px">${fmtClock(t)}</div>`);
      }
      ruler.innerHTML = hours.join('');

      const chHost = $('#gch', host);
      chHost.innerHTML = this.channels.map(c => `<div class="guide-ch" data-ch="${esc(c.id)}">
        <span class="ico">${c.art ? `<img src="${esc(c.art)}" alt="" onerror="this.style.display='none';this.parentNode.innerHTML='<span>${esc(initials(c.name))}</span>'">` : `<span>${esc(initials(c.name))}</span>`}</span>
        <b>${esc(c.name)}</b></div>`).join('');

      const rowsHost = $('#grows', host);
      const now = Math.floor(Date.now() / 1000);
      rowsHost.innerHTML = this.channels.map((c, idx) => {
        const key = c.epgId || c.id;
        const list = this.data[key] || [];
        const blocks = list.map(p => {
          const left = ((p.start - this.from) / 3600) * HOUR;
          const w = Math.max(30, ((p.stop - p.start) / 3600) * HOUR - 4);
          if (left + w < 0 || left > HOURS * HOUR) return '';
          const isNow = p.start <= now && p.stop > now;
          return `<div class="prog ${isNow ? 'on' : ''}" data-ch="${esc(c.id)}" data-start="${p.start}" data-stop="${p.stop}" style="left:${left}px;width:${w}px">
            <b>${esc(p.title || 'No programme data')}</b><span>${fmtClock(new Date(p.start * 1000))} - ${fmtClock(new Date(p.stop * 1000))}</span></div>`;
        }).join('');
        return `<div class="guide-row" data-ch="${esc(c.id)}" style="height:${ROW}px;width:${width}px">${blocks || `<div class="prog" style="left:0;width:${HOUR}px;opacity:.5"><b>No programme data</b><span>Your provider has no guide for this channel</span></div>`}</div>`;
      }).join('');

      const line = document.createElement('div');
      line.className = 'now-line';
      const pos = ((now - this.from) / 3600) * HOUR;
      line.style.left = pos + 'px';
      line.style.top = '34px';
      rowsHost.appendChild(line);

      // keep the channel column locked to the row scroll
      scroll.onscroll = () => { chHost.style.transform = `translateY(${-scroll.scrollTop}px)`; };
      const firstNow = ((now - this.from) / 3600) * HOUR - 60;
      scroll.scrollLeft = Math.max(0, firstNow);

      host.onclick = (e) => {
        const p = e.target.closest('.prog, .guide-ch');
        if (!p) return;
        const id = p.dataset.ch;
        const ch = this.channels.find(c => String(c.id) === String(id));
        if (!ch) return;
        this.hide();
        Player.play({ item: ch, kind: 'live', id: ch.id, name: ch.name, epgId: ch.epgId, art: ch.art });
      };
    }
  };
  window.Guide = G;
})();
