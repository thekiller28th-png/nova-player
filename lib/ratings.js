'use strict';
/* IMDb ratings for the Cinema shell.
 *
 * Two paths, because one request per card is not viable:
 *   1. the featured film reads aggregateRating out of the JSON-LD on the IMDb
 *      title page we already render for its trailer, so it costs nothing;
 *   2. shelf cards read IMDb's own bulk datasets, built into one local index
 *      and matched like a search rather than a lookup.
 *
 * The label on screen is always "IMDb". There is no TMDB fallback: below the
 * confidence threshold this returns ok:false and the UI shows nothing.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const https = require('https');

const SOURCE = 'imdb';
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
/* A film catalogue, not a TV guide: series, episodes, games and shorts are out. */
const KEEP_TYPES = new Set(['movie', 'tvMovie', 'video', 'tvSpecial']);
const THRESHOLD = 0.72;      // below this, no rating at all
const MARGIN = 0.06;         // closer than this and the winner is not trusted
const VOTES_DOMINANCE = 0.2; // ...unless the runner-up has under a fifth of its votes

const INDEX_FILE = 'imdb-index.tsv';
const RECORD_FILE = 'imdb-records.tsv';
const META_FILE = 'imdb-index.json';
const BLOCK = 256;           // lines per sparse offset in the key index

/* ---------------- normalisation ---------------- */
const ARTICLES = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'el', 'il', 'lo', 'los', 'las', 'der', 'die', 'das', 'un', 'une', 'unos', 'unas']);
const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12' };
const SUFFIX = [
  /\(\s*\d{4}\s*\)/g, /\b(?:18|19|20)\d{2}\b/g,
  /\b(?:turkish|turkce|türkçe|dublaj|dublajli|dublajlı|altyazili|altyazılı|dubbed|dub|subbed|subtitled|hindi|tamil|telugu|english|french|spanish|german|italian|arabic)\b/g,
  /\b(?:tr|de|fr|es|it|en|us|uk|in|br|mx|ar|eg|sa|ae)\b/g,
  /\[[^\]]*\]/g, /\{[^}]*\}/g
];

function deaccent(s) {
  return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    /* Turkish dotless i and friends survive NFKD; fold them by hand. */
    .replace(/ı/g, 'i').replace(/İ/g, 'i').replace(/ş/g, 's').replace(/Ş/g, 's')
    .replace(/ğ/g, 'g').replace(/Ğ/g, 'g').replace(/ç/g, 'c').replace(/Ç/g, 'c')
    .replace(/ö/g, 'o').replace(/Ö/g, 'o').replace(/ü/g, 'u').replace(/Ü/g, 'u')
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss');
}

function normalizeTitle(s) {
  let t = deaccent(String(s == null ? '' : s)).toLowerCase();
  /* Letters in any script are kept: an Arabic-only catalogue name must key on
     its own Arabic title, not collapse to nothing. */
  t = t.replace(/&/g, ' and ').replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return t.replace(/\s+/g, ' ');
}

