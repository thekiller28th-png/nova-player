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

const {
  THRESHOLD, MARGIN, VOTES_DOMINANCE, normalizeTitle, titleVariants, titleSimilarity,
  yearSimilarity, scoreCandidate
} = require('./title-match.js');

const SOURCE = 'imdb';
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
/* A film catalogue, not a TV guide: series, episodes, games and shorts are out. */
const KEEP_TYPES = new Set(['movie', 'tvMovie', 'video', 'tvSpecial']);

const INDEX_FILE = 'imdb-index.tsv';
const RECORD_FILE = 'imdb-records.tsv';
const META_FILE = 'imdb-index.json';
const BLOCK = 256;           // lines per sparse offset in the key index

/* ---------------- normalisation ---------------- */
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
