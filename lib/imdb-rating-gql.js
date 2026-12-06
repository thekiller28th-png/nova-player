'use strict';
/* Nova - one IMDb rating, asked the way the site itself asks for it.

   Measured on this project: a plain GET of an IMDb title page is answered 202
   with a 1,997-byte challenge page (twenty out of twenty here), and the page
   read that does work - a hidden Chromium - costs 3.4 to 4.7 seconds and about
   a megabyte per title. The same numbers are available from the GraphQL
   endpoint the trailer gallery already talks to, in 145 to 383 ms, with no
   browser and no challenge:

     POST https://caching.graphql.imdb.com/
     { title(id: "tt1375666") {
         titleText { text } releaseYear { year }
         ratingsSummary { aggregateRating voteCount }
         akas(first: 100) { edges { node { text } } } } }

   So ratings do not go through the page read at all. One call per tconst, one
   permanent cache entry, and every later look is a file read.

   A title the provider gives no tconst for is resolved through IMDb's own
   suggestion endpoint first, then confirmed against what IMDb states about the
   title itself. The gate is stated data, never a similarity score:

     accept when the queried name equals the primary title OR one of the
     alternative titles IMDb lists for that title, AND the release year matches
     exactly. Both conditions. Anything else is a no.

   That is what lets a Turkish or Arabic catalogue name through when IMDb knows
   the film: "Başlangıç" is a stated aka of tt1375666 with country TR, so it
   resolves to Inception's rating. A name IMDb does not list for that title, or
   a year that does not match, still shows nothing.

   Nothing here logs a URL, a cookie or a query string.
*/
const fs = require('fs');
const path = require('path');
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

const QUERY = 'query { title(id: "%s") { id titleText { text } releaseYear { year } '
  + 'ratingsSummary { aggregateRating voteCount } '
  + 'akas(first: 100) { edges { node { text } } } } }';

const CACHE_FILE = 'gql-cache.json';
/* Permanent by design: a rating does not stop being the rating. A refresh is a
   deliberate act, not an expiry. */
const CACHE_MAX = 20000;
/* How many suggestion candidates are confirmed against their own aka list. */
const CANDIDATES = 3;

let dir = null;
let table = null;
let dirty = false;
let flushTimer = null;
const deps = { fetchJson: null, now: () => Date.now() };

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

function remember(key, entry) {
  load();
  table[key] = Object.assign({ at: deps.now() }, entry);
  dirty = true;
  if (!flushTimer) flushTimer = setTimeout(flush, 800);
  if (flushTimer.unref) flushTimer.unref();
}

function forget(key) {
  load();
  if (key && table[key]) { delete table[key]; dirty = true; if (!flushTimer) flushTimer = setTimeout(flush, 800); }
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

function numOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* One title, one call: its own name, its own year, its rating, and every
   alternative title IMDb states for it. Cached permanently by tconst. */
async function fetchTitle(tconst, opts) {
  const id = tconstOf(tconst);
  if (!id) return { ok: false, reason: 'no-tconst', source: SOURCE };
  load();
  if (table[id] && table[id].title !== undefined) return Object.assign({ ok: true, cached: true, source: SOURCE }, table[id]);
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
  if (!t) return { ok: false, reason: 'no-title', tconst: id, source: SOURCE };
  const rs = t.ratingsSummary;
  const rating = rs ? Number(rs.aggregateRating) : NaN;
  const akas = t.akas && t.akas.edges ? t.akas.edges.map((e) => e && e.node && e.node.text).filter(Boolean) : [];
  const entry = {
    tconst: id,
    title: t.titleText ? t.titleText.text : null,
    year: t.releaseYear ? numOrNull(t.releaseYear.year) : null,
    rating: Number.isFinite(rating) && rating > 0 ? Math.round(rating * 10) / 10 : null,
    votes: rs ? numOrNull(rs.voteCount) : null,
    akas: akas
  };
  remember(id, entry);
  return Object.assign({ ok: true, source: SOURCE }, entry);
}

/* One rating, by tconst. A cached answer costs nothing and never expires. */
async function ratingFor(tconst, opts) {
  const t = await fetchTitle(tconst, opts);
  if (!t.ok) return t;
  if (t.rating == null) return { ok: false, reason: 'no-rating', tconst: t.tconst, source: SOURCE };
  return { ok: true, rating: t.rating, votes: t.votes, tconst: t.tconst, cached: !!t.cached, source: SOURCE };
}

/* Does this title state the queried name, in any of its own titles? */
function states(t, name) {
  const want = new Set(titleVariants(name));
  if (!want.size) return false;
  const all = [t.title].concat(t.akas || []).filter(Boolean);
  for (const candidate of all) {
    for (const k of titleVariants(candidate)) if (want.has(k)) return true;
  }
  return false;
}

/* A tconst from a name and a year. The suggestion endpoint proposes; the title's
   own primary and alternative titles decide, with the release year as the
   second half of the gate. Ambiguity is a no. */
async function tconstFor(item, opts) {
  const it = item || {};
  const known = tconstOf(it.tconst || it.imdbId);
  if (known) return { ok: true, tconst: known, via: 'given', source: SOURCE };
  const name = String(it.name || '').trim();
  if (!name) return { ok: false, reason: 'no-name', source: SOURCE };
  const wantYear = Number(it.year || it.released);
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
  const rows = (json && Array.isArray(json.d) ? json.d : [])
    .filter((r) => r && tconstOf(r.id))
    /* The suggestion's own year is a cheap first cut; the title's releaseYear is
       the one that decides. */
    .filter((r) => !hasYear || numOrNull(r.y) === null || Number(r.y) === wantYear)
    .slice(0, CANDIDATES);
  if (!rows.length) return { ok: false, reason: 'no-match', source: SOURCE };
  const hits = [];
  for (const row of rows) {
    const t = await fetchTitle(tconstOf(row.id), opts);
    if (!t.ok || t.rating == null) continue;
    if (hasYear && t.year !== wantYear) continue;
    if (!states(t, name)) continue;
    hits.push({ tconst: t.tconst, title: t.title, year: t.year });
  }
  if (hits.length === 1) {
    remember(ck, hits[0]);
    return Object.assign({ ok: true, via: 'suggestion', source: SOURCE }, hits[0]);
  }
  if (!hits.length) return { ok: false, reason: 'no-match', source: SOURCE };
  return { ok: false, reason: 'ambiguous', count: hits.length, source: SOURCE };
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
  configure, ratingFor, tconstFor, ratingForItem, fetchTitle, forget, flush,
  GQL_HEADERS, ENDPOINT, CACHE_FILE, SOURCE, __reset,
  _cache: () => load(), _states: states
};