function stripSuffixes(t) {
  let out = ' ' + t + ' ';
  for (const re of SUFFIX) out = out.replace(re, ' ');
  return out.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function stripArticle(t) {
  const w = t.split(' ');
  if (w.length > 1 && ARTICLES.has(w[0])) w.shift();
  return w.join(' ');
}

function romansToDigits(t) {
  return t.split(' ').map((w) => (ROMAN[w] ? ROMAN[w] : w)).join(' ');
}

/* Every key a catalogue name could be filed under. */
function titleVariants(name) {
  const base = normalizeTitle(name);
  if (!base) return [];
  const out = new Set([base]);
  const stripped = stripSuffixes(base);
  if (stripped) out.add(stripped);
  for (const v of Array.from(out)) {
    out.add(stripArticle(v));
    out.add(romansToDigits(v));
    out.add(stripArticle(romansToDigits(v)));
  }
  out.delete('');
  return Array.from(out);
}

/* ---------------- similarity ---------------- */
function bigrams(s) {
  const t = s.replace(/ /g, '');
  const out = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  const map = new Map();
  for (const g of A) map.set(g, (map.get(g) || 0) + 1);
  let hit = 0;
  for (const g of B) {
    const n = map.get(g) || 0;
    if (n > 0) { hit++; map.set(g, n - 1); }
  }
  return (2 * hit) / (A.length + B.length);
}

function tokens(s) { return s ? s.split(' ').filter(Boolean) : []; }

/* How close is a catalogue name to one of a title's own names. */
function titleSimilarity(q, candidate) {
  const a = normalizeTitle(q);
  const b = normalizeTitle(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = tokens(a), tb = tokens(b);
  /* The catalogue name is a shorter form of a longer official one: "Dune"
     inside "Dune Part Two" is a real signal, so it scores high but never 1. */
  if (ta.length >= 1 && ta.length <= tb.length && ta.every((w) => tb.indexOf(w) !== -1)) {
    return 0.9 + 0.09 * (ta.length / tb.length);
  }
  return dice(a, b);
}

function yearSimilarity(want, have) {
  if (!Number.isFinite(want) || !Number.isFinite(have)) return 0;
  const d = Math.abs(want - have);
  if (d === 0) return 1;
  if (d === 1) return 0.8;
  if (d === 2) return 0.55;
  if (d === 3) return 0.3;
  return 0;
}

function votesWeight(votes) {
  const v = Number(votes) || 0;
  if (v <= 0) return 0;
  return Math.min(1, Math.log10(1 + v) / 7);
}

/* One number decides. Title carries most of it; the year is a strong signal
   but not a wall, so a catalogue one year out still matches; votes break ties
   between a well-known title and an obscure namesake. */
function scoreCandidate(query, cand) {
  const q = query || {};
  const wantYear = Number(q.year);
  let title = 0;
  let matched = '';
  /* Score against every variant of the catalogue name too, so a name carrying
     "(2010)" or a dub tag is not punished for the noise we just stripped. */
  const qVariants = titleVariants(q.name);
  for (const t of cand.titles || []) {
    for (const qv of qVariants) {
      const s = titleSimilarity(qv, t);
      if (s > title) { title = s; matched = t; }
    }
  }
  const hasYear = Number.isFinite(wantYear) && wantYear > 1870;
  const year = hasYear ? yearSimilarity(wantYear, cand.year) : 0;
  const votes = votesWeight(cand.votes);
  const score = hasYear
    ? 0.60 * title + 0.28 * year + 0.12 * votes
    : 0.72 * title + 0.28 * votes;
  return { score: Math.round(score * 1000) / 1000, title, year, votes, matched };
}

/* ---------------- path 1: the title page we already load ---------------- */
function jsonLdBlocks(html) {
  const out = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) out.push(m[1]);
  return out;
}

function walkRatings(node, hits) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((n) => walkRatings(n, hits)); return; }
  const ar = node.aggregateRating;
  if (ar && typeof ar === 'object') {
    const value = Number(ar.ratingValue);
    if (Number.isFinite(value) && value > 0 && value <= 10) {
      const votes = Number(ar.ratingCount);
      hits.push({
        ok: true,
        rating: Math.round(value * 10) / 10,
        votes: Number.isFinite(votes) ? votes : null,
        best: Number.isFinite(Number(ar.bestRating)) ? Number(ar.bestRating) : 10,
        source: SOURCE
      });
    }
  }
  for (const k of Object.keys(node)) if (k !== 'aggregateRating') walkRatings(node[k], hits);
}

function parseTitlePageRating(html) {
  const hits = [];
  for (const block of jsonLdBlocks(html)) {
    let json = null;
    try { json = JSON.parse(block); } catch (e) { continue; }
    walkRatings(json, hits);
  }
  if (!hits.length) return { ok: false, reason: 'no-rating', source: SOURCE };
  hits.sort((a, b) => (b.votes || 0) - (a.votes || 0));
  return hits[0];
}

