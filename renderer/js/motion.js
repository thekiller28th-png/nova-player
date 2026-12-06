/* Motion — the approved pass. Curves and durations are his; nothing here invents
   one. Web Animations API only, no library. Every animation is keyed per element
   so a second call cancels the first instead of racing it, which is what keeps
   interrupted transitions from stranding an element. */
(() => {
  const C = { out: [.22,.61,.36,1], inout: [.4,0,.2,1], spring: [.16,1,.3,1], in: [.4,0,1,1], mom: [.12,.9,.2,1] };
  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const D = (ms) => reduced() ? 0 : ms;
  const live = new WeakMap();

  function anim(el, key, frames, opts) {
    if (!el || !el.animate || !el.isConnected) return null;
    let m = live.get(el); if (!m) { m = new Map(); live.set(el, m); }
    const prev = m.get(key);
    if (prev) { try { prev.cancel(); } catch (e) {} }
    const o = Object.assign({ fill: 'both' }, opts);
    o.id = 'm-' + key;
    o.duration = D(opts.duration || 0);
    o.easing = 'cubic-bezier(' + (opts.ease || C.out).join(',') + ')';
    const a = el.animate(frames, o);
    m.set(key, a);
    const done = () => { if (m.get(key) === a) { m.delete(key); try { a.cancel(); } catch (e) {} } };
    a.finished.then(done).catch(() => {});
    return a;
  }
  const set = (el, key, frames, opts) => anim(el, key, frames, opts);

  /* ---------- 01 first paint: copy and still 260ms out from 100ms,
     poster cards 260ms out, 45ms apart, from 200ms ---------- */
  function firstPaint(scope) {
    if (!scope || scope.dataset.painted) return;
    scope.dataset.painted = '1';
    const up = [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }];
    const copy = scope.querySelector('.hero-body'), art = scope.querySelector('.hero-art');
    if (copy) set(copy, 'first', up, { duration: 260, delay: D(100) });
    if (art) set(art, 'first', [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: D(100) });
    const posters = [...scope.querySelectorAll('.row .poster')].slice(0, 40);
    posters.forEach((p, i) => set(p, 'first', [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }],
      { duration: 260, delay: D(200 + i * 45) }));
  }

  /* ---------- 02 hero crossfade: image 700ms inout, copy leaves 180ms in at
     +180ms, content swaps at +380ms, copy returns 380ms out ---------- */
  function heroSwap(hero, apply) {
    if (!hero || typeof apply !== 'function') { if (apply) apply(); return; }
    const art = hero.querySelector('.hero-art'), body = hero.querySelector('.hero-body');
    if (reduced()) { apply(); return; }
    if (art) set(art, 'swap', [{ opacity: 0 }, { opacity: 1 }], { duration: 700, ease: C.inout });
    if (body) set(body, 'swap', [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(6px)' }],
      { duration: 180, delay: 180, ease: C.in });
    setTimeout(() => {
      apply();
      if (body && body.isConnected) set(body, 'swap', [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
        { duration: 380, ease: C.out });
    }, 380);
  }

  /* ---------- 04 detail sheet: open 420ms spring from the poster's centre,
     close 240ms in ---------- */
  function sheetOpen(host, origin) {
    if (!host) return;
    const r = host.getBoundingClientRect();
    const ox = origin ? (origin.left + origin.width / 2 - r.left) : r.width / 2;
    const oy = origin ? (origin.top + origin.height / 2 - r.top) : r.height / 2;
    host.style.transformOrigin = Math.round(ox) + 'px ' + Math.round(oy) + 'px';
    set(host, 'sheet', [{ opacity: 0, transform: 'scale(.18)' }, { opacity: 1, transform: 'none' }],
      { duration: 420, ease: C.spring });
  }
  function sheetClose(host) {
    if (!host) return Promise.resolve();
    const a = set(host, 'sheet', [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.18)' }],
      { duration: 240, ease: C.in });
    return a ? a.finished.catch(() => {}) : Promise.resolve();
  }

  /* ---------- 05 shelf: 700ms spring one card, held 900ms momentum ---------- */
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = (t) => ((ax * t + bx) * t + cx) * t;
    const sy = (t) => ((ay * t + by) * t + cy) * t;
    return (x) => {
      if (x <= 0) return 0; if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 6; i++) {
        const d = sx(t) - x;
        if (Math.abs(d) < 1e-5) break;
        const dx = (3 * ax * t + 2 * bx) * t + cx;
        if (Math.abs(dx) < 1e-6) break;
        t -= d / dx;
      }
      return sy(Math.max(0, Math.min(1, t)));
    };
  }
  const glides = new WeakMap();
  function glide(row, target, held) {
    if (!row) return;
    const token = (glides.get(row) || 0) + 1; glides.set(row, token);
    const from = row.scrollLeft, dist = target - from;
    if (reduced() || !dist) { row.scrollLeft = target; return; }
    const ease = bezier.apply(null, held ? C.mom : C.spring);
    const dur = held ? 900 : 700, t0 = performance.now();
    const step = (t) => {
      if (glides.get(row) !== token) return;
      const p = Math.min(1, (t - t0) / dur);
      row.scrollLeft = from + dist * ease(p);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- 08 page change: current 200ms in, new 320ms spring + 24px ---------- */
  function pageChange(fromEl, toEl) {
    if (fromEl && fromEl !== toEl) set(fromEl, 'page', [{ opacity: 1 }, { opacity: 0 }], { duration: 200, ease: C.in });
    if (toEl) set(toEl, 'page', [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }],
      { duration: 320, ease: C.spring });
  }

  /* ---------- 06 top bar: the class the CSS animates ---------- */
  function watchBar(container) {
    if (!container || container.dataset.barWatched) return;
    container.dataset.barWatched = '1';
    let queued = false;
    /* scroll does not bubble, so the listener captures it from whichever view
       is scrolling */
    const onScroll = (e) => {
      const y = (e.target && e.target.scrollTop) || 0;
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; document.body.classList.toggle('bar-scrolled', y > 24); });
    };
    container.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.body.classList.remove('bar-scrolled');
  }

  /* ---------- frame rate, measured rather than claimed ---------- */
  function sampleFrames(ms) {
    return new Promise((resolve) => {
      const gaps = []; let last = performance.now(); const t0 = last;
      const tick = (t) => { gaps.push(t - last); last = t; if (t - t0 < ms) requestAnimationFrame(tick); else resolve(gaps); };
      requestAnimationFrame(tick);
    });
  }

  window.Motion = { C, anim: set, firstPaint, heroSwap, sheetOpen, sheetClose, glide, pageChange, watchBar, sampleFrames, reduced };
})();
