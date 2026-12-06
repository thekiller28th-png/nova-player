'use strict';
/* Top 10 popularity row.

   The row is a real popularity list, not the provider's rating. This module
   owns it end to end and the source sits behind one adapter, so swapping the
   source later means writing another adapter with the same output shape and
   touching nothing in the row:

     entries (popularity order) -> matchCatalogue -> buildRow -> disk cache
                                -> weekly background refresh

   Matching uses lib/match.js, the same matcher search runs on, so the two
   cannot drift. Every catalogue title is scored against each popularity
   entry; the best score above CUTOFF wins. The release year is a small bonus
   and a tiebreaker, never a gate, because providers name files their own way
   and a strict year gate drops real titles.

   A wrong title in the row is worse than a shorter row. That is what the
   cutoff, the numeric-token rule and the remake tiebreak are for. */

const fs = require('fs');
const path = require('path');
const https = require('https');
const Match = require('./match');
const Dedupe = require('./dedupe');

const API = 'https://api.themoviedb.org/3';
const WEEK = 7 * 24 * 60 * 60 * 1000;
const LIMIT = 10;
const CACHE_VERSION = 2;

/* Measured against the mock catalogue in test/popular.test.js: clean matches
   land at 0.93-1.00, near-misses at 0.33 and below. 0.80 sits in the empty
   band between them, and the score report in that test is the justification. */
const CUTOFF = Match.FLOOR;   /* the app's one notion of close enough */
const YEAR_BONUS = 0.05;      /* same year */
const YEAR_BONUS_NEAR = 0.02; /* off by one */
const TIE = Match.TIE;        /* closer than this and the year decides, not the score */
/* A lower name score is acceptable only when the release year agrees exactly.
   An Arabic catalogue row against an English original_title, or a title typed
   with a different alef form, lands in the 0.62-0.80 band; an exact year plus
   that much of the name is still a safe match, while the same score with no
   year stays out. */
const YEAR_CUTOFF = 0.62;

/* ------------------------------------------------------------- catalogue -- */

/* What makes two catalogue rows the same film. Providers list one film once
   per category and once per quality, each with its own stream id, so identity
   cannot be the id. The rule lives in lib/dedupe.js, shared with the
   billboard. */
function canonicalKey(tokens, year, kind) {
  return Dedupe.keyFrom(tokens, year, kind);
}

/* Tokenize the catalogue once and reuse it for every entry. At 48,000 titles
   the difference is the whole background refresh budget. Rows that resolve to
   the same film collapse here, keeping the copy with poster art and then the
   higher rating, so one film can only ever take one slot. */
function prep(items) {
  const byKey = new Map();
  const out = [];
  for (const item of items || []) {
    if (!item || !item.name) continue;
    const tokens = Match.tokens(item.name);
    if (!tokens.length) continue;
    /* Some providers carry a second name for the same row (their own original
       or alternative title). Keep it beside the display name, so an Arabic
       display name still meets an English original_title from the other side. */
    const alt = [];
    for (const a of [item.original_name, item.o_name, item.orig_name, item.alt_name]) {
      if (!a || a === item.name) continue;
      const t = Match.tokens(a);
      if (t.length && !alt.some((x) => x.join(' ') === t.join(' '))) alt.push(t);
    }
    const year = Match.yearOf(item);
    const key = canonicalKey(tokens, year, Dedupe.kindOf(item));
    const entry = { item, tokens, alt, year, kind: Dedupe.kindOf(item), key, copies: 1 };
    const seen = byKey.get(key);
    if (!seen) { byKey.set(key, entry); out.push(entry); continue; }
    seen.copies++;
    if (preferCopy(entry.item, seen.item)) Object.assign(seen, { item: entry.item, kind: entry.kind });
  }
  return out;
}

function artOf(item) {
  return !!(item && (item.stream_icon || item.cover || item.movie_image || item.icon));
}

function preferCopy(a, b) {
  const aa = artOf(a), ba = artOf(b);
  if (aa !== ba) return aa;
  return (Number(a.rating) || 0) > (Number(b.rating) || 0);
}

function yearBonus(entryYear, itemYear) {
  if (entryYear == null || itemYear == null) return 0;
  const d = Math.abs(entryYear - itemYear);
  if (d === 0) return YEAR_BONUS;
  if (d === 1) return YEAR_BONUS_NEAR;
  return 0;
}

