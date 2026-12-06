'use strict';
/* Nova - IMDb ratings, asked the way the site itself asks for them.

   Measured on this project: a plain GET of an IMDb title page is answered 202
   with a 1,997-byte challenge page (twenty out of twenty here), and the page
   read that does work - a hidden Chromium - costs 3.4 to 4.7 seconds and about
   a megabyte per title. The same numbers come from the GraphQL endpoint the
   trailer gallery already talks to, in 145 to 383 ms, with no browser:

     POST https://caching.graphql.imdb.com/
     { title(id: "tt1375666") { ... } }                     one title
     { titles(ids: ["tt1375666","tt0944947"]) { ... } }     a whole shelf

   The plural form keeps the order it was given and returns an unknown id in
   place with a null rating, so one shelf is one call, not twenty.

   A null rating is not a zero. An unknown or mistyped tconst answers HTTP 200
   with aggregateRating null and voteCount 0, and a confident 0 out of 10 on a
   card is the worst thing this feature could draw: it reads as an opinion. Null
   means no chip, always.

   The cache is 30 days, stale-while-revalidate: the cached number is served
   immediately and refreshed in the background, then replaced when the new
   answer lands. Ratings move - vote counts grow every day - so a permanent
   cache would freeze a number that reads a year stale. This TTL is separate
   from the gallery's one-week TTL on purpose; the two are not the same kind of
   fact.

   A title the provider gives no tconst for is resolved through IMDb's own
   suggestion endpoint first, then confirmed against what IMDb states about the
   title itself: the queried name must equal the primary title OR one of the
   alternative titles IMDb lists for it, AND the release year must match. Both
   conditions, no similarity score. That is what lets "Başlangıç" resolve to
   Inception's rating while a genuine mismatch still shows nothing.

   Nothing here logs a URL, a cookie or a query string, and nothing here
   exports, bundles or serves a rating to anyone: values are cached locally for
   this machine's own screens.
*/
const fs = require('fs');
const path = require('path');
const { normalizeTitle, titleVariants } = require('./title-match.js');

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

const FIELDS = 'id titleText { text } releaseYear { year } ratingsSummary { aggregateRating voteCount } akas(first: 100) { edges { node { text } } }';
const FIELDS_LIGHT = 'id ratingsSummary { aggregateRating voteCount }';
const QUERY_ONE = 'query { title(id: "%s") { ' + FIELDS + ' } }';
const QUERY_MANY = 'query { titles(ids: [%s]) { ' + FIELDS_LIGHT + ' } }';

const CACHE_FILE = 'gql-cache.json';
/* 30 days, not forever: a rating is a moving number. Kept separate from the
   gallery's one-week page cache - different fact, different life. */
const RATING_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CACHE_MAX = 20000;
const BATCH_MAX = 40;
/* How many suggestion candidates are confirmed against their own aka list. */
const CANDIDATES = 3;

let dir = null;
let table = null;
let dirty = false;
let flushTimer = null;
const inflight = new Set();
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

function remember(key, patch) {
  load();
  table[key] = Object.assign({}, table[key], patch, { at: deps.now() });
  dirty = true;
  if (!flushTimer) flushTimer = setTimeout(flush, 800);
  if (flushTimer.unref) flushTimer.unref();
}

function forget(key) {
  load();
  if (key && table[key]) { delete table[key]; dirty = true; if (!flushTimer) flushTimer = setTimeout(flush, 800); }
}

function fresh(at) { return deps.now() - (at || 0) < RATING_TTL_MS; }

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

/* A rating out of a ratingsSummary, or null. Never 0: an unknown id answers
   null and 0 votes, and that must not become a score on a card. */
function ratingOf(rs) {
  if (!rs) return null;
  const r = Number(rs.aggregateRating);
  if (!Number.isFinite(r) || r <= 0) return null;
  return Math.round(r * 10) / 10;
}

/* One title in full: its own name, its own year, its rating and every
   alternative title IMDb states for it. Only a name lookup needs the akas. */
async function fetchTitle(tconst, opts) {
  const id = tconstOf(tconst);
  if (!id) return { ok: false, reason: 'no-tconst', source: SOURCE };
  let json = null;
  try {
    json = await requestJson(ENDPOINT, {
      method: 'POST',
      headers: GQL_HEADERS,
      body: JSON.stringify({ query: QUERY_ONE.replace('%s', id) }),
      timeoutMs: (opts && opts.timeoutMs) || 5000
    });
  } catch (e) {
    return { ok: false, reason: 'error', tconst: id, source: SOURCE };
  }
  const t = json && json.data && json.data.title;
  if (!t) return { ok: false, reason: 'no-title', tconst: id, source: SOURCE };
  const akas = t.akas && t.akas.edges ? t.akas.edges.map((e) => e && e.node && e.node.text).filter(Boolean) : [];
  const entry = {
    tconst: id,
    title: t.titleText ? t.titleText.text : null,
    year: t.releaseYear ? numOrNull(t.releaseYear.year) : null,
    rating: ratingOf(t.ratingsSummary),
    votes: t.ratingsSummary ? numOrNull(t.ratingsSummary.voteCount) : null,
    akas: akas
  };
  remember(id, entry);
  return Object.assign({ ok: true, source: SOURCE }, entry);
}

