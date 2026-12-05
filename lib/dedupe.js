'use strict';
/* One identity rule for "the same title".

   A provider lists one film once per category and once per quality, each with
   its own stream id, and the billboard and the Top 10 both have to collapse
   those to one card. Identity is the kind, the normalized title and the year:
   two categories of the same film collapse, a remake (same name, different
   year) does not.

   Repeats across different parts of the page are fine: the billboard may show
   a film that is also in the Top 10. This is only used inside one list. */

(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Dedupe = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const Match = (typeof module === 'object' && module.exports) ? require('./match') : root.Match;

  function kindOf(item) {
    if (!item) return '';
    const k = Match.kindOf(item);
    if (k) return k;
    if (item.series_id != null) return 'series';
    if (item.stream_id != null || item.container_extension != null) return 'movie';
    return '';
  }

  function keyFrom(tokens, year, kind) {
    return (kind || '') + '|' + (tokens || []).join(' ') + '|' + (year || '');
  }

  function keyOf(item) {
    if (!item) return '';
    const name = item.name || item.title || '';
    return keyFrom(Match.tokens(name), Match.yearOf(item), kindOf(item));
  }

  /* Keep the first copy of each title, in order. Rows without a usable name
     are dropped, not merged. */
  function dedupe(list) {
    const seen = new Set();
    const out = [];
    for (const item of list || []) {
      if (!item) continue;
      const k = keyOf(item);
      if (!k || k === '||') continue;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(item);
    }
    return out;
  }

  return { kindOf, keyFrom, keyOf, dedupe };
});