/* Best local title for one popularity entry, or null below the cutoff. */
function bestMatch(entry, prepared, cutoff) {
  /* Every name the popularity entry carries: TMDB returns an English title and
     the title in its original language. An Arabic catalogue matches the second
     far more often than the first, so both are tried and the better score wins. */
  const ets = [];
  for (const t of [entry.title, entry.original_title, entry.original_name, entry.name]) {
    if (!t) continue;
    const tk = Match.tokens(t);
    if (tk.length && !ets.some((x) => x.join(' ') === tk.join(' '))) ets.push(tk);
  }
  if (!ets.length) return null;
  const ey = Match.yearOf(entry);
  let best = null, second = null;
  for (const c of prepared) {
    let sim = 0;
    for (const et of ets) { const s = Match.similarityTokens(et, c.tokens); if (s > sim) sim = s; }
    for (const altT of c.alt || []) {
      for (const et of ets) { const s = Match.similarityTokens(et, altT); if (s > sim) sim = s; }
    }
    /* Same year buys the lower gate; without a year the full cutoff stands. */
    const gate = (ey != null && c.year === ey) ? Math.min(cutoff, YEAR_CUTOFF) : cutoff;
    if (sim < gate) continue;
    const bonus = yearBonus(ey, c.year);
    const cand = {
      item: c.item,
      key: c.key,
      sim,
      bonus,
      score: sim + bonus,
      yearDelta: (ey != null && c.year != null) ? Math.abs(ey - c.year) : null,
      itemYear: c.year,
      kindMatch: (!entry.kind || !c.kind || entry.kind === c.kind) ? 1 : 0,
      rating: Number(c.item.rating) || 0
    };
    if (!best || cand.score > best.score) { second = best; best = cand; }
    else if (!second || cand.score > second.score) { second = cand; }
  }
  if (!best) return null;
  /* Remake trap: a 1994 title and a 2021 title both score 1.00 on the name.
     When two candidates are that close, the year decides the winner, and when
     the entry carries no year at all the newer release wins, because a
     trending title is usually the recent one. */
  if (second && (best.score - second.score) < TIE && prefers(second, best)) return second;
  return best;
}

/* True when a should beat b: closest year, then the newer release, then kind,
   then the better name score, then rating. */
function prefers(a, b) {
  const ad = a.yearDelta == null ? 99 : a.yearDelta;
  const bd = b.yearDelta == null ? 99 : b.yearDelta;
  if (ad !== bd) return ad < bd;
  const ay = a.itemYear == null ? 0 : a.itemYear;
  const by = b.itemYear == null ? 0 : b.itemYear;
  if (ay !== by) return ay > by;
  if (a.kindMatch !== b.kindMatch) return a.kindMatch > b.kindMatch;
  if (a.sim !== b.sim) return a.sim > b.sim;
  return a.rating > b.rating;
}

/* Map a popularity list onto the local catalogue. Pure: no network, no disk.
   One local title is only claimed once; the earlier entry keeps it. */
function matchCatalogue(entries, catalogue, opts) {
  const o = opts || {};
  const cutoff = o.cutoff == null ? CUTOFF : o.cutoff;
  const prepared = o.prepared || prep(catalogue);
  const limit = o.limit || 0;
  const claimed = new Set();
  const matches = [];
  let considered = 0;
  let duplicates = 0;
  for (const entry of entries || []) {
    if (!entry || !entry.title) continue;
    considered++;
    const pool = claimed.size ? prepared.filter((c) => !claimed.has(c.key)) : prepared;
    const hit = bestMatch(entry, pool, cutoff);
    if (!hit) {
      /* The entry may point at a film already in the row through another
         trending title. That is a duplicate, not a miss. */
      if (claimed.size && bestMatch(entry, prepared, cutoff)) duplicates++;
      continue;
    }
    claimed.add(hit.key);
    matches.push(Object.assign({ entry }, hit));
    if (o.earlyStop && limit && matches.length >= limit) break;
  }
  return { matches, considered, matched: matches.length, duplicates, rate: considered ? matches.length / considered : 0 };
}

/* ------------------------------------------------------------- row build -- */

/* Rank by the source's popularity order, cap at ten, and name what is driving
   the row so the label can be honest about it. Pure. */