/* ---------------- path 2: the local index ---------------- */
class Ratings {
  constructor(opts) {
    const o = opts || {};
    this.dir = o.dir || path.join(process.cwd(), 'data', 'imdb-ratings');
    this.refreshMs = o.refreshMs || REFRESH_MS;
    this.now = o.now || (() => Date.now());
    this.deps = { https: o.https };
    this.log = o.log || (() => {});
    this.meta = null;
    this.keysFd = null;
    this.recsFd = null;
    this.keyOffsets = null;
    this.recOffsets = null;
    this.state = 'cold';
    this.lastError = null;
    this.refreshing = null;
  }

  filePath(n) { return path.join(this.dir, n); }

  status() {
    return {
      state: this.state, source: SOURCE, ready: this.state === 'ready',
      titles: this.meta ? this.meta.titles : 0,
      keys: this.meta ? this.meta.keys : 0,
      builtAt: this.meta && this.meta.builtAt ? this.meta.builtAt : null,
      stale: this.isStale(), error: this.lastError
    };
  }

  isStale() {
    if (!this.meta || !this.meta.builtAt) return true;
    return this.now() - Date.parse(this.meta.builtAt) > this.refreshMs;
  }

  /* Opens the index files and their sparse offset tables. Nothing is read into
     memory beyond one offset array, so a 200 MB index costs a few hundred KB
     of heap and a lookup is a handful of seeks. */
  loadIndex() {
    const metaPath = this.filePath(META_FILE);
    const idx = this.filePath(INDEX_FILE);
    const recs = this.filePath(RECORD_FILE);
    if (!fs.existsSync(metaPath) || !fs.existsSync(idx) || !fs.existsSync(recs)) { this.state = 'cold'; return false; }
    try {
      this.meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      this.keysFd = fs.openSync(idx, 'r');
      this.recsFd = fs.openSync(recs, 'r');
      this.keyOffsets = this.meta.keyOffsets || [];
      this.recOffsets = this.meta.recOffsets || [];
      this.state = 'ready';
      return true;
    } catch (e) {
      this.state = 'cold';
      this.lastError = String((e && e.message) || e);
      return false;
    }
  }

  _readLinesAt(fd, offset, maxLines) {
    const buf = Buffer.allocUnsafe(65536);
    let text = '';
    let pos = offset;
    let n = 0;
    while (n < maxLines) {
      const read = fs.readSync(fd, buf, 0, buf.length, pos);
      if (read <= 0) break;
      const chunk = buf.slice(0, read).toString('utf8');
      const lastNl = chunk.lastIndexOf('\n');
      if (lastNl === -1) { text += chunk; pos += read; continue; }
      text += chunk.slice(0, lastNl + 1);
      pos += lastNl + 1;
      n = text.split('\n').length - 1;
      if (lastNl + 1 < read) break;
    }
    return text.split('\n').filter(Boolean);
  }

