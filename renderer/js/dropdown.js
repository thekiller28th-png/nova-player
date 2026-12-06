'use strict';
/* The app's only dropdown.

   One element owns the border, the radius and the shadow: closed it is the 42px
   control, open the same element grows. No gap, no second edge, no floating
   panel. Height is driven by a single requestAnimationFrame ticker per instance,
   so two animations can never race: every change of direction starts from the
   height that is on screen at that moment.

   Deliberate asymmetries, do not normalise: open 260ms, close 180ms.
   */
(function () {
  const OPEN_MS = 260, CLOSE_MS = 180, ROW_H = 35.5, MAX_ROWS = 8, CLOSED_H = 42;
  const reduced = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const chev = '<svg class="ic-right" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m9.5 6 6 6-6 6"/></svg>';

  function mount(host, opts) {
    if (!host || host.__dd) return host && host.__dd;
    const options = (opts && opts.options) || [];
    const state = { value: opts && opts.value, open: false, h: CLOSED_H, anim: null, raf: 0, up: false };

    host.classList.add('dd');
    host.innerHTML = `
      <button class="dd-head" type="button" aria-haspopup="listbox" aria-expanded="false">
        <span class="dd-in"><span class="dd-val"></span><span class="dd-chev">${chev}</span></span>
      </button>
      <div class="dd-hair"></div>
      <div class="dd-body" role="listbox">
        <div class="dd-trav" aria-hidden="true"></div>
        <div class="dd-rows"></div>
        <span class="dd-sheen" aria-hidden="true"></span>
      </div>`;
    const head = host.querySelector('.dd-head');
    const valEl = host.querySelector('.dd-val');
    const rowsEl = host.querySelector('.dd-rows');
    const trav = host.querySelector('.dd-trav');
    const bodyEl = host.querySelector('.dd-body');

    rowsEl.innerHTML = options.map((o, i) => `<button class="dd-row" type="button" role="option" data-v="${String(o.v).replace(/"/g, '&quot;')}" style="transition-delay:${i * 18}ms">${o.label}</button>`).join('');
    const rows = Array.from(rowsEl.children);
    const fullH = () => CLOSED_H + Math.min(rows.length, MAX_ROWS) * ROW_H;

    function setValue(v, fire) {
      state.value = String(v);
      const i = options.findIndex((o) => String(o.v) === state.value);
      valEl.textContent = i >= 0 ? options[i].label : '';
      rows.forEach((r, k) => r.classList.toggle('on', k === i));
      if (i >= 0) placeTrav(i, false);
      if (fire && opts && opts.onPick) opts.onPick(state.value);
    }
    function placeTrav(i, animate) {
      const y = i * ROW_H;
      trav.style.transition = animate ? 'transform 180ms cubic-bezier(.16,1,.3,1)' : 'none';
      trav.style.transform = `translateY(${y}px)`;
      trav.style.opacity = i >= 0 ? '1' : '0';
    }

    /* One ticker. A direction change replaces the animation but never the
       starting point: it starts from the height that is live. */
    function animate(to, dur) {
      const from = state.h;
      if (reduced() || dur <= 0) { state.h = to; host.style.height = to + 'px';
        host.style.transform = state.up ? 'translateY(' + (-(to - CLOSED_H)).toFixed(2) + 'px)' : ''; return; }
      state.anim = { from, to, start: performance.now(), dur };
      if (!state.raf) state.raf = requestAnimationFrame(tick);
    }
    function tick() {
      state.raf = 0;
      const a = state.anim;
      if (!a) return;
      const t = Math.min(1, (performance.now() - a.start) / a.dur);
      /* out .22,.61,.36,1 for opening, in .4,0,1,1 for closing */
      const e = a.to > a.from
        ? 1 - Math.pow(1 - t, 2) * (1 - 0.22 * t)
        : t * t * (3 - 2 * t);
      state.h = a.from + (a.to - a.from) * (t >= 1 ? 1 : e);
      host.style.height = state.h.toFixed(2) + 'px';
      /* no room below: the element grows upward, so its bottom edge stays put */
      host.style.transform = state.up ? 'translateY(' + (-(state.h - CLOSED_H)).toFixed(2) + 'px)' : '';
      if (t < 1) state.raf = requestAnimationFrame(tick);
      else { state.anim = null; state.h = a.to; host.style.height = a.to + 'px';
        host.style.transform = state.up ? 'translateY(' + (-(a.to - CLOSED_H)).toFixed(2) + 'px)' : ''; }
    }

    function open() {
      if (state.open) return;
      state.open = true;
      /* no room below: grow upward from the header */
      const r = host.getBoundingClientRect();
      /* only a control that is actually on screen flips: one below the fold is
         reached by scrolling, and growing downward there is correct */
      const inView = r.bottom <= window.innerHeight + 1 && r.top >= 0;
      /* A container anchored to the bottom of the window already grows upward
         as the element gets taller, so shifting it as well would move it twice.
         Only a control in normal flow needs the shift. */
      const par = host.offsetParent ? getComputedStyle(host.offsetParent) : null;
      const bottomAnchored = !!(par && par.position === 'fixed' && par.bottom !== 'auto');
      state.up = !bottomAnchored && inView && (window.innerHeight - r.bottom) < (fullH() - CLOSED_H + 12) && r.top > (fullH() - CLOSED_H);
      host.classList.toggle('up', state.up);
      host.classList.add('is-open');
      head.setAttribute('aria-expanded', 'true');
      /* opening while the list is scrolled puts the active row in view before
         the first frame */
      const i = options.findIndex((o) => String(o.v) === state.value);
      if (i >= 0) {
        const rowsBox = bodyEl.getBoundingClientRect().height;
        if (rowsBox > 0 && i * ROW_H > rowsBox - ROW_H) bodyEl.scrollTop = Math.max(0, (i - 2) * ROW_H);
      }
      animate(fullH(), OPEN_MS);
      host.classList.remove('sheen-run');
      /* one sheen on open, never on close and never on hover */
      void host.offsetWidth;
      host.classList.add('sheen-run');
    }
    function close(fire) {
      if (!state.open) return;
      state.open = false;
      if (state.up) { state.up = false; }

      host.classList.remove('is-open');
      head.setAttribute('aria-expanded', 'false');
      animate(CLOSED_H, CLOSE_MS);
      if (fire) { /* nothing else: the value is already committed */ }
    }
    const toggle = () => (state.open ? close() : open());

    head.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    rows.forEach((row, i) => {
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        setValue(row.dataset.v, true);
        close();
      });
      row.addEventListener('mouseenter', () => { if (state.open) placeTrav(i, true); });
    });
    /* a click anywhere else closes, as a menu should */
    document.addEventListener('click', (e) => { if (state.open && !host.contains(e.target)) close(); });
    host.addEventListener('keydown', (e) => {
      const i = options.findIndex((o) => String(o.v) === state.value);
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!state.open) { open(); return; }
        const dir = e.key === 'ArrowUp' ? -1 : 1;
        const next = Math.max(0, Math.min(options.length - 1, i + (e.key === 'ArrowDown' || e.key === 'ArrowUp' ? dir : 0)));
        if (e.key === 'Enter' || e.key === ' ') { setValue(options[i >= 0 ? i : 0].v, true); close(); }
        else { setValue(options[next].v, false); }
      } else if (e.key === 'Escape' && state.open) { e.preventDefault(); close(); }
    });

    host.style.height = CLOSED_H + 'px';
    setValue(state.value != null ? state.value : (options[0] && options[0].v), false);

    const api = { open, close, toggle, setValue: (v) => setValue(v, false), get value() { return state.value; } };
    host.__dd = api;
    return api;
  }

  window.DD = { mount, CLOSED_H, ROW_H };
})();
