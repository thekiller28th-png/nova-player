'use strict';
/* Search runs here, off the main thread. At 58,000 titles the fuzzy pass is
   tens of milliseconds per keystroke if it lands on the UI thread, and that is
   exactly what makes typing feel heavy. The index lives in this worker; the
   main thread only ever receives result ids. */

const ARTICLES = new Set(['the', 'a', 'an']);
function norm(s) {
  return String(s || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ')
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

function score(entry, q, qtok) {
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