  /* Binary search the sparse offsets, then scan one block. */
  _find(fd, offsets, key) {
    if (!offsets.length) return [];
    let lo = 0, hi = offsets.length - 1, best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const lines = this._readLinesAt(fd, offsets[mid], 1);
      const k = lines.length ? lines[0].split('\t')[0] : '';
      if (k <= key) { best = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    const lines = this._readLinesAt(fd, offsets[best], BLOCK * 4);
    return lines.filter((l) => l.split('\t')[0] === key);
  }

  _record(tconst) {
    const lines = this._find(this.recsFd, this.recOffsets, tconst);
    if (!lines.length) return null;
    const f = lines[0].split('\t');
    if (f.length < 6) return null;
    return {
      tconst: f[0], rating: Number(f[1]), votes: Number(f[2]),
      year: Number(f[3]), type: f[4], titles: f[5].split('\u0001').filter(Boolean)
    };
  }

  /* Search-like lookup. Generates candidates from every variant key, scores
     them, and shows a rating only when the best clears the threshold and beats
     the runner-up by the margin. */
  lookup(item) {
    const it = item || {};
    if (this.state !== 'ready') return { ok: false, reason: 'cold', source: SOURCE };

    if (it.tconst) {
      const rec = this._record(String(it.tconst));
      if (!rec) return { ok: false, reason: 'no-match', source: SOURCE };
      if (!Number.isFinite(rec.rating) || rec.rating <= 0) return { ok: false, reason: 'no-rating', source: SOURCE };
      return { ok: true, rating: rec.rating, votes: rec.votes, tconst: rec.tconst, score: 1, source: SOURCE };
    }

    const variants = titleVariants(it.name);
    if (!variants.length) return { ok: false, reason: 'no-key', source: SOURCE };

    const ids = new Set();
    for (const v of variants) {
      for (const line of this._find(this.keysFd, this.keyOffsets, v)) {
        for (const id of line.split('\t')[1].split(',')) if (id) ids.add(id);
        if (ids.size > 120) break;
      }
      if (ids.size > 120) break;
    }
    if (!ids.size) return { ok: false, reason: 'no-match', source: SOURCE };

    const wantYear = Number(it.year);
    const hasYear = Number.isFinite(wantYear) && wantYear > 1870;
    const all = [];
    for (const id of ids) {
      const rec = this._record(id);
      if (!rec || !Number.isFinite(rec.rating) || rec.rating <= 0) continue;
      all.push({ rec, s: scoreCandidate(it, rec) });
    }
    if (!all.length) return { ok: false, reason: 'no-match', source: SOURCE };

    /* Precision gate. Candidate generation is already exact-title only: every
       index key is a normalised title variant, so a candidate exists only
       because the catalogue name equals one of that film's own names. What is
       left to check is the year, exactly, and the tie. */
    const sameYear = hasYear ? all.filter((c) => c.rec.year === wantYear) : all;
    if (!sameYear.length) {
      const near = all.slice().sort((a, b) => Math.abs(a.rec.year - wantYear) - Math.abs(b.rec.year - wantYear))[0];
      return {
        ok: false, reason: 'year-mismatch', score: near.s.score,
        tconst: near.rec.tconst, nearYear: near.rec.year, source: SOURCE
      };
    }
    sameYear.sort((a, b) => b.rec.votes - a.rec.votes || b.s.score - a.s.score);
    const best = sameYear[0];
    const runner = sameYear[1];
    if (runner && runner.rec.tconst !== best.rec.tconst && runner.rec.votes >= VOTES_DOMINANCE * best.rec.votes) {
      return {
        ok: false, reason: 'ambiguous', score: best.s.score, runnerUp: runner.s.score,
        tconst: best.rec.tconst, runnerTconst: runner.rec.tconst,
        votes: best.rec.votes, runnerVotes: runner.rec.votes, source: SOURCE
      };
    }
    if (best.s.score < THRESHOLD) {
      return { ok: false, reason: 'below-threshold', score: best.s.score, tconst: best.rec.tconst, matched: best.s.matched, source: SOURCE };
    }
    return {
      ok: true, rating: best.rec.rating, votes: best.rec.votes, tconst: best.rec.tconst,
      year: best.rec.year, score: best.s.score, matched: best.s.matched, source: SOURCE
    };
  }

  async refresh(opts) {
    const force = !!(opts && opts.force);
    if (this.refreshing) return this.refreshing;
    if (!force && !this.isStale()) return { ok: true, skipped: true };
    this.refreshing = this._build(force).then(
      (r) => { this.refreshing = null; return r; },
      (e) => {
        this.refreshing = null;
        this.lastError = String((e && e.message) || e);
        /* A failed download never removes a working index: the old one stays
           in service and the UI keeps the ratings it already had. */
        this.state = this.keysFd ? 'ready' : 'failed';
        this.log({ scope: 'ratings', event: 'refresh-failed', error: this.lastError });
        return { ok: false, error: this.lastError };
      }
    );
    return this.refreshing;
  }

  async _build() {
    const { buildIndex } = require('./ratings-build.js');
    const r = await buildIndex({ dir: this.dir, log: this.log, now: this.now, download: this.deps.download });
    this.meta = r.meta;
    this.loadIndex();
    return { ok: true, titles: r.meta.titles, keys: r.meta.keys };
  }
}

module.exports = {
  Ratings, parseTitlePageRating, normalizeTitle, titleVariants, titleSimilarity,
  yearSimilarity, scoreCandidate, SOURCE, KEEP_TYPES, REFRESH_MS, THRESHOLD, MARGIN,
  VOTES_DOMINANCE, INDEX_FILE, RECORD_FILE, META_FILE
};