function buildRow(opts) {
  const o = opts || {};
  const cap = o.limit || LIMIT;
  /* The row shows ten, but it holds more: the home screen may have already
     spent one of them on the billboard, and a row that loses a card to the
     claim set pulls the next candidate instead of shrinking. */
  const poolSize = o.pool || Math.max(cap, 24);
  const res = matchCatalogue(o.entries, o.catalogue, {
    cutoff: o.cutoff,
    prepared: o.prepared,
    limit: poolSize,
    earlyStop: true
  });
  const used = new Set();
  const items = [];
  for (const m of res.matches) {
    if (items.length >= poolSize) break;
    if (used.has(m.key)) continue;
    used.add(m.key);
    items.push(m.item);
  }
  const displayed = Math.min(items.length, cap);

  let driving = 'trending';
  if (!displayed) driving = 'rating';
  else if (displayed < cap) driving = 'trending+rating';

  const fallback = o.fallback || o.catalogue || [];
  if (items.length < poolSize && fallback.length) {
    const fill = fallback.slice().sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
    for (const f of fill) {
      if (items.length >= poolSize) break;
      const k = canonicalKey(Match.tokens(f.name), Match.yearOf(f), Dedupe.kindOf(f));
      if (used.has(k)) continue;
      used.add(k);
      items.push(f);
    }
  }

  const labels = {
    trending: { label: 'Top 10 this week', sub: 'Trending on TMDB' },
    'trending+rating': { label: 'Top 10 this week', sub: 'TMDB trending, then top rated' },
    rating: { label: 'Top 10 on your server', sub: 'Ranked by rating' }
  };
  return {
    items,
    display: cap,
    driving,
    label: labels[driving].label,
    sub: labels[driving].sub,
    matched: displayed,
    considered: res.considered,
    duplicates: res.duplicates || 0,
    rate: res.rate
  };
}

/* ---------------------------------------------------------------- source -- */

function getJson(url, timeout) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: timeout || 8000, headers: { accept: 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode !== 200) return reject(new Error('tmdb ' + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('tmdb returned a web page, not data')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('tmdb timeout')));
    req.on('error', reject);
  });
}

/* Weekly trending for films and TV is the backbone; the popular endpoints are
   the secondary signal and sit behind it in the merge. Region is passed where
   TMDB accepts one: movie/popular takes region, tv/popular and the trending
   endpoints do not. */
