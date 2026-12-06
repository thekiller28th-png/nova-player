'use strict';
/* What is like this title, according to TMDB.

   The detail sheet's "More like this" row used to be guessed from the local
   catalogue. This module is the other half of the fix: it asks TMDB about the
   title on screen and returns candidates, in TMDB's own order, for the
   renderer to resolve against his catalogue (lib/more.js does that part,
   because only a title he has a stream for can be opened).

   Where the candidates come from, in order:
     recommendations   TMDB's own "people who watched this also watched"
     similar           TMDB's similarity list
     the people        the other work of the director/creator and of the
                       first-billed actor, because "more from this director"
                       is the one thing a genre match cannot know

   The title is resolved the way the trailer lookup resolves it: an exact
   normalised name, and the year when the provider gives one. Two records with
   the same name and year mean no answer at all rather than the wrong film's
   recommendations.

   Cached per title for a day: one lookup per title, and the sheet may be
   reopened many times. */

const https = require('https');
const Match = require('./match');

const API = 'https://api.themoviedb.org/3';
const TTL = 24 * 60 * 60 * 1000;
const cache = new Map();

/* A row of the row: TMDB's shape flattened to what the matcher needs. */
const IMG = 'https://image.tmdb.org/t/p/w342';

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 7000, headers: { accept: 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode !== 200) return reject(new Error('tmdb ' + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('tmdb timeout')));
    req.on('error', reject);
  });
}

/* Swappable for the automated run, so the rules are tested against fixtures
   instead of the live API. */
let fetchJson = getJson;
function __setFetcher(fn) { fetchJson = fn || getJson; cache.clear(); }

function yearOf(v) {
  const y = Number(String(v || '').slice(0, 4));
  return y >= 1900 && y <= 2100 ? y : null;
}

/* One TMDB result, whether it came from a list endpoint or a person's credits. */
function entryOf(r) {
  if (!r || !r.id) return null;
  const tv = r.media_type === 'tv' || (r.media_type !== 'movie' && !!r.first_air_date);
  const title = r.title || r.name || '';
  const original = r.original_title || r.original_name || '';
  const names = [];
  for (const n of [title, original]) {
    if (n && !names.some((x) => Match.norm(x) === Match.norm(n))) names.push(n);
  }
  if (!names.length) return null;
  return {
    id: r.id,
    kind: tv ? 'series' : 'movie',
    title,
    original,
    names,
    year: yearOf(r.release_date || r.first_air_date),
    rating: Number(r.vote_average) || 0,
    votes: Number(r.vote_count) || 0,
    popularity: Number(r.popularity) || 0,
    poster: r.poster_path ? IMG + r.poster_path : ''
  };
}

function entryKey(e) { return e.kind + ':' + e.id; }

/* Merge several TMDB lists into one ordered, deduplicated candidate list. The
   order is the order the caller passed them in, so recommendations outrank
   similar, and both outrank a director's back catalogue. */
