'use strict';
/* The one title matcher.

   Search and the Top 10 row both compare a typed or fetched title against the
   catalogue, and they must agree on what "the same title" means: same
   normalization, same token rules, same edit distance. So those live here once
   and both call in. Search runs in a worker and this file is also required by
   the main process, hence the two-line wrapper at the bottom.

   Two scales, on purpose:

   rank()        recall-oriented tiers for search, where a user who typed
                 "avengrs" must still see Avengers. Scores run 0-1000 and the
                 ordering is tuned for a result list.
   similarity()  precision-oriented 0-1 agreement for the popularity row, where
                 a wrong poster in the Top 10 is a visible lie. Same primitives,
                 stricter arithmetic.

   Nothing here touches the network or the filesystem. */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Match = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const ARTICLES = new Set(['the', 'a', 'an']);

  /* Arabic is written with optional marks and with letters people type
     interchangeably. Folding them here means one normalization serves search,
     the popularity row and the dedupe key, so a title written slightly
     differently on two sides still resolves to the same film:
       alef with hamza above/below, alef madda, alef wasla -> bare alef
       alef maqsura and yaa with hamza -> yaa
       taa marbuta -> haa
       waw with hamza -> waw
       Arabic-Indic and Persian digits -> 0-9
       harakat, tanween, shadda, sukun, dagger alef, Quranic marks, tatweel -> gone
     Latin text is untouched by this step. */
  function foldArabic(s) {
    return s
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/[\u0649\u0626]/g, '\u064A')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0629/g, '\u0647')
      .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  }

  function norm(s) {
    /* "Matrix, The" is how catalogues often carry an article. Put it back in
       front before punctuation is stripped, so it matches "The Matrix". */
    const raw = String(s == null ? '' : s).replace(/^\s*(.+?)\s*,\s*(the|a|an)\s*$/i, '$2 $1');
    return foldArabic(raw).toLowerCase().normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\u0600-\u06FF ]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  function tokens(s) {
    const t = norm(s).split(' ').filter(Boolean);
    while (t.length && ARTICLES.has(t[0])) t.shift();
    return t;
  }

  function distance(a, b, cap) {
    if (a === b) return 0;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > cap) return cap + 1;
    let prev = new Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
      const cur = [i]; let rowMin = i;
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > cap) return cap + 1;
      prev = cur;
    }
    return prev[lb];
  }

  function capFor(w) { return w.length <= 3 ? 1 : w.length <= 6 ? 2 : 3; }

  function isNumeric(t) { return /^\d+$/.test(t); }

  /* ---- search: tiers, unchanged since it was tuned for the search list ---- */
  function rank(entry, q, qtok) {
    const name = entry.n;
    if (!name) return null;
    if (name === q) return { score: 1000, why: 'Exact title' };
    if (name.startsWith(q)) return { score: 820, why: 'Starts with' };
    let allPrefix = true, allSub = true, distTotal = 0, allFuzzy = true;
    for (const w of qtok) {
      if (!entry.t.some((t) => t.startsWith(w))) allPrefix = false;
      if (!entry.t.some((t) => t.includes(w))) allSub = false;
      const cap = capFor(w);
      let best = cap + 1;
      for (const t of entry.t) { const d = distance(w, t, cap); if (d < best) best = d; if (best === 0) break; }
      if (best > cap && entry.t.some((t) => t.startsWith(w))) best = 0;
      if (best > cap) allFuzzy = false;
      distTotal += best;
    }
    if (allPrefix) return { score: 640 - Math.min(60, qtok.length * 4), why: 'Title match' };
    if (allSub) return { score: 520, why: 'Title contains' };
    if (allFuzzy) return { score: 300 - Math.min(120, distTotal * 30), why: 'Close spelling' };
    if (entry.g && entry.g.includes(q)) return { score: 140, why: 'Genre' };
    return null;
  }

  /* ---- popularity: 0-1 agreement between two titles ---- */
  function tokenSim(a, b) {
    if (a === b) return 1;
    const cap = capFor(a);
    const d = distance(a, b, cap);
    if (d > cap) return 0;
    return 1 - d / Math.max(a.length, b.length);
  }

  function similarityTokens(ta, tb) {
    if (!ta.length || !tb.length) return 0;
    const x = ta.join(' '), y = tb.join(' ');
    if (x === y) return 1;
    if (ta.length === tb.length && ta.slice().sort().join(' ') === tb.slice().sort().join(' ')) return 0.96;
    /* A number in a title is discriminative: "Film 00001" is not "Film 00002",
       "Ocean's 11" is not "Ocean's 13". Same token, different number, no match. */
    const na = ta.filter(isNumeric), nb = tb.filter(isNumeric);
    if (na.length && nb.length && na.join(',') !== nb.join(',')) return 0;
    const short = ta.length <= tb.length ? ta : tb;
    const long = ta.length <= tb.length ? tb : ta;
    const used = new Set();
    let sum = 0;
    for (const w of short) {
      let best = 0, bi = -1;
      for (let i = 0; i < long.length; i++) {
        if (used.has(i)) continue;
        const s = tokenSim(w, long[i]);
        if (s > best) { best = s; bi = i; }
      }
      if (bi >= 0 && best > 0) used.add(bi);
      sum += best;
    }
    /* Divide by the longer list, so words the other side does not have cost:
       "Dune" against "Dune Part Two" is a third of a match, not a match. */
    return sum / long.length;
  }

  function similarity(a, b) { return similarityTokens(tokens(a), tokens(b)); }

  /* ---- shared field readers ---- */
  function yearOf(obj) {
    if (!obj) return null;
    const direct = Number(obj.year);
    if (direct >= 1900 && direct <= 2100) return direct;
    const raw = obj.released || obj.releaseDate || obj.release_date || obj.first_air_date || '';
    const y = Number(String(raw).slice(0, 4));
    return y >= 1900 && y <= 2100 ? y : null;
  }

  function kindOf(obj) {
    const k = String((obj && (obj.kind || obj.type)) || '').toLowerCase();
    if (k === 'series' || k === 'tv' || k === 'show') return 'series';
    if (k === 'movie' || k === 'vod' || k === 'film') return 'movie';
    return '';
  }

  /* The one notion of "close enough" in the app. The Top 10 row measured it
     against the mock catalogue (clean matches 0.93-1.00, near misses 0.33 and
     below, so the floor sits in the empty band between them) and every other
     place that has to decide whether two titles are the same title uses these
     rather than a number of its own. TIE is the margin under which the score
     alone cannot separate two candidates. */
  const FLOOR = 0.8;
  const TIE = 0.06;

  return { ARTICLES, norm, foldArabic, tokens, distance, capFor, rank, similarity, similarityTokens, tokenSim, isNumeric, yearOf, kindOf, FLOOR, TIE };
});