async function tmdbEntries(opts) {
  const o = opts || {};
  const call = (p, extra) => o.fetchJson(`${API}${p}?api_key=${encodeURIComponent(o.key)}&language=${encodeURIComponent(o.language || 'en-US')}${extra || ''}`);
  const jobs = [
    { path: '/trending/movie/week', kind: 'movie', weight: 0, extra: '' },
    { path: '/trending/tv/week', kind: 'series', weight: 0, extra: '' },
    { path: '/movie/popular', kind: 'movie', weight: 1, extra: o.region ? `&region=${encodeURIComponent(o.region)}` : '' },
    { path: '/tv/popular', kind: 'series', weight: 1, extra: '' }
  ];
  const settled = await Promise.all(jobs.map((j) => call(j.path, j.extra).then((r) => ({ j, r })).catch(() => null)));
  const entries = [];
  for (const s of settled) {
    if (!s || !s.r || !Array.isArray(s.r.results)) continue;
    s.r.results.forEach((r, i) => {
      const title = r.title || r.name || r.original_title || r.original_name;
      if (!title) return;
      entries.push({
        title,
        year: Match.yearOf({ released: r.release_date || r.first_air_date }),
        kind: s.j.kind,
        rank: i,
        weight: s.j.weight,
        source: 'tmdb'
      });
    });
  }
  if (!entries.length) return [];
  entries.sort((a, b) => (a.weight - b.weight) || (a.rank - b.rank));
  const seen = new Set();
  return entries.filter((e) => {
    const k = Match.tokens(e.title).join(' ') + '|' + (e.year || '');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* --------------------------------------------------------------- service -- */

/* Disk cache plus a background refresh. get() never waits on the network: it
   answers from the file and starts a refresh when the file is stale or gone. */
function createService(opts) {
  const o = opts || {};
  const file = path.join(o.userDataDir || '.', 'popular.json');
  const now = o.now || (() => Date.now());
  const limit = o.limit || LIMIT;
  const cutoff = o.cutoff == null ? CUTOFF : o.cutoff;
  let inflight = null;
  let prepKey = '';
  let prepCache = null;

  /* The row has to be there on the first launch, before any network call and
     before the user has ever had a key. A snapshot ships inside the app for
     exactly that: it is read when there is no fresher copy on disk, and the
     first successful refresh writes the user copy, which then wins. */
  function readBundled() {
    if (!o.bundledFile) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(o.bundledFile, 'utf8'));
      if (!raw || raw.v !== CACHE_VERSION || !Array.isArray(raw.entries)) return null;
      return Object.assign({}, raw, { bundled: true });
    } catch (e) { return null; }
  }

  function readCache() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && raw.v === CACHE_VERSION && Array.isArray(raw.entries)) return raw;
    } catch (e) {}
    return readBundled();
  }

  function writeCache(data) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data));
      return true;
    } catch (e) { return false; }
  }

  function catalogue() {
    try {
      const c = o.getCatalogue ? o.getCatalogue() : null;
      return c || { vod: [], series: [] };
    } catch (e) { return { vod: [], series: [] }; }
  }

  function preparedFor(cat) {
    const all = (cat.vod || []).concat(cat.series || []);
    const mid = all.length ? (all[all.length >> 1] || {}).id : '';
    const key = all.length + ':' + (all[0] && all[0].id) + ':' + mid + ':' + (all[all.length - 1] && all[all.length - 1].id);
    if (key !== prepKey) { prepCache = prep(all); prepKey = key; }
    return prepCache;
  }

  function shape(cache, cat) {
    const all = (cat.vod || []).concat(cat.series || []);
    const row = buildRow({
      entries: cache ? cache.entries : [],
      catalogue: all,
      prepared: preparedFor(cat),
      fallback: all,
      limit,
      cutoff
    });
    return Object.assign(row, {
      ok: !!(cache && cache.entries && cache.entries.length),
      source: (cache && cache.source) || 'none',
      fetchedAt: (cache && cache.fetchedAt) || 0,
      region: (cache && cache.region) || null,
      stale: !cache || (now() - cache.fetchedAt) > WEEK,
      items: row.items.map((it) => ({
        id: it.id,
        name: it.name,
        kind: Match.kindOf(it) || 'movie',
        rating: it.rating,
        stream_icon: it.stream_icon,
        cover: it.cover,
        movie_image: it.movie_image,
        icon: it.icon,
        backdrop_path: it.backdrop_path,
        youtube_trailer: it.youtube_trailer,
        container_extension: it.container_extension,
        series_id: it.series_id
      }))
    });
  }

  function refresh(force) {
    if (inflight) return inflight;
    const key = o.getKey ? o.getKey() : '';
    if (!key) return Promise.resolve(null);
    const cache = readCache();
    if (!force && cache && (now() - cache.fetchedAt) <= WEEK) return Promise.resolve(null);
    inflight = (async () => {
      try {
        const entries = await tmdbEntries({
          key,
          region: o.getRegion ? o.getRegion() : null,
          language: o.getLanguage ? o.getLanguage() : 'en-US',
          fetchJson: o.fetchJson || getJson
        });
        if (!entries.length) return null;
        const data = { v: CACHE_VERSION, fetchedAt: now(), source: 'tmdb', region: o.getRegion ? o.getRegion() : null, entries };
        writeCache(data);
        const row = shape(data, catalogue());
        if (o.onUpdate) { try { o.onUpdate(row); } catch (e) {} }
        return row;
      } catch (e) {
        return null;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  /* The row is matched against the whole catalogue, and at 48,000 titles that
     is real work. It is the same answer for the same snapshot and the same
     library, so it is kept: the home screen asks for it on every redraw, and a
     redraw must never pay for the match again. */
  let memo = null;
  let memoKey = '';

  function get() {
    const cache = readCache();
    const cat = catalogue();
    const key = [
      cache ? cache.fetchedAt : 0,
      cache && cache.entries ? cache.entries.length : 0,
      (cat.vod || []).length,
      (cat.series || []).length,
      (cat.vod && cat.vod[0] ? cat.vod[0].id : ''),
      (cat.vod && cat.vod.length ? cat.vod[cat.vod.length - 1].id : '')
    ].join('|');
    if (memo && key === memoKey) { if (memo.stale) refresh(false); return memo; }
    const row = shape(cache, cat);
    memo = row; memoKey = key;
    if (row.stale) refresh(false);
    return row;
  }

  let timer = null;
  function startTimer(everyMs) {
    if (timer) clearInterval(timer);
    timer = setInterval(() => { try { refresh(false); } catch (e) {} }, everyMs || 6 * 60 * 60 * 1000);
    if (timer.unref) timer.unref();
    return timer;
  }

  return { get, refresh, readCache, writeCache, file, startTimer, shape };
}

module.exports = {
  LIMIT,
  WEEK,
  CUTOFF,
  YEAR_BONUS,
  YEAR_BONUS_NEAR,
  TIE,
  prep,
  yearBonus,
  bestMatch,
  prefers,
  matchCatalogue,
  buildRow,
  tmdbEntries,
  createService
};