function mergeEntries(lists, opts) {
  const o = opts || {};
  const skip = o.skip || new Set();
  const cap = o.limit || 50;
  const seen = new Set(skip);
  const out = [];
  for (const list of lists || []) {
    for (const raw of list || []) {
      const e = entryOf(raw);
      if (!e) continue;
      const k = entryKey(e);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(e);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

/* Search + exact-name filter. A year the provider does not give cannot be
   confirmed, so it is not used to pick between records: one exact name and
   nothing else is still one answer. */
async function resolve(key, item) {
  if (!key || !item) return null;
  const name = Match.norm(item.name);
  if (!name) return null;
  const kind = item.kind === 'series' ? 'tv' : 'movie';
  const wantYear = Match.yearOf(item);
  const q = `${API}/search/${kind}?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(item.name)}`
    + `${wantYear ? (kind === 'tv' ? '&first_air_date_year=' : '&year=') + wantYear : ''}&include_adult=false`;
  const found = await fetchJson(q);
  const results = ((found && found.results) || []).filter((r) => {
    if (Match.norm(r.title || r.name) !== name) return false;
    if (!wantYear) return true;
    return yearOf(r.release_date || r.first_air_date) === wantYear;
  });
  if (results.length !== 1) return null;
  const r = results[0];
  const detail = await fetchJson(`${API}/${kind}/${r.id}?api_key=${encodeURIComponent(key)}&append_to_response=credits,recommendations,similar`);
  return { kind, id: r.id, detail: detail || {}, result: r };
}

/* The people whose other work is worth showing: the director (or, for a
   series, its creator) and the first-billed actor. Two calls, no more. */
function peopleOf(kind, detail) {
  const out = [];
  const d = detail || {};
  if (kind === 'tv') {
    const c = (d.created_by || [])[0];
    if (c && c.id) out.push({ id: c.id, name: c.name || '', role: 'creator' });
  }
  const crew = ((d.credits && d.credits.crew) || []);
  const dir = crew.find((x) => /^director$/i.test(String(x.job || ''))) ||
    crew.find((x) => /director/i.test(String(x.job || '')));
  if (dir && dir.id && !out.some((p) => p.id === dir.id)) out.push({ id: dir.id, name: dir.name || '', role: 'director' });
  const cast = ((d.credits && d.credits.cast) || [])[0];
  if (cast && cast.id && !out.some((p) => p.id === cast.id)) out.push({ id: cast.id, name: cast.name || '', role: 'cast' });
  return out;
}

/* A person's other films and series. A director's are in `crew` (their job is
   Director); an actor's are in `cast`. Well-known work first: a director's
   obscure short is not what the row is for. */
async function personEntries(key, person, limit) {
  const d = await fetchJson(`${API}/person/${person.id}/combined_credits?api_key=${encodeURIComponent(key)}`);
  const list = person.role === 'cast' ? ((d && d.cast) || []) : ((d && d.crew) || []).filter((c) => /^director$/i.test(String(c.job || '')));
  const rows = list
    .filter((c) => c && (c.media_type === 'movie' || c.media_type === 'tv'))
    .sort((a, b) => (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0) || (Number(b.popularity) || 0) - (Number(a.popularity) || 0));
  return rows.slice(0, limit || 12);
}

/* The whole answer for one title. Never throws: a failed lookup is an empty
   candidate list, and the renderer then uses his own catalogue. */
async function related(key, item, opts) {
  const o = opts || {};
  if (!key || !item) return { found: false, entries: [], reason: 'no-key' };
  const cacheKey = [item.kind === 'series' ? 'tv' : 'movie', Match.norm(item.name), Match.yearOf(item) || ''].join('~');
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < TTL) return hit.val;

  let val = { found: false, entries: [], reason: 'no-match' };
  try {
    const found = await resolve(key, item);
    if (found) {
      const d = found.detail || {};
      const skip = new Set([found.kind + ':' + found.id]);
      const people = peopleOf(found.kind, d);
      const personLists = [];
      for (const p of people.slice(0, 2)) {
        try { personLists.push(await personEntries(key, p, o.perPerson || 12)); }
        catch (e) { personLists.push([]); }
      }
      const entries = mergeEntries([
        (d.recommendations && d.recommendations.results) || [],
        (d.similar && d.similar.results) || [],
        ...personLists
      ], { skip, limit: o.limit || 50 });
      const genres = ((d.genres || [])).map((g) => String(g.name || '').toLowerCase()).filter(Boolean);
      val = {
        found: true,
        tmdbId: found.id,
        title: found.result.title || found.result.name || '',
        year: yearOf(found.result.release_date || found.result.first_air_date),
        kind: found.kind,
        director: (people.find((p) => p.role === 'director' || p.role === 'creator') || {}).name || '',
        people: people.map((p) => ({ name: p.name, role: p.role })),
        cast: (((d.credits && d.credits.cast) || []).slice(0, 6)).map((c) => c.name || '').filter(Boolean),
        genres,
        entries,
        counts: {
          recommendations: ((d.recommendations && d.recommendations.results) || []).length,
          similar: ((d.similar && d.similar.results) || []).length,
          people: personLists.reduce((n, l) => n + l.length, 0)
        }
      };
    }
  } catch (e) {
    val = { found: false, entries: [], reason: 'error', error: e.message };
  }
  cache.set(cacheKey, { ts: Date.now(), val });
  return val;
}

module.exports = { related, resolve, entryOf, mergeEntries, peopleOf, personEntries, __setFetcher, TTL };
