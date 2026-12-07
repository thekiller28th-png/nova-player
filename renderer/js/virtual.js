'use strict';
/* Nova - windowed rendering for long lists.

   A 32,000-film grid cannot hold 32,000 cards: the nodes alone cost more than
   the whole frame budget. The grid keeps a spacer at the full height of the
   list and renders only the rows inside the viewport plus two rows either
   side.

   Rows are absolutely positioned by index and kept in a small pool, so a scroll
   that moves by less than a row removes one row and adds one row instead of
   rebuilding the window, and scrolling back over ground already covered
   re-attaches the same elements - same images, no second decode. */
(function () {
  const Img = window.UI.Img;

  function grid(host, items, opts) {
    const o = opts || {};
    /* `|| default` turned an explicit 0 into the default, so the Live TV list
       asked for gapY 0 and got 22: its rows were laid out on an 80px pitch
       while each row was 58 tall, which is why the channel list looked sparse
       with a 22px empty band between every row. A nullish check keeps a
       deliberate zero. */
    const gapX = o.gapX == null ? 16 : o.gapX;
    const gapY = o.gapY == null ? 22 : o.gapY;
    const minW = o.minW == null ? 150 : o.minW;
    const ratio = o.ratio == null ? 1.5 : o.ratio;   // 2:3 poster
    const capH = o.capH == null ? 46 : o.capH;       // caption under a poster
    const fixedH = o.fixedH || 0;                    // channel cards: known height
    const card = o.card;
    const POOL = 90;                                 // rows kept for scroll-back

    const view = host.closest('.view') || document.documentElement;
    host.innerHTML = '<div class="vgrid"></div>';
    const wrap = host.firstElementChild;

    let cols = 1, cardW = minW, rowH = fixedH ? fixedH + gapY : 0, rows = 0;
    let lastW = -1;              // host width the current column count was measured at
    let firstRow = -1, lastRow = -1, raf = 0;
    const live = new Map();      // row index -> element currently in the DOM
    const pool = new Map();      // row index -> element detached, kept warm
    const poolOrder = [];
    const htmlCache = new Map(); // card index -> markup, so a rebuild is a copy
    let paintMs = 0, paintCount = 0;

    function measure() {
      const W = host.clientWidth || 1200;
      cols = Math.max(1, Math.floor((W + gapX) / (minW + gapX)));
      cardW = Math.floor((W - gapX * (cols - 1)) / cols);
      if (!fixedH) rowH = Math.round(cardW * ratio) + capH + gapY;
      rows = Math.ceil(items.length / cols);
      wrap.style.height = (rows * rowH) + 'px';
    }

    function buildRow(r) {
      let el = pool.get(r);
      if (el) { pool.delete(r); const i = poolOrder.indexOf(r); if (i >= 0) poolOrder.splice(i, 1); return el; }
      el = document.createElement('div');
      el.className = 'vrow';
      el.style.height = (rowH - gapY) + 'px';
      el.style.top = '0';
      el.style.transform = 'translate3d(0,' + (r * rowH) + 'px,0)';
      el.style.gap = gapX + 'px';
      let html = '';
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (i >= items.length) break;
        let inner = htmlCache.get(i);
        if (inner === undefined) {
          inner = card(items[i], i);
          if (htmlCache.size < 1200) htmlCache.set(i, inner);
        }
        html += '<div class="vcell" style="width:' + cardW + 'px">' + inner + '</div>';
      }
      el.innerHTML = html;
      return el;
    }

    function recycle(el, r) {
      if (pool.size >= POOL) {
        const old = poolOrder.shift();
        if (old != null) { const e = pool.get(old); if (e) Img.release(e); pool.delete(old); }
      }
      pool.set(r, el);
      poolOrder.push(r);
    }

    function paint() {
      raf = 0;
      if (!rows) return;
      const t0 = performance.now();
      const top = (view.scrollTop || 0) - (host.offsetTop || 0);
      const h = view.clientHeight || window.innerHeight || 800;
      const start = Math.max(0, Math.floor(top / rowH) - 2);
      const end = Math.min(rows, Math.ceil((top + h) / rowH) + 2);
      if (start === firstRow && end === lastRow) return;

      for (const [r, el] of [...live]) {
        if (r < start || r >= end) { live.delete(r); if (el.parentNode) el.parentNode.removeChild(el); recycle(el, r); }
      }
      let added = null;
      const frag = document.createDocumentFragment();
      for (let r = start; r < end; r++) {
        if (live.has(r)) continue;
        const el = buildRow(r);
        frag.appendChild(el);
        live.set(r, el);
        added = added || [];
        added.push(el);
      }
      if (added) wrap.appendChild(frag);
      firstRow = start; lastRow = end;
      if (added) for (const el of added) Img.scan(el);
      if (o.afterPaint) o.afterPaint(wrap);
      paintMs = performance.now() - t0; paintCount++;
    }

    function schedule() { if (!raf) raf = requestAnimationFrame(paint); }

    function relayout() {
      const before = cols;
      measure();
      lastW = host.clientWidth;
      /* A new column count changes how many cells a row holds, and a row's cells
         are written once when it is built. So when the count moves, the built
         rows are dropped and rebuilt at the new count; a height-only change just
         repositions them. Without this a grid grown from a small window keeps
         the small window's columns and leaves the rest of the line empty. */
      if (cols !== before) {
        for (const [, el] of live) { Img.release(el); el.remove(); }
        for (const [, el] of pool) { Img.release(el); el.remove(); }
        live.clear(); pool.clear();
        firstRow = lastRow = -1;
        paint();
        return;
      }
      for (const [r, el] of live) { el.style.height = (rowH - gapY) + 'px'; el.style.transform = 'translate3d(0,' + (r * rowH) + 'px,0)'; }
      for (const [r, el] of pool) { el.style.height = (rowH - gapY) + 'px'; el.style.transform = 'translate3d(0,' + (r * rowH) + 'px,0)'; }
      firstRow = lastRow = -1;
      paint();
    }

    measure();
    lastW = host.clientWidth;
    paint();

    view.addEventListener('scroll', schedule, { passive: true });
    let rt = 0;
    const onResize = () => { clearTimeout(rt); rt = setTimeout(relayout, 120); };
    window.addEventListener('resize', onResize);

    /* A grid built while its view is still hidden measures 0 and falls back to
       1200, which draws too few columns and leaves the row short. A window
       resize fixes it, but nothing resizes when a view is simply shown. So the
       host's own width is watched: the first time it has real width, and every
       time that width changes, the rows are rebuilt at the right count. */
    let ro = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => {
        const wNow = host.clientWidth;
        if (!wNow || wNow === lastW) return;
        lastW = wNow;
        clearTimeout(rt); rt = setTimeout(relayout, 60);
      });
      ro.observe(host);
    }

    return {
      refresh: relayout,
      shown() { return live.size * cols; },
      nodes() { return live.size; },
      stats() { return { paintMs: +paintMs.toFixed(2), paintCount, rows: live.size, pooled: pool.size, cached: htmlCache.size }; },
      destroy() {
        view.removeEventListener('scroll', schedule);
        window.removeEventListener('resize', onResize);
        if (ro) ro.disconnect();
        for (const [, el] of live) Img.release(el);
        live.clear(); pool.clear();
      }
    };
  }

  window.Virtual = { grid };
})();
