'use strict';
/* "More like this": turning candidate titles into the row under a detail sheet.

   The row used to be scored from his own catalogue alone: +3 per genre that
   appeared as a substring of the provider's genre string, +1 for a poster, +1
   for a rating of 7 or more, then the top twelve. Provider film rows carry no
   genre at all, so the first term never fired, and the same highest-rated
   dozen won for every film in the catalogue. That is the row he called "not
   smart, it's always the same set of movies and shows".

   This module owns the answer instead. It takes the candidates TMDB returns
   for the title on screen (recommendations, similar, and the other work of its
   director and lead actor) and resolves them against his catalogue, because a
   title he has no stream for cannot be opened. When TMDB has nothing to say,
   or answers late, the local fallback still varies per title: shared provider
   category, shared genres where the provider sends them, shared words in the
   name, release year, rating, and a per-title deterministic jitter so two
   films sitting in one category do not get the same twelve cards.

   Nothing here touches the network or the DOM, so the ranking is unit tested
   in test/more.test.js and the same file runs in the renderer. */

(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.More = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const Match = (typeof module === 'object' && module.exports) ? require('./match') : root.Match;
  const Dedupe = (typeof module === 'object' && module.exports) ? require('./dedupe') : root.Dedupe;

  const LIMIT = 12;

  /* The same two scales the Top 10 row matches on: a clean name match, or a
     weaker one that only counts when the release year agrees exactly. An
     Arabic catalogue row against an English original title lands in the second
     band, and so does a title typed with a different alef form. */
  const CUTOFF = 0.8;
  const YEAR_CUTOFF = 0.62;
  const YEAR_BONUS = 0.05;
  const KIND_BONUS = 0.02;

  /* Local fallback weights. The jitter is deliberately larger than the rating
     term: two films in the same provider category have to be able to return
     different rows, which is the whole complaint. Category still outranks it,
     so the row stays inside the shelf the provider put the title on. */
  const CATEGORY = 2.2;
  const GENRE = 2.5;
  const SHARED_WORD = 2.2;
  const JITTER = 1.6;

  /* Candidates are looked up through token buckets rather than by scanning the
     whole catalogue per entry. 50 entries against 48,000 titles is 2.4M
     comparisons if you scan; this touches the buckets the entry's own words
     point at and stops after a bounded number of rows. A word carried by more
     than BUCKET_CAP titles is not discriminative, so its bucket is capped. */
  const BUCKET_BUDGET = 1500;
  const BUCKET_CAP = 4000;

  function kindOf(item) {
    return (item && item.kind === 'series') ? 'series' : 'movie';
  }

  function hash(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }

  /* Deterministic per (title, candidate) in 0..1: the same film always shows
     the same row, two films in one category do not. Numeric on both sides
     because this runs once per catalogue row. */
  function mix(a, b) {
    let h = (a ^ 0x9e3779b9) >>> 0;
    h = Math.imul(h ^ b, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  /* ---------------------------------------------------------------- index -- */

  /* The catalogue's shape, cheap enough to compute on every call. A refresh
     that changes the count or the ends of a list rebuilds the index instead of
     serving rows that are no longer there. */
  function catalogueKey(catalogue) {
    const vod = (catalogue && catalogue.vod) || [];
    const series = (catalogue && catalogue.series) || [];
    return [vod.length, series.length,
      (vod[0] && vod[0].id) || '', (vod[vod.length - 1] && vod[vod.length - 1].id) || '',
      (series[0] && series[0].id) || '', (series[series.length - 1] && series[series.length - 1].id) || ''].join(':');
  }

  /* Tokenising and bucketing 48,000 titles is about 400ms, which is too long
     to spend while a sheet is opening. So the build is a stepper: the renderer
     feeds it a slice per idle moment before the first sheet needs it, and
     buildIndex() runs it in one go for tests and for the small case. */
  function createBuilder(catalogue) {
    const lists = [(catalogue && catalogue.vod) || [], (catalogue && catalogue.series) || []];
    const rows = [];
    const byKey = new Map();
    const byTok = new Map();
    let li = 0, ri = 0;

    function addRow(row) {
      if (!row || !row.name) return;
      const tk = Match.tokens(row.name);
      if (!tk.length) return;
      const y = Match.yearOf(row);
      const kind = kindOf(row);
      const key = Dedupe.keyFrom(tk, y, kind);
      /* Everything the ranking reads is read once, here: at 48,000 titles a
         String() or a Number() inside the scoring loop is the difference
         between a row that paints with the sheet and one that stalls it. */
      const rec = {
        row, tk, y, kind, key,
        g: String(row.genre || '').toLowerCase(),
        cat: String(row.catId || ''),
        id: String(row.id),
        rt: Number(row.rating) || 0,
        h: hash(String(row.id))
      };
      rows.push(rec);
      if (!byKey.has(key)) byKey.set(key, rec);
      for (let i = 0; i < tk.length; i++) {
        const t = tk[i];
        let arr = byTok.get(t);
        if (!arr) { arr = []; byTok.set(t, arr); }
        if (arr.length < BUCKET_CAP) arr.push(rec);
      }
    }

    function step(n) {
      let budget = n == null ? Infinity : n;
      while (li < lists.length && budget > 0) {
        const list = lists[li];
        while (ri < list.length && budget > 0) { addRow(list[ri]); ri++; budget--; }
        if (ri >= list.length) { li++; ri = 0; }
      }
      return { done: li >= lists.length, rows: rows.length, total: lists[0].length + lists[1].length };
    }

    function index() {
      return { key: catalogueKey(catalogue), rows, byKey, byTok };
    }

    return { step, index, done: () => li >= lists.length };
  }

  function buildIndex(catalogue, previous) {
    const key = catalogueKey(catalogue);
    if (previous && previous.key === key) return previous;
    const b = createBuilder(catalogue);
    b.step();
    return b.index();
  }

  /* -------------------------------------------------------------- matching -- */

  /* One TMDB candidate against the catalogue. Every name the candidate carries
     is tried, because an Arabic catalogue matches TMDB's original_title far
     more often than its English title. Returns the best row above the gate. */
  function bestRow(names, year, index, kindWant) {
    let best = null;
    for (const name of names) {
      if (!name) continue;
      const tk = Match.tokens(name);
      if (!tk.length) continue;

      /* Exact token key first: a whole-catalogue hash lookup that answers the
         common case without touching a bucket. */
      if (year) {
        const exact = index.byKey.get(Dedupe.keyFrom(tk, year, kindWant)) ||
          index.byKey.get(Dedupe.keyFrom(tk, year, kindWant === 'series' ? 'movie' : 'series'));
        if (exact) consider(exact, 1);
      }
      const exactAny = index.byKey.get(Dedupe.keyFrom(tk, null, kindWant));
      if (exactAny) consider(exactAny, 1);

      /* Then the buckets: rows that share a word with the candidate, smallest
         bucket first so a common word cannot eat the whole budget. */
      const buckets = [];
      for (const t of tk) {
        const arr = index.byTok.get(t);
        if (arr && arr.length) buckets.push(arr);
      }
      buckets.sort((a, b) => a.length - b.length);
      const seen = new Set();
      let budget = BUCKET_BUDGET;
      for (const arr of buckets) {
        for (const rec of arr) {
          if (seen.has(rec)) continue;
          seen.add(rec);
          consider(rec, Match.similarityTokens(tk, rec.tk));
          if (--budget <= 0) break;
        }
        if (budget <= 0) break;
      }
    }

    function consider(rec, sim) {
      if (!rec || sim <= 0) return;
      /* A remake is the same name and a different year: the year buys the
         lower gate, and only when it agrees exactly. */
      const sameYear = !!(year && rec.y && rec.y === year);
      if (sim < CUTOFF && !(sameYear && sim >= YEAR_CUTOFF)) return;
      const score = sim + (sameYear ? YEAR_BONUS : 0) + (rec.kind === kindWant ? KIND_BONUS : 0);
      if (!best || score > best.score) best = { rec, score };
    }

    return best ? best.rec : null;
  }

  /* Candidates in the order TMDB ranked them. One catalogue row is claimed
     once; the title on screen and anything already taken is skipped. */
  function matchEntries(entries, index, opts) {
    const o = opts || {};
    const limit = o.limit || LIMIT;
    const avoid = o.avoid || new Set();
    const own = o.own || null;
    const out = [];
    for (const entry of entries || []) {
      if (!entry) continue;
      const year = Number(entry.year) || null;
      const hit = bestRow(entry.names || [entry.title, entry.original], year, index, entry.kind || o.kind);
      if (!hit) continue;
      if (avoid.has(hit.key)) continue;
      avoid.add(hit.key);
      /* The sheet's own title is never "like itself", and the year is not
         always known on the catalogue side, so this compares the name. */
      if (own && hit.kind === own.kind && hit.tk.join(' ') === own.tokens) continue;
      out.push(hit.row);
      if (out.length >= limit) break;
    }
    return out;
  }

  /* ------------------------------------------------------------- fallback -- */

  function genreWords(v) {
    return String(v || '').toLowerCase().split(/[,/|]/).map((g) => g.trim()).filter((g) => g.length > 1);
  }

  /* His own catalogue, when TMDB has nothing or has not answered yet. Every
     signal here is one the provider actually sends: category id, genre on
     series, the name, the release year, the rating. Films carry no genre, which
     is exactly why the old row collapsed onto rating. */
  function localRank(item, info, index, opts) {
    const o = opts || {};
    const kind = o.kind || kindOf(item);
    const avoid = o.avoid || new Set();
    const limit = o.limit || LIMIT;
    const it = info || {};
    const genres = genreWords(it.genre).concat(o.genres || []);
    const titleTok = Match.tokens(it.name || (item && item.name));
    const catId = String(o.catId || (item && item.catId) || '');
    const year = Match.yearOf(it) || Match.yearOf(item);
    const seed = hash(String(kind) + ':' + ((item && item.id) || '') + ':' + (it.name || (item && item.name) || ''));
    const ownId = String((item && item.id) || '');
    const rows = index.rows;

    /* A bounded top list, not a 48,000-entry array to sort afterwards: only a
       candidate that beats the current worst allocates anything. */
    const K = limit + 8;
    const top = [];
    const other = [];
    function offer(arr, rec, n) {
      const last = arr.length >= K ? arr[arr.length - 1].n : -Infinity;
      if (n <= last) return;
      let i = arr.length - 1;
      while (i >= 0 && arr[i].n < n) i--;
      arr.splice(i + 1, 0, { rec, n });
      if (arr.length > K) arr.pop();
    }

    for (let i = 0; i < rows.length; i++) {
      const rec = rows[i];
      if (avoid.has(rec.key)) continue;
      if (rec.kind === kind && ownId && rec.id === ownId) continue;

      let n = 0;
      if (catId && rec.cat === catId) n += CATEGORY;
      if (genres.length && rec.g) {
        for (let g = 0; g < genres.length; g++) if (rec.g.indexOf(genres[g]) >= 0) n += GENRE;
      }
      if (titleTok.length) {
        let shared = 0;
        for (let t = 0; t < titleTok.length; t++) {
          const w = titleTok[t];
          if (w.length > 2 && rec.tk.indexOf(w) >= 0) shared++;
        }
        n += shared * SHARED_WORD;
      }
      if (year && rec.y) {
        const d = year > rec.y ? year - rec.y : rec.y - year;
        if (d === 0) n += 1.2; else if (d === 1) n += 0.6; else if (d <= 3) n += 0.2;
      }
      if (rec.rt) n += Math.max(-0.4, Math.min(1.2, (rec.rt - 5) * 0.25));
      n += mix(seed, rec.h) * JITTER;

      if (rec.kind === kind) offer(top, rec, n);
      else offer(other, rec, n);
    }

    /* A catalogue thin enough to run out inside one kind widens to the other
       kind rather than showing a short row. A film under a series is a better
       answer than an empty shelf. */
    if (top.length < 4) for (const c of other) { top.push(c); if (top.length >= K) break; }

    const out = [];
    for (let i = 0; i < top.length && out.length < limit; i++) out.push(top[i].rec.row);
    return out;
  }

  /* ------------------------------------------------------------- top 10 -- */

  /* A Top 10 row is ten cards whenever the catalogue has ten of that kind.
     Whatever TMDB matched decides the order; his own catalogue fills the rest,
     best rated first and newest of those first. A provider's series names will
     not match TMDB's, and a one-card row is worse than the row he complained
     about. */
  function fillRow(primary, pool, limit) {
    const n = limit || 10;
    const out = [];
    const seen = new Set();
    const keys = new Set();
    function take(row) {
      if (!row) return;
      const id = String(row.kind || '') + ':' + String(row.id);
      if (seen.has(id)) return;
      const k = Dedupe.keyOf(row);
      if (k && keys.has(k)) return;
      seen.add(id);
      if (k) keys.add(k);
      out.push(row);
    }
    for (const row of primary || []) { if (out.length >= n) break; take(row); }
    if (out.length < n) {
      const rest = (pool || []).slice().sort((a, b) =>
        (Number(b.rating) || 0) - (Number(a.rating) || 0) ||
        (Number(b.added) || 0) - (Number(a.added) || 0));
      for (const row of rest) { if (out.length >= n) break; take(row); }
    }
    return out;
  }

  /* --------------------------------------------------------------- compose -- */

  /* TMDB's answer first, in its own order, then his catalogue fills the rest of
     the row. Only a catalogue with fewer titles than the row ends up short. */
  function compose(opts) {
    const o = opts || {};
    const index = o.index;
    const item = o.item || {};
    const info = o.info || {};
    const limit = o.limit || LIMIT;
    const kind = o.kind || kindOf(item);
    const avoid = new Set(o.avoid || []);
    const ownKey = Dedupe.keyOf(item);
    if (ownKey) avoid.add(ownKey);
    const own = { kind, tokens: Match.tokens(item.name || info.name).join(' ') };

    const matched = o.entries && o.entries.length
      ? matchEntries(o.entries, index, { kind, avoid, limit, own })
      : [];
    const room = limit - matched.length;
    const local = room > 0
      ? localRank(item, info, index, { kind, avoid, limit: room, catId: o.catId, genres: o.genres })
      : [];
    return matched.concat(local);
  }

  return {
    LIMIT, CUTOFF, YEAR_CUTOFF, JITTER, CATEGORY, GENRE, SHARED_WORD, BUCKET_CAP,
    catalogueKey, createBuilder, buildIndex, bestRow, matchEntries, localRank, compose, fillRow, mix, genreWords
  };
});
