'use strict';
/* TMDB's own top-rated charts, for the billboard.

   The hero is supposed to be the best thing in his library tonight, not a
   random row, so it is sourced from the two charts people actually recognise:
   movie/top_rated and tv/top_rated. This module only fetches and ranks them;
   the lookup against his catalogue happens in the renderer (js/hero-pick.js),
   where the catalogue already sits in memory and the row that comes out is the
   panel's own object - the one the player can open.

   Pages are fetched in parallel, the two charts are interleaved by rank (film 1,
   series 1, film 2, ...), and every entry keeps its own rank so a caller can
   say which chart position won. A failure of one chart does not lose the other;
   a failure of both is reported as a reason rather than an empty list, because
   "TMDB said nothing" and "TMDB had nothing good" are different facts. */
const https = require('https');
const http = require('http');

const API = process.env.NOVA_TMDB_BASE || 'https://api.themoviedb.org/3';
const TTL = 6 * 60 * 60 * 1000;
const PAGES = 2;

let cache = { at: 0, key: '', data: null };

function getJson(url) {
  return new Promise((resolve, reject) => {
    const client = /^http:\/\//i.test(url) ? http : https;
    const req = client.get(url, { timeout: 7000, headers: { accept: 'application/json' } }, (res) => {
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

function yearOf(raw) {
  const y = Number(String(raw || '').slice(0, 4));
  return y >= 1900 && y <= 2100 ? y : null;
}

async function onePage(key, kind, page, language) {
  const path = kind === 'series' ? '/tv/top_rated' : '/movie/top_rated';
  const url = API + path + '?api_key=' + encodeURIComponent(key)
    + '&language=' + encodeURIComponent(language || 'en-US') + '&page=' + page;
  const r = await getJson(url);
  const list = Array.isArray(r && r.results) ? r.results : [];
  const out = [];
  for (const x of list) {
    if (!x) continue;
    const title = x.title || x.name || x.original_title || x.original_name || '';
    if (!title) continue;
    out.push({
      title,
      original: x.original_title || x.original_name || '',
      year: yearOf(x.release_date || x.first_air_date),
      kind,
      vote_average: Number(x.vote_average) || 0,
      vote_count: Number(x.vote_count) || 0
    });
  }
  return out;
}

/* Interleave the two charts by rank: a film at chart position 3 and a series at
   chart position 1 mean the series is the better title, and the order here is
   the order the hero looks at them. */
function interleave(byKind) {
  const out = [];
  const max = Math.max(byKind.movie.length, byKind.series.length);
  for (let i = 0; i < max; i++) {
    if (byKind.movie[i]) out.push(byKind.movie[i]);
    if (byKind.series[i]) out.push(byKind.series[i]);
  }
  out.forEach((e, i) => { e.order = i + 1; });
  return out;
}

async function charts(opts) {
  const o = opts || {};
  const key = String(o.key || '').trim();
  if (!key) return { ok: false, reason: 'no-key', entries: [] };
  if (cache.data && cache.key === key && Date.now() - cache.at < TTL) return cache.data;

  const pages = Math.max(1, Number(o.pages) || PAGES);
  const jobs = [];
  for (let p = 1; p <= pages; p++) {
    jobs.push(onePage(key, 'movie', p, o.language));
    jobs.push(onePage(key, 'series', p, o.language));
  }
  const settled = await Promise.all(jobs.map((j) => j.then((rows) => rows).catch(() => null)));
  const answered = settled.filter((rows) => rows && rows.length).length;
  if (!answered) return { ok: false, reason: 'unreachable', entries: [] };

  const byKind = { movie: [], series: [] };
  for (const rows of settled) {
    if (!rows) continue;
    for (const r of rows) byKind[r.kind].push(r);
  }
  /* Rank inside each chart, then drop duplicates that appear on both pages. */
  for (const k of ['movie', 'series']) {
    const seen = new Set();
    const kept = [];
    for (const r of byKind[k]) {
      const id = String(r.title).toLowerCase() + '|' + (r.year || '');
      if (seen.has(id)) continue;
      seen.add(id);
      kept.push(r);
    }
    kept.forEach((r, i) => { r.rank = i + 1; });
    byKind[k] = kept;
  }
  const data = { ok: true, source: 'tmdb', fetchedAt: Date.now(), entries: interleave(byKind) };
  cache = { at: Date.now(), key, data };
  return data;
}

function __clearCache() { cache = { at: 0, key: '', data: null }; }

module.exports = { charts, yearOf, interleave, __clearCache, TTL, API };