/* A whole shelf in one request. The plural form keeps the order it was given
   and answers an unknown id in place with a null rating. */
async function fetchMany(tconsts, opts) {
  const ids = (tconsts || []).map(tconstOf).filter(Boolean).slice(0, BATCH_MAX);
  const out = new Map();
  if (!ids.length) return out;
  let json = null;
  try {
    json = await requestJson(ENDPOINT, {
      method: 'POST',
      headers: GQL_HEADERS,
      body: JSON.stringify({ query: QUERY_MANY.replace('%s', ids.map((i) => '"' + i + '"').join(',')) }),
      timeoutMs: (opts && opts.timeoutMs) || 6000
    });
  } catch (e) {
    return out;
  }
  const list = json && json.data && json.data.titles;
  if (!Array.isArray(list)) return out;
  list.forEach((t) => {
    const id = tconstOf(t && t.id);
    if (!id) return;
    const rating = ratingOf(t.ratingsSummary);
    remember(id, { rating: rating, votes: t.ratingsSummary ? numOrNull(t.ratingsSummary.voteCount) : null });
    out.set(id, rating);
  });
  return out;
}

/* Serve what is cached, refresh what has aged out, never block on the refresh. */
function refreshInBackground(id) {
  if (inflight.has(id)) return;
  inflight.add(id);
  fetchMany([id]).catch(() => {}).finally(() => inflight.delete(id));
}

/* One rating, by tconst. */
async function ratingFor(tconst, opts) {
  const id = tconstOf(tconst);
  if (!id) return { ok: false, reason: 'no-tconst', source: SOURCE };
  load();
  const hit = table[id];
  if (hit && hit.rating !== undefined) {
    if (!fresh(hit.at)) refreshInBackground(id);
    if (hit.rating == null) return { ok: false, reason: 'no-rating', tconst: id, cached: true, source: SOURCE };
    return { ok: true, rating: hit.rating, votes: hit.votes == null ? null : hit.votes, tconst: id, cached: true, source: SOURCE };
  }
  const t = await fetchTitle(id, opts);
  if (!t.ok) return t;
  if (t.rating == null) return { ok: false, reason: 'no-rating', tconst: id, source: SOURCE };
  return { ok: true, rating: t.rating, votes: t.votes, tconst: id, source: SOURCE };
}

/* A shelf, in one call. Answers align with the input, so the caller can zip. */
async function ratingForMany(tconsts, opts) {
  const ids = (tconsts || []).map(tconstOf);
  load();
  const want = [];
  let stale = false;
  ids.forEach((id) => {
    if (!id) return;
    const hit = table[id];
    if (!hit || hit.rating === undefined) { want.push(id); return; }
    if (!fresh(hit.at)) stale = true;
  });
  if (want.length) {
    const got = await fetchMany(want, opts);
    /* An id the batch did not answer is a miss, not a zero. */
    want.forEach((id) => { if (!got.has(id)) remember(id, { rating: null, votes: null }); });
  }
  if (stale) {
    const old = ids.filter((id) => id && table[id] && !fresh(table[id].at));
    if (old.length) fetchMany(old).catch(() => {});
  }
  return ids.map((id) => {
    if (!id) return { ok: false, reason: 'no-tconst', source: SOURCE };
    const hit = table[id] || {};
    if (hit.rating == null) return { ok: false, reason: 'no-rating', tconst: id, source: SOURCE };
    return { ok: true, rating: hit.rating, votes: hit.votes == null ? null : hit.votes, tconst: id, source: SOURCE };
  });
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
  /* A name IMDb does not place is remembered too, for the same thirty days:
     a provider title that cannot be matched would otherwise cost a suggestion
     request every time its shelf is painted. A hit is never remembered this
     way, and a network failure is never remembered at all. */
  if (table[ck] && table[ck].miss && fresh(table[ck].at)) return { ok: false, reason: table[ck].miss, source: SOURCE };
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
  if (!rows.length) { remember(ck, { miss: 'no-match' }); return { ok: false, reason: 'no-match', source: SOURCE }; }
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
  if (!hits.length) { remember(ck, { miss: 'no-match' }); return { ok: false, reason: 'no-match', source: SOURCE }; }
  remember(ck, { miss: 'ambiguous' });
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

function __reset() { table = null; dirty = false; inflight.clear(); if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; } }

module.exports = {
  configure, ratingFor, ratingForMany, ratingForItem, fetchTitle, fetchMany, tconstFor, forget, flush,
  GQL_HEADERS, ENDPOINT, CACHE_FILE, RATING_TTL_MS, SOURCE, BATCH_MAX, __reset,
  _cache: () => load(), _states: states, _ratingOf: ratingOf
};
