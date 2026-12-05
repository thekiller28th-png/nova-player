'use strict';
/* Search runs here, off the main thread. At 58,000 titles the fuzzy pass is
   tens of milliseconds per keystroke if it lands on the UI thread, and that is
   exactly what makes typing feel heavy. The index lives in this worker; the
   main thread only ever receives result ids. */

/* The matcher itself lives in lib/match.js, shared with the Top 10 popularity
   row, so search and the row can never drift on what counts as the same
   title. This worker keeps only the index and the candidate narrowing. */
importScripts('../../lib/match.js');
const { norm, tokens, distance, capFor, rank } = self.Match;
const score = rank;

let entries = [];      /* {k,i,n,t,g} - kind, index in its section, normName, tokens, genre */
let postings = null;   /* token -> array of entry positions */
let sortedToks = null; /* the same tokens in sort order, for prefix lookup */
let buckets = null;    /* first letter -> entry positions, so fuzzy never scans 58k */
let version = '';

function buildMaps() {
  postings = new Map();
  sortedToks = null;
  for (let e = 0; e < entries.length; e++) {
    const t = entries[e].t;
    for (let j = 0; j < t.length; j++) {
      const tok = t[j];
      let arr = postings.get(tok);
      if (!arr) { arr = []; postings.set(tok, arr); }
      arr.push(e);
    }
  }
  sortedToks = Array.from(postings.keys()).sort();
  buckets = new Map();
  for (let e = 0; e < entries.length; e++) {
    const c = entries[e].n.charAt(0);
    let b = buckets.get(c);
    if (!b) { b = []; buckets.set(c, b); }
    b.push(e);
  }
}

function build(data) {
  const t0 = Date.now();
  entries = [];
  const push = (list, kind) => {
    for (let i = 0; i < (list || []).length; i++) {
      const it = list[i];
      if (!it || !it.name) continue;
      const t = tokens(it.name);
      entries.push({ k: kind, i: i, n: t.join(' '), t: t, g: norm(it.genre || '') });
    }
  };
  push(data.vod, 'movie'); push(data.series, 'series'); push(data.live, 'live');
  buildMaps();
  return Date.now() - t0;
}

/* Candidates first: any entry sharing a prefix of a query token, plus genre
   hits. Fuzzy is only run over what is left, which is what keeps a keystroke
   at 58,000 titles cheap. */
function lowerBound(list, w) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < w) lo = mid + 1; else hi = mid; }
  return lo;
}
function candidates(q, qtok) {
  const seen = new Set();
  for (const w of qtok) {
    let i = lowerBound(sortedToks, w);
    while (i < sortedToks.length && sortedToks[i].startsWith(w)) {
      const arr = postings.get(sortedToks[i]);
      for (const e of arr) seen.add(e);
      i++;
    }
  }
  return seen;
}

function run(query, limit) {
  const t0 = Date.now();
  const q = tokens(query).join(' ');
  if (!q) return { results: [], total: 0, ms: 0 };
  const qtok = q.split(' ');
  const out = [];
  const seen = candidates(q, qtok);
  for (const e of seen) {
    const r = score(entries[e], q, qtok);
    if (r) out.push({ e: e, score: r.score, why: r.why });
  }
  if (out.length < 40) {
    /* Sparse: widen to fuzzy, but only over titles starting with a letter the
       query actually starts with. Scanning all 58,000 for every keystroke is
       what made this feel heavy on the UI thread. */
    const letters = new Set(qtok.map((w) => w.charAt(0)));
    for (const c of letters) {
      const b = buckets.get(c) || [];
      for (const e of b) {
        if (seen.has(e)) continue;
        const r = score(entries[e], q, qtok);
        if (r) out.push({ e: e, score: r.score, why: r.why });
      }
    }
  }
  out.sort((a, b) => b.score - a.score || entries[a.e].n.localeCompare(entries[b.e].n));
  const res = out.slice(0, limit).map((r) => ({ k: entries[r.e].k, i: entries[r.e].i, why: r.why, score: r.score }));
  return { results: res, total: out.length, ms: Date.now() - t0 };
}

self.onmessage = (ev) => {
  const m = ev.data || {};
  if (m.type === 'build') {
    version = m.version || '';
    const ms = build(m.data || {});
    self.postMessage({ type: 'built', ms: ms, count: entries.length, version: version, entries: entries });
  } else if (m.type === 'load') {
    version = m.version || '';
    entries = m.entries || [];
    buildMaps();
    self.postMessage({ type: 'loaded', count: entries.length, version: version });
  } else if (m.type === 'query') {
    const r = run(m.q, m.limit || 60);
    self.postMessage({ type: 'results', seq: m.seq, q: m.q, results: r.results, total: r.total, ms: r.ms });
  }
};
