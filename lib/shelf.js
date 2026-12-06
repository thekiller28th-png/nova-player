'use strict';
/* A row that runs to the edge: the sizing and the drag for "More like this".

   The row under a detail sheet used to be a CSS grid with auto-fill columns, so
   twelve cards wrapped into seven and five and left dead space to the right of
   the second line. He read that as a broken grid, and he is right: every other
   row in the app is one line that runs to the edge and scrolls for the rest.

   The card width is not fixed, because a whole number of cards has to land
   exactly on the right edge of the sheet at any window width. The row measures
   itself and solves for the width that makes
   count * card + (count - 1) * gap  equal the row width exactly. The count is
   the one that keeps the cards closest to the width the other shelves use
   (--poster-w), so this row still reads as the same shelf as the rest of the
   app rather than as a second, smaller grid.

   fit() is pure and unit tested in test/shelf.test.js. mount() is the DOM half:
   it sizes the row, adds the hover arrows and makes the row draggable, and it
   only runs in the renderer. */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Shelf = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN_CARD = 96;   /* below this a poster is a stamp, not a poster */
  const MIN_GAP = 4;
  const DRAG_SLOP = 6;   /* a press that moves less than this is a click */

  /* width: the row's own content width. gap: space between cards. base: the
     card width the rest of the app uses. Returns the count that fits flush and
     the card width that fills the row exactly. */
  function fit(width, gap, base) {
    const w = Number(width);
    const g = Math.max(MIN_GAP, Number(gap) || 16);
    const b = Math.max(MIN_CARD, Number(base) || 172);
    if (!(w > 0)) return { count: 1, card: b, total: b, gap: g };
    /* The nearest whole number of base-width cards, so the cards stay close to
       the width every other shelf uses instead of stretching to fill. */
    let count = Math.max(1, Math.round((w + g) / (b + g)));
    let card = (w - (count - 1) * g) / count;
    if (card < MIN_CARD) {
      count = Math.max(1, Math.floor((w + g) / (MIN_CARD + g)));
      card = (w - (count - 1) * g) / count;
    }
    return { count: count, card: card, total: count * card + (count - 1) * g, gap: g };
  }

  /* Where an arrow press lands: a whole number of cards further on, so the row
     always comes to rest on a card boundary with its right edge flush, never
     half way through a card. The last press lands on the end of the row. */
  function arrowTarget(row, dir, card, gap) {
    const step = card + gap;
    const max = Math.max(0, row.scrollWidth - row.clientWidth);
    const per = Math.max(1, Math.floor((row.clientWidth + gap) / step));
    const cur = row.scrollLeft;
    if (dir > 0) {
      if (cur >= max - 1) return max;
      let t = (Math.floor((cur + 0.5) / step) + per) * step;
      if (t > max - step * 0.5) t = max;
      return Math.min(t, max);
    }
    if (cur <= 1) return 0;
    let t = (Math.ceil((cur - 0.5) / step) - per) * step;
    if (t < step * 0.5) t = 0;
    return Math.max(t, 0);
  }

  /* A width change re-fits the cards, so a scroll position that was flush a
     moment ago is now half way through one. Put it back on a boundary, and
     keep a row that was at its end at its end. */
  function snap(row, step, wasEnd) {
    const max = Math.max(0, row.scrollWidth - row.clientWidth);
    if (!(step > 0) || max <= 0) return row.scrollLeft;
    let target;
    if (wasEnd) target = max;
    else if (row.scrollLeft <= 1) target = 0;
    else target = Math.min(max, Math.round(row.scrollLeft / step) * step);
    if (Math.abs(target - row.scrollLeft) > 0.5) {
      const style = row.style || {};
      const keep = style.scrollBehavior;
      style.scrollBehavior = 'auto';
      row.scrollLeft = target;
      style.scrollBehavior = keep;
    }
    return row.scrollLeft;
  }

  /* Live rows, so one resize handler can re-fit every one of them. */
  const live = [];

  function refitAll() {
    for (let i = live.length - 1; i >= 0; i--) {
      const it = live[i];
      if (!it.wrap.isConnected) { live.splice(i, 1); continue; }
      try { it.apply(); } catch (e) {}
    }
  }

  function number(value, fallback) {
    const n = parseFloat(value);
    return isFinite(n) ? n : fallback;
  }

  /* wrap holds the scrolling row plus its two arrows:
       <div class="shelf-wrap"><div class="row shelf-row">…</div></div>
     opts.prev / opts.next are the two arrow glyphs. */
  function mount(wrap, opts) {
    if (!wrap || typeof document === 'undefined') return null;
    const row = wrap.querySelector('.shelf-row');
    if (!row) return null;
    const o = opts || {};
    const cs = getComputedStyle(row);
    const gap = number(cs.columnGap || cs.gap, 16);

    /* --poster-w is the card width every other shelf uses, and in the restyle it
       is a clamp(), so its computed value is a token rather than pixels. Measure
       a throwaway card at that width instead of parsing it. */
    function baseWidth() {
      const probe = document.createElement('div');
      probe.style.cssText = 'width:var(--poster-w);flex:0 0 auto;height:0;padding:0;margin:0;border:0';
      row.appendChild(probe);
      const w = probe.getBoundingClientRect().width;
      probe.remove();
      return w > 0 ? w : 172;
    }

    /* The row is the measurement: its own box, not the wrap's, so any padding
       the restyle adds around it does not shrink the cards. */
    /* The end flag is kept from the last scroll rather than measured here: by
       the time a resize reaches us the browser has already laid the row out at
       the new width, so measuring would compare the old scroll position with
       the new maximum and read a row sitting at its end as one in the middle. */
    let atEnd = false;

    function apply() {
      const f = fit(row.getBoundingClientRect().width, gap, baseWidth());
      row.style.setProperty('--shelf-card', f.card.toFixed(3) + 'px');
      row.dataset.shelfCount = String(f.count);
      snap(row, f.card + gap, atEnd);
      sync();
      return f;
    }

    const prev = arrow('prev', o.prev);
    const next = arrow('next', o.next);
    if (prev) wrap.appendChild(prev);
    if (next) wrap.appendChild(next);

    function arrow(dir, glyph) {
      if (!glyph) return null;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'shelf-arrow shelf-arrow-' + dir;
      b.setAttribute('aria-label', dir === 'prev' ? 'Scroll back' : 'Scroll forward');
      b.innerHTML = glyph;
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const card = number(row.style.getPropertyValue('--shelf-card'), baseWidth());
        const target = arrowTarget(row, dir === 'prev' ? -1 : 1, card, gap);
        /* 700ms spring for one press, 900ms momentum when the arrow is held or
           pressed again while it is still gliding */
        const now = performance.now();
        const held = now - (b._last || 0) < 420 || !!(row._gliding && now - row._gliding < 700);
        b._last = now; row._gliding = now;
        if (window.Motion && Motion.glide) Motion.glide(row, target, held);
        else row.scrollTo({ left: target, behavior: 'smooth' });
      });
      return b;
    }

    function sync() {
      const max = row.scrollWidth - row.clientWidth;
      atEnd = max > 1 && row.scrollLeft >= max - 1;
      wrap.classList.toggle('is-scrollable', max > 1);
      if (prev) prev.classList.toggle('is-off', row.scrollLeft <= 1);
      if (next) next.classList.toggle('is-off', atEnd);
    }

    /* Drag to scroll, the same gesture the shelves are scrolled with on a
       trackpad, for the mouse he actually uses. A press that turns into a drag
       must not also open the title under it. */
    let down = null;
    let moved = false;

    row.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      down = { x: e.clientX, left: row.scrollLeft, id: e.pointerId };
      moved = false;
      row.style.scrollBehavior = 'auto';
    });
    row.addEventListener('pointermove', (e) => {
      if (!down) return;
      const dx = e.clientX - down.x;
      if (!moved && Math.abs(dx) < DRAG_SLOP) return;
      if (!moved) {
        moved = true;
        row.classList.add('is-dragging');
        try { row.setPointerCapture(down.id); } catch (err) {}
      }
      e.preventDefault();
      row.scrollLeft = down.left - dx;
    });
    function release() {
      if (!down) return;
      down = null;
      row.style.scrollBehavior = '';
      row.classList.remove('is-dragging');
      sync();
      setTimeout(() => { moved = false; }, 0);
    }
    row.addEventListener('pointerup', release);
    row.addEventListener('pointercancel', release);
    row.addEventListener('pointerleave', () => { if (!moved) release(); });
    row.addEventListener('dragstart', (e) => e.preventDefault());
    row.addEventListener('click', (e) => {
      if (!moved) return;
      e.stopPropagation();
      e.preventDefault();
    }, true);
    row.addEventListener('scroll', sync, { passive: true });

    const entry = { wrap: wrap, apply: apply };
    live.push(entry);
    apply();
    /* The sheet has just been written into the DOM; one frame later the row has
       its final width even if a font or a scrollbar settled late. */
    if (window.requestAnimationFrame) requestAnimationFrame(apply);
    return { apply: apply, row: row, refit: refitAll };
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('resize', refitAll);
  }

  return { fit: fit, mount: mount, refitAll: refitAll, arrowTarget: arrowTarget, snap: snap, MIN_CARD: MIN_CARD };
});
