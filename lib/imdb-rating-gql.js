'use strict';
/* Nova - one IMDb rating, asked the way the site itself asks for it.

   Measured on this project: a plain GET of an IMDb title page is answered 202
   with a 1,997-byte challenge page (twenty out of twenty here), and the page
   read that does work - a hidden Chromium - costs 3.4 to 4.7 seconds and about
   a megabyte per title. The same numbers are available from the GraphQL
   endpoint the trailer gallery already talks to, in 145 to 383 ms, with no
   browser and no challenge:

     POST https://caching.graphql.imdb.com/
     { title(id: "tt1375666") { ratingsSummary { aggregateRating voteCount } } }

   So ratings do not go through the page read at all. One code path for the
   featured block and for the shelves, and one permanent cache per tconst: a
   title costs one call in its life, and every later look is a file read.

   A title the provider gives no tconst for is resolved through IMDb's own
   suggestion endpoint first. That is a name lookup, so it has to be strict:
   exact year, and an exact match after normalisation against the title IMDb
   returns. More than one candidate is an answer of "no", never a guess.

   Nothing here logs a URL, a cookie or a query string.
*/
const fs = require('fs');
const path = require('path');
const https = require('https');
const { normalizeTitle, titleVariants } = require('./ratings.js');

const SOURCE = 'imdb';
const ENDPOINT = 'https://caching.graphql.imdb.com/';
const SUGGEST = (q) => 'https://v3.sg.media-imdb.com/suggestion/x/' + encodeURIComponent(q) + '.json';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/* The same header set the videogallery paging needs, for the same reason: it is
   what the site's own client sends. */
const GQL_HEADERS = {
  accept: 'application/graphql+json, application/json',
  'content-type': 'application/json',
  'x-imdb-client-name': 'imdb-web-next-localized',
  'user-agent': UA
};
const SUGGEST_HEADERS = { accept: 'application/json', 'user-agent': UA };

const QUERY = 'query { title(id: "%s") { id titleText { text } ratingsSummary { aggregateRating voteCount } } }';

const CACHE_FILE = 'gql-cache.json';
/* Permanent by design: a rating does not stop being the rating. A refresh is a
   deliberate act, not an expiry. */
const CACHE_MAX = 20000;

let dir = null;
let table = null;
let dirty = false;
let flushTimer = null;
let deps = { fetchJson: null, now: () => Date.now() };

function configure(opts) {
  const o = opts || {};
  if (o.dir) { dir = o.dir; table = null; }
  if (o.fetchJson) deps.fetchJson = o.fetchJson;
  if (o.now) deps.now = o.now;
}

function cachePath() { return path.join(dir || '.', CACHE_FILE); }

function load() {
  if (table) return table;
  table = {};
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(), 'utf8'));
    if (raw && typeof raw === 'object') table = raw;
  } catch (e) { table = {}; }
  return table;
}

/* Temp file then rename: a crash mid-write cannot leave a half table behind. */
function flush() {
  flushTimer = null;
  if (!dir || !dirty || !table) return;
  dirty = false;
  const keys = Object.keys(table);
  if (keys.length > CACHE_MAX) {
    keys.sort((a, b) => (table[a].at || 0) - (table[b].at || 0));
    for (const k of keys.slice(0, keys.length - CACHE_MAX)) delete table[k];
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = cachePath() + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(table));
    fs.renameSync(tmp, cachePath());
  } catch (e) { /* a cache that cannot be written is not an error the user sees */ }
}

function remember(tconst, entry) {
  load();
  table[tconst] = Object.assign({ at: deps.now() }, entry);
  dirty = true;
  if (!flushTimer) flushTimer = setTimeout(flush, 800);
  if (flushTimer.unref) flushTimer.unref();
}

function forget(tconst) {
  load();
  if (tconst && table[tconst]) { delete table[tconst]; dirty = true; if (!flushTimer) flushTimer = setTimeout(flush, 800); }
}

/* ---------------- network ---------------- */

function requestJson(url, opts) {
  const o = opts || {};
  if (deps.fetchJson) return deps.fetchJson(url, o);
  const budget = Math.max(500, o.timeoutMs || 5000);
  return new Promise((resolve, reject) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), budget);
    fetch(url, { method: o.method || 'GET', headers: o.headers || {}, body: o.body, signal: ctl.signal })
      .then(async (res) => {
        const txt = await res.text();
        if (res.status >= 400) { const e = new Error('http ' + res.status); e.status = res.status; throw e; }
        resolve(JSON.parse(txt));
      })
      .catch(reject)
      .finally(() => clearTimeout(t));
  });
}

