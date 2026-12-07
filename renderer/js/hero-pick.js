'use strict';
/* Which of his own titles stands on the billboard.

   The chart comes from the main process (lib/charts.js: TMDB's top-rated films
   and series). This file does the other half - it looks each chart title up in
   the catalogue the renderer already holds, and answers with the panel's own
   row so the hero hands the player an object it can open. Nothing here touches
   the network.

   Matching is deliberately fuzzy, because his catalogue spells titles its own
   way and he asked for misspellings not to stop it:
     "Spider Man"     finds  Spider-Man
     "The Hunchback"  finds  The Hunchback of Notre Dame
     "Amber Rom"      finds  Amber Room          (one edit)
   and deliberately strict about what it will not do, because he also said a
   wrong match is worse than no match:
     - a sequel is not its predecessor ("The Godfather" never matches
       "The Godfather Part II", and the reverse is refused too)
     - a remake two years off is refused
     - a title that only shares a word with the chart title is refused
   The normalization is Match's, the app's one notion of two titles agreeing:
   lowercase, accents folded, punctuation dropped, leading article dropped,
   Arabic folded, whitespace collapsed; a trailing year is dropped only when it
   is the row's own year or bracketed, so "Blade Runner 2049" keeps its 2049. */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../lib/match'));
  else root.HeroPick = factory(root.Match);
})(typeof self !== 'undefined' ? self : this, function (Match) {
  if (!Match) throw new Error('HeroPick needs Match');

  /* A candidate below this is not worth scoring: nothing that shares less than
     this much with a chart title has ever been the same film. */
  const FLOOR = 0.72;
  /* A shorter form of a longer official title ("The Hunchback" in "The
     Hunchback of Notre Dame") is a real signal, so it clears a lower bar than a
     straight spelling agreement - but only with the year agreeing. */
  const CONTAIN = 0.78;
  /* A near-exact spelling needs no help from the year. */
  const STRONG = 0.92;
  /* A release year may be two off: providers carry festival years, and a film
     dated 2019 on one side is 2020 on the other. */
  const YEAR_SLACK = 2;
  /* Pass 1 only trusts a chart entry with real votes behind it; the widening
     pass 2 takes the long tail. */
  const VOTE_FLOOR = 300;
  const VOTE_WIDE = 50;
  /* Two candidates this close cannot be told apart by score alone. */
  const TIE = 0.02;

  /* Words that make a longer title a different title, not a longer name for the
     same one. A numeral counts too: "Ocean's 11" is not "Ocean's 13". */
  const SEQUEL = new Set(['part', 'chapter', 'vol', 'volume', 'returns', 'return', 'reloaded', 'rises', 'begins',
    'continues', 'legacy', 'origins', 'again', 'final', 'endgame', 'requel', 'reborn', 'resurrection',
    'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii']);

  function isSequel(tok) {
    if (!tok) return false;
    if (/^\d+$/.test(tok)) return true;
    return SEQUEL.has(tok);
  }

  /* A year inside the name is dropped only when it is the row's own year or
     when it is bracketed: "The Thing (1982)" and "من يصدق 2024" (a 2024 series)
     lose theirs, "Blade Runner 2049" keeps it because the row is 2017. */
  function stripYear(name, year) {
    const s = String(name == null ? '' : name);
    let out = s.replace(/\s*[\(\[]\s*((?:18|19|20)\d{2})\s*[\)\]]\s*$/, ' ').trim();
    const y = Number(year);
    if (y >= 1900 && y <= 2100) {
      const re = new RegExp('(\\s*[-–:]?\\s*)' + y + '\\s*$');
      const next = out.replace(re, ' ').trim();
      if (next) out = next;
    }
    return out || s;
  }

  function tokensOf(name, year) { return Match.tokens(stripYear(name, year)); }

  /* What was done to the name on the way in, so the log can say which
     normalization applied instead of only the score. */
  function applied(raw, year) {
    const s = String(raw == null ? '' : raw);
    const flags = [];
    if (stripYear(s, year) !== s) flags.push('year');
    if (Match.foldArabic(s) !== s) flags.push('arabic');
    const bare = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    if (bare !== s) flags.push('accents');
    if (/[^\p{L}\p{N}\s]/u.test(s)) flags.push('punctuation');
    if (Match.tokens(s).join(' ') !== Match.norm(s).split(' ').filter(Boolean).join(' ')) flags.push('article');
    if (/\s{2,}|^\s|\s$/.test(s)) flags.push('spaces');
    if (/[A-Z]/.test(s)) flags.push('case');
    return flags.length ? flags.join('+') : 'none';
  }

  /* How much of the chart title is present in the catalogue name, discounted by
     how much of the catalogue name is left over. Exact agreement is 1; a longer
     official title that starts with the chart title lands in the low 0.8s. */
  function tokenScore(a, b) {
    if (!a.length || !b.length) return 0;
    if (a.join(' ') === b.join(' ')) return 1;
    const used = new Set();
    let sum = 0;
    for (const w of a) {
      let best = 0, at = -1;
      for (let i = 0; i < b.length; i++) {
        if (used.has(i)) continue;
        const s = Match.tokenSim(w, b[i]);
        if (s > best) { best = s; at = i; }
      }
      if (at >= 0 && best > 0) used.add(at);
      sum += best;
    }
    const cover = sum / a.length;
    const precision = a.length / Math.max(a.length, b.length);
    return cover * (0.8 + 0.2 * precision);
  }

  function judge(chart, cand) {
    const t = tokenScore(chart.toks, cand.toks);
    const dy = (chart.year && cand.year) ? Math.abs(chart.year - cand.year) : null;
    const out = { t: Math.round(t * 1000) / 1000, dy, ok: false, why: '' };
    if (t < FLOOR) { out.why = 'weak'; return out; }
    if (dy !== null && dy > YEAR_SLACK) { out.why = 'year'; return out; }
    if (t >= STRONG) { out.ok = true; return out; }
    /* The shorter-form case. Its extra words have to be part of the same name,
       and the year has to agree within one, or it is a different title. */
    const extra = cand.toks.filter((w) => chart.toks.indexOf(w) === -1);
    if (extra.some(isSequel)) { out.why = 'sequel'; return out; }
    if (dy !== null && dy > 1) { out.why = 'year-near'; return out; }
    if (t >= CONTAIN) { out.ok = true; return out; }
    out.why = 'weak';
    return out;
  }

  /* The catalogue, prepared once per call: the same film appears once per
     quality on a provider, and scoring every row against every chart title is
     the slow way round. Tokens are what scoring needs, and the two indexes let
     a chart title reach the handful of rows that could possibly match it
     instead of scanning 30,000 of them. */
  function buildIndex(list, kind) {
    const rows = [];
    const byToken = new Map();
    const byPrefix = new Map();
    const push = (map, k, id) => {
      if (!k) return;
      const a = map.get(k);
      if (a) a.push(id); else map.set(k, [id]);
    };
    for (const item of (list || [])) {
      if (!item || !item.name) continue;
      const year = Match.yearOf(item) || Number(String(item.released || item.releaseDate || '').slice(0, 4)) || null;
      const toks = tokensOf(item.name, year);
      if (!toks.length) continue;
      const id = rows.length;
      rows.push({ item, toks, year: year >= 1900 && year <= 2100 ? year : null, kind: item.kind || kind });
      for (const t of toks) {
        push(byToken, t, id);
        push(byPrefix, t.slice(0, 4), id);
      }
    }
    return { rows, byToken, byPrefix };
  }

  function candidatesFor(index, chart) {
    const seen = new Set();
    for (const t of chart.toks) {
      const exact = index.byToken.get(t);
      if (exact) for (const id of exact) seen.add(id);
      /* A misspelt token has to reach the row it nearly spells: "hunchbak"
         never matches a whole token, but it shares its first four letters. */
      const near = index.byPrefix.get(t.slice(0, 4));
      if (near) for (const id of near) seen.add(id);
    }
    return [...seen];
  }

  /* Every chart entry, in chart order, against one catalogue. The first entry
     that matches is the answer: a lower-ranked title never displaces a higher
     one that also matched. */
  function search(charts, indexes, minVotes, skip) {
    const entries = (charts && charts.entries) || [];
    for (const chart of entries) {
      if (Number(chart.vote_count) < minVotes) continue;
      if (skip && skip.has(chart.order)) continue;
      const c = { toks: tokensOf(chart.title, chart.year), year: chart.year || null };
      if (!c.toks.length) continue;
      const pool = [];
      for (const idx of indexes) for (const id of candidatesFor(idx, c)) pool.push([idx, id]);
      /* Nothing in the catalogue even shares a word with this chart title. */
      if (!pool.length) { if (skip) skip.set(chart.order, 'unrelated'); continue; }
      const hits = [];
      {
        for (const [idx, id] of pool) {
          const row = idx.rows[id];
          const v = judge(c, row);
          if (v.t < FLOOR) continue;
          if (!v.ok) { if (skip) skip.set(chart.order, v.why); continue; }
          hits.push({ row, t: v.t, dy: v.dy });
        }
      }
      if (!hits.length) continue;
      const slack = (h) => (h.dy === null ? 99 : h.dy);
      hits.sort((x, y) => (y.t - x.t) || (slack(x) - slack(y))
        || ((Number(y.row.item.rating) || 0) - (Number(x.row.item.rating) || 0)));
      const best = hits[0], second = hits[1];
      /* Two rows this close, with the year unable to separate them, are not one
         answer: refuse rather than pick. A year that does separate them has
         already decided it, and the sort has taken that one. */
      if (second && best.t - second.t <= TIE && slack(best) >= slack(second)
        && String(second.row.item.id) !== String(best.row.item.id)) {
        if (skip) skip.set(chart.order, 'tie');
        continue;
      }
      return { chart, row: best.row, score: best.t, dy: best.dy };
    }
    return null;
  }

  /* charts: the answer from lib/charts.js. vod / series: the renderer's own
     catalogue arrays. The answer is either a hit (with the panel's row) or a
     reason, and the reason is what gets logged so the app can say which case
     happened instead of leaving it to be guessed. */
  function choose(charts, vod, series, opts) {
    const o = opts || {};
    const out = { ok: false, source: 'featured', reason: 'no-charts', entries: 0, pass: 0 };
    const entries = (charts && charts.ok && Array.isArray(charts.entries)) ? charts.entries : [];
    out.entries = entries.length;
    if (!entries.length) {
      if (charts && charts.reason) out.reason = charts.reason === 'no-key' ? 'no-key' : 'tmdb-unavailable';
      return out;
    }
    const indexes = [buildIndex(vod, 'movie'), buildIndex(series, 'series')];
    const skip = new Map();
    let hit = search({ entries }, indexes, VOTE_FLOOR, skip);
    if (hit) out.pass = 1;
    /* Widen before giving up: the long tail of the charts, then - only if that
       is empty too - the caller's own fallback stands. */
    if (!hit) { hit = search({ entries }, indexes, VOTE_WIDE, skip); if (hit) out.pass = 2; }
    if (!hit) {
      out.reason = 'no-match';
      out.tried = entries.length;
      const why = {};
      for (const v of skip.values()) why[v] = (why[v] || 0) + 1;
      out.why = why;
      return out;
    }
    const item = hit.row.item;
    return {
      ok: true,
      source: 'chart',
      pass: out.pass,
      item,
      chart: hit.chart,
      score: hit.score,
      yearDelta: hit.dy,
      matched: { title: item.name, year: hit.row.year },
      normalization: { chart: applied(hit.chart.title, hit.chart.year), catalogue: applied(item.name, hit.row.year) },
      entries: entries.length
    };
  }

  /* One line for the app's log, so the gate - and he - can read which path ran
     without inferring it from the picture. */
  function describe(res) {
    if (!res) return 'hero source=featured reason=none';
    if (!res.ok) {
      const why = res.why ? ' why=' + Object.keys(res.why).map((k) => k + ':' + res.why[k]).join(',') : '';
      return 'hero source=featured reason=' + res.reason + ' entries=' + (res.entries || 0) + why;
    }
    const c = res.chart || {};
    const m = res.matched || {};
    return 'hero source=chart pass=' + res.pass
      + ' score=' + res.score + ' yearDelta=' + (res.yearDelta == null ? 'none' : res.yearDelta)
      + ' chart="' + c.title + '" (' + (c.year || '?') + ', ' + c.kind + ' rank ' + c.rank + ', '
      + (c.vote_average || 0) + '/' + (c.vote_count || 0) + ' votes)'
      + ' catalogue="' + m.title + '" (' + (m.year || '?') + ')'
      + ' norm=chart[' + (res.normalization ? res.normalization.chart : '') + '] catalogue['
      + (res.normalization ? res.normalization.catalogue : '') + ']';
  }

  return {
    choose, describe, judge, tokenScore, stripYear, tokensOf, applied, buildIndex,
    FLOOR, CONTAIN, STRONG, YEAR_SLACK, VOTE_FLOOR, VOTE_WIDE, TIE, SEQUEL
  };
});
