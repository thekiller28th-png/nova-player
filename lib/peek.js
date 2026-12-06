'use strict';
/* The peek: a row that runs to the edge has to show that it runs.

   A shelf row is a single line that scrolls for the rest, and the cut card at
   the right edge is how it says so. That telling is left to arithmetic today,
   and arithmetic lies at some widths: at 1440 the cards happened to end 3px
   short of the row edge, nothing was cut, and four more cards sat off-screen
   with nothing on screen saying so. A row that ends and a row that continues
   looked the same.

   The card width is the only lever that holds at every width, so each row
   solves for it from its own measured width: at least `peek` px of the next
   card shows whenever there is a next card. A row whose cards all fit is left
   exactly as it is, because a row that genuinely ends must not fake a card
   edge.

   fit() is pure and unit tested in test/peek.test.js; the DOM half lives in
   renderer/js/views.js. */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Peek = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MIN_CARD = 96;   /* below this a poster is a stamp, not a poster */
  const DEFAULT_PEEK = 40;

  /* width: the row's own content width. gap: space between cards. base: the
     width the shelf uses when nothing has to be solved (--poster-w, measured).
     count: how many cards the row actually holds.
     Returns { count, card, peek, changed, natural }: the number of cards that
     sit fully inside the row, the width each one gets, the pixels of the next
     card that show, whether the width had to move, and whether the row ends by
     itself. */
  function fit(width, gap, base, peek, count) {
    const w = Number(width) || 0;
    const g = Math.max(1, Number(gap) || 17);
    const b = Math.max(MIN_CARD, Number(base) || 172);
    const p = peek === undefined || peek === null ? DEFAULT_PEEK : Math.max(0, Number(peek) || 0);
    const n = Math.max(0, Math.floor(Number(count) || 0));
    if (!(w > 0) || n < 1) return { count: Math.max(1, n), card: b, peek: 0, changed: false, natural: true };

    /* How many cards fit whole at the shelf's own width, and how much of the
       next one shows there. */
    const nAtBase = Math.max(0, Math.floor((w + g) / (b + g)));
    const peekAtBase = w - nAtBase * (b + g);

    /* Every card fits, or there is no card after them: the row ends here. */
    if (n <= nAtBase) return { count: n, card: b, peek: Math.max(0, peekAtBase), changed: false, natural: true };

    /* The shelf's own width already cuts the next card by enough: nothing to
       solve, and the row keeps the width every other shelf uses. */
    if (peekAtBase >= p) return { count: nAtBase, card: b, peek: peekAtBase, changed: false, natural: false };

    /* There is at least one more card than fits. n cards, their gaps and the
       peek are the row, so the card width is what is left, divided by n. The
       count closest to the shelf's own width wins, which keeps these cards the
       same shelf as every other row instead of a second, smaller one. */
    let best = null;
    for (let k = 1; k <= nAtBase; k++) {
      const card = (w - k * g - p) / k;
      if (!(card >= MIN_CARD)) continue;
      if (!best || Math.abs(card - b) < Math.abs(best.card - b)) best = { count: k, card: card };
    }
    if (!best) {
      const k = Math.max(1, nAtBase);
      const card = Math.max(MIN_CARD, (w - k * g - p) / k);
      best = { count: k, card: card };
    }
    return {
      count: best.count,
      card: best.card,
      peek: Math.max(0, w - best.count * (best.card + g)),
      changed: Math.abs(best.card - b) > 0.01,
      natural: false
    };
  }

  return { fit: fit, MIN_CARD: MIN_CARD, DEFAULT_PEEK: DEFAULT_PEEK };
});