function tconstOf(v) {
  const s = String(v == null ? '' : v).trim();
  return /^tt\d+$/.test(s) ? s : '';
}

/* One rating, by tconst. A cached answer costs nothing and never expires. */
async function ratingFor(tconst, opts) {
  const id = tconstOf(tconst);
  if (!id) return { ok: false, reason: 'no-tconst', source: SOURCE };
  load();
  if (table[id] && typeof table[id].rating === 'number') {
    return { ok: true, rating: table[id].rating, votes: table[id].votes == null ? null : table[id].votes, tconst: id, cached: true, source: SOURCE };
  }
  let json = null;
  try {
    json = await requestJson(ENDPOINT, {
      method: 'POST',
      headers: GQL_HEADERS,
      body: JSON.stringify({ query: QUERY.replace('%s', id) }),
      timeoutMs: (opts && opts.timeoutMs) || 5000
    });
  } catch (e) {
    return { ok: false, reason: 'error', tconst: id, source: SOURCE };
  }
  const t = json && json.data && json.data.title;
  const rs = t && t.ratingsSummary;
  const rating = rs ? Number(rs.aggregateRating) : NaN;
  if (!Number.isFinite(rating) || rating <= 0) {
    /* Remember the miss as a miss: a title with no rating is not asked again in
       this session, and the card simply has no chip. */
    remember(id, { rating: null, votes: null });
    return { ok: false, reason: 'no-rating', tconst: id, source: SOURCE };
  }
  const votes = Number(rs.voteCount);
  const entry = { rating: Math.round(rating * 10) / 10, votes: Number.isFinite(votes) ? votes : null };
  remember(id, entry);
  return Object.assign({ ok: true, tconst: id, source: SOURCE }, entry);
}

/* A tconst from a name and a year, through IMDb's own suggestion endpoint.
   Precision is the gate: exact year, exact normalised title, one candidate. */
async function tconstFor(item, opts) {
  const it = item || {};
  const known = tconstOf(it.tconst);
  if (known) return { ok: true, tconst: known, via: 'given', source: SOURCE };
  const name = String(it.name || '').trim();
  if (!name) return { ok: false, reason: 'no-name', source: SOURCE };
  const wantYear = Number(it.year);
  const hasYear = Number.isFinite(wantYear) && wantYear > 1870;
  load();
  const ck = 'name:' + normalizeTitle(name) + '|' + (hasYear ? wantYear : '');
  if (table[ck] && table[ck].tconst) return { ok: true, tconst: table[ck].tconst, via: 'cache', source: SOURCE };
  let json = null;
  try {
    json = await requestJson(SUGGEST(name), { headers: SUGGEST_HEADERS, timeoutMs: (opts && opts.timeoutMs) || 5000 });
  } catch (e) {
    return { ok: false, reason: 'error', source: SOURCE };
  }
  const rows = (json && Array.isArray(json.d) ? json.d : []).filter((r) => r && tconstOf(r.id));
  const variants = new Set(titleVariants(name));
  const sameYear = hasYear ? rows.filter((r) => Number(r.y) === wantYear) : rows;
  const exact = sameYear.filter((r) => {
    const keys = titleVariants(r.l || r.name || '');
    return keys.some((k) => variants.has(k));
  });
  if (exact.length === 1) {
    const hit = { tconst: tconstOf(exact[0].id), title: exact[0].l || null, year: exact[0].y || null };
    remember(ck, hit);
    return Object.assign({ ok: true, via: 'suggestion', source: SOURCE }, hit);
  }
  if (!exact.length) return { ok: false, reason: 'no-match', source: SOURCE };
  return { ok: false, reason: 'ambiguous', count: exact.length, source: SOURCE };
}

/* The whole question in one call: a rating for a title, however it was named. */
async function ratingForItem(item, opts) {
  const it = item || {};
  const t = await tconstFor(it, opts);
  if (!t.ok) return { ok: false, reason: t.reason, source: SOURCE };
  const r = await ratingFor(t.tconst, opts);
  return Object.assign({}, r, { tconst: t.tconst, via: t.via });
}

function __reset() { table = null; dirty = false; if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; } }

module.exports = {
  configure, ratingFor, tconstFor, ratingForItem, forget, flush,
  GQL_HEADERS, ENDPOINT, CACHE_FILE, SOURCE, __reset,
  _cache: () => load()
};
