'use strict';
/* Nova - search.

   One index, built once when the catalogue loads, then queried per keystroke.
   Normalise, tokenise, match prefixes and substrings, fall back to nearest
   spelling, and rank: exact title, prefix, token match, fuzzy, genre, channel.
   Every hit carries why it matched so a fuzzy result reads as deliberate. */
(function () {
  const ARTICLES = new Set(['the', 'a', 'an']);

  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function tokens(s) {
    const t = norm(s).split(' ').filter(Boolean);
    // leading articles are noise: "the silent coast" === "silent coast"
    while (t.length && ARTICLES.has(t[0])) t.shift();
    return t;
  }

  /* Levenshtein with an early exit once the row exceeds the cap. */
  function distance(a, b, cap) {
    if (a === b) return 0;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > cap) return cap + 1;
    let prev = new Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
      const cur = [i];
      let rowMin = i;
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
  /* A short word must not fuzzy-match everything. */
  function capFor(word) {
    if (word.length <= 3) return 1;
    if (word.length <= 6) return 2;
    return 3;
  }

  const Search = {
    index: null,
    builtFrom: null,
    lastBuildMs: 0,
    lastQueryMs: 0,

    build(data) {
      const t0 = performance.now();
      const items = [];
      const push = (list, kind) => {
        for (const it of list || []) {
          if (!it || !it.name) continue;
          const title = tokens(it.name);
          items.push({
            kind,
            item: it,
            name: it.name,
            normName: title.join(' '),
            tokens: title,
            genre: norm(it.genre || ''),
            id: String(it.id)
          });
        }
      };
      push(data.vod, 'movie');
      push(data.series, 'series');
      push(data.live, 'live');
      this.index = items;
      this.builtFrom = [data.vod.length, data.series.length, data.live.length].join(':');
      this.lastBuildMs = +(performance.now() - t0).toFixed(1);
      return this.index;
    },

    ensure(data) {
      const sig = [data.vod.length, data.series.length, data.live.length].join(':');
      if (!this.index || this.builtFrom !== sig) this.build(data);
      return this.index;
    },

    /* score one entry; null when it does not match at all */
    score(entry, q, qtok) {
      const name = entry.normName;
      if (!name) return null;
      if (name === q) return { score: 1000, why: 'Exact title' };
      if (name.startsWith(q)) return { score: 820, why: 'Starts with' };

      // every query token must be a prefix of some title token
      let allPrefix = true, allSub = true, distTotal = 0, allFuzzy = true;
      for (const w of qtok) {
        if (!entry.tokens.some((t) => t.startsWith(w))) allPrefix = false;
        if (!entry.tokens.some((t) => t.includes(w))) allSub = false;
        const cap = capFor(w);
        let best = cap + 1;
        for (const t of entry.tokens) {
          const d = distance(w, t, cap);
          if (d < best) best = d;
          if (best === 0) break;
        }
        // a misspelled query token can also be a prefix of a longer word
        if (best > cap && entry.tokens.some((t) => t.startsWith(w))) best = 0;
        if (best > cap) allFuzzy = false;
        distTotal += best;
      }
      if (allPrefix) return { score: 640 - Math.min(60, qtok.length * 4), why: 'Title match' };
      if (allSub) return { score: 520, why: 'Title contains' };
      if (allFuzzy) return { score: 300 - Math.min(120, distTotal * 30), why: 'Close spelling' };
      if (entry.genre && entry.genre.includes(q)) return { score: 140, why: 'Genre' };
      return null;
    },

    run(query, opts) {
      const t0 = performance.now();
      const limit = (opts && opts.limit) || 60;
      const q = tokens(query).join(' ');
      if (!q) return { query: String(query || ''), results: [], tookMs: 0 };
      const qtok = q.split(' ');
      const out = [];
      for (const entry of this.index || []) {
        const r = this.score(entry, q, qtok);
        if (r) out.push({ entry, score: r.score, why: r.why });
      }
      out.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
      this.lastQueryMs = +(performance.now() - t0).toFixed(1);
      return { query: q, results: out.slice(0, limit), total: out.length, tookMs: this.lastQueryMs };
    }
  };

  window.Search = Search;
})();
