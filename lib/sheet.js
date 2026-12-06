/* The detail sheet's state: which open owns it, and how it always ends up gone.

   A sheet that will not close is worse than one that never opened: the viewer
   is stuck on it, and the next open paints into a host that was never emptied,
   so the following title shows up with a blank heading. Three rules come out
   of that, and they live here so they can be tested without a DOM:

     - only a film and a series have a sheet; a card that passes anything else
       has nothing for it to show and must not open one
     - a sheet with no name must not be on screen at all
     - a close empties the sheet whether or not the 240ms motion reports back,
       and an older close never empties a newer open

   The durations are his: open 420, close 240. Nothing here invents one. */
(function (root) {
  'use strict';

  function teardown(host) {
    if (!host) return;
    host.classList.add('hidden');
    host.innerHTML = '';
    if (host.style) host.style.transformOrigin = '';
    /* The title a machine reads goes with the content it described. */
    if (host.dataset) delete host.dataset.title;
  }

  /* The sheet belongs to this open from now on: an older close can no longer
     empty it, and a newer close owns what follows. */
  function take(host) {
    if (!host) return 0;
    host._mSeq = (host._mSeq || 0) + 1;
    return host._mSeq;
  }

  /* Which cards have something to open. */
  function openable(kind) { return kind === 'movie' || kind === 'series'; }

  /* Whether a title is worth a sheet: an empty heading is a bug in what the
     card passed, not a screen to show. */
  function named(name) { return !!String(name == null ? '' : name).trim(); }

  /* 240ms of motion, then the sheet is emptied. If the motion never reports
     back the fallback empties it anyway, because a sheet that stays is the one
     that breaks the next open. */
  function close(host, motion, opts) {
    if (!host || host.classList.contains('hidden')) return false;
    const seq = take(host);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (host._mSeq !== seq) return;
      teardown(host);
    };
    if (motion && typeof motion.sheetClose === 'function') {
      let p = null;
      try { p = motion.sheetClose(host); } catch (e) { p = null; }
      if (p && typeof p.then === 'function') p.then(finish, finish); else finish();
      const wait = opts && opts.wait != null ? opts.wait : 600;
      if (wait > 0) setTimeout(finish, wait);
    } else {
      finish();
    }
    return true;
  }

  /* Immediate: for a sheet that must not be on screen at all. */
  function vanish(host) {
    if (!host) return;
    take(host);
    teardown(host);
  }

  root.Sheet = { take: take, close: close, vanish: vanish, teardown: teardown, openable: openable, named: named };
})(typeof window !== 'undefined' ? window : globalThis);
