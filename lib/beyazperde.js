'use strict';
/* Nova - Beyazperde trailers (beyazperde.com, the Turkish film site).

   Why it sits ahead of Dailymotion: it serves a plain MP4 from its own CDN, no
   session, no signature, no expiry, and it answers Access-Control-Allow-Origin:
   * - so the player takes the URL directly and there is nothing to proxy and
   nothing to refresh. Measured: range request -> 206 video/mp4, 38.6MB, with
   and without the query string.

   The one awkward part is the way in. Film pages and trailer pages are plain
   server-rendered HTML and parse fine, but the site's search results are
   rendered by JavaScript: /aramak/?q=... returns a page whose title is right and
   whose result list is empty in the HTML. So the title -> film id step needs the
   same Chromium reader the IMDb path uses for its challenge, handed in as
   deps.render. With a film id already known, no browser is needed at all.
*/

const https = require('https');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SEARCH = (q) => 'https://www.beyazperde.com/aramak/?q=' + encodeURIComponent(q);
const FILM = (id) => 'https://www.beyazperde.com/filmler/film-' + id + '/';

const DEFAULTS = { deadlineMs: 4000, ttlMs: 6 * 60 * 60 * 1000, attempts: 3, retryDelayMs: 250 };
const NOISE = new Set(('official fragman fragmanı fragmani trailer teaser teaserı klip clip hd full ' +
  'film movie izle altyazılı altyazili türkçe turkce dublaj vizyon 4k').split(' '));

let deps = {
  fetchText: nodeFetchText,
  /* A function that returns the rendered HTML of a URL. Only needed for the
     title -> film id step. */
  render: null,
  now: () => Date.now(),
  log: (l) => console.log('[beyazperde] ' + l)
};
function __setDeps(d) { deps = Object.assign({}, deps, d || {}); }
function __reset() { filmCache.clear(); }

function nodeFetchText(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'user-agent': UA, 'accept-language': 'tr-TR,tr;q=0.9,en;q=0.8', 'accept': 'text/html,application/xhtml+xml' }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) { const e = new Error('http ' + res.statusCode); e.status = res.statusCode; return reject(e); }
        resolve(body);
      });
    });
    req.setTimeout(timeoutMs || 8000, () => req.destroy(new Error('socket timeout')));
    req.on('error', reject);
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function norm(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function titleWords(s) { return norm(s).split(' ').filter((w) => w && !NOISE.has(w)); }
function yearOf(item) {
  const m = /(\d{4})/.exec(String((item && (item.year || item.released || item.releaseDate || item.release_date)) || ''));
  return m ? Number(m[1]) : 0;
}

/* ---------------- parsing ---------------- */

/* Search results, once they are rendered: a film link and, near it, its title
   and year. */
function parseSearch(html) {
  const out = [];
  const s = String(html || '');
  const re = /href="\/filmler\/film-(\d+)\/"[^>]*>([\s\S]{0,160}?)<\/a>/g;
  let m;
  while ((m = re.exec(s))) {
    const after = s.slice(m.index, m.index + 600);
    const text = String(m[2] || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const years = (after.match(/\b(19\d{2}|20\d{2})\b/g) || []).map(Number);
    out.push({ id: m[1], text: text, years: years });
  }
  return out;
}

/* Every candidate the year allows, in page order. The site lists a film under
   its Turkish title (Inception is "Baslangic" there), so a catalogue that
   carries the English name cannot match on the card text alone. These are the
   candidates whose card shows the right year; resolve() confirms them on the
   film page itself. */
function candidatesByYear(html, item) {
  const wantYear = yearOf(item);
  if (!wantYear) return [];
  return parseSearch(html)
    .filter((r) => r.years.indexOf(wantYear) !== -1)
    .slice(0, 3)
    .map((r) => r.id);
}

/* The film page carries schema.org Movie data whose name holds both titles:
   "Avatar: Ates ve Kul - Avatar: Fire and Ash". That is what lets an English
   catalogue name confirm a Turkish page. */
function pageTitles(html) {
  const out = [];
  const s = String(html || '');
  const re = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(s))) {
    let j = null;
    try { j = JSON.parse(m[1]); } catch (e) { continue; }
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(walk);
      if (typeof o.name === 'string') out.push(o.name);
      if (typeof o.alternateName === 'string') out.push(o.alternateName);
      for (const k of Object.keys(o)) if (k !== 'name' && k !== 'alternateName') walk(o[k]);
    };
    walk(j);
  }
  return out;
}

/* Does any of the page's own titles carry the catalogue name? Word-bounded, so
   "Ice" does not confirm "Ice Age". A sequel can still confirm its predecessor
   ("Dune" inside "Dune: Part Two"), which is why the year on the card is
   checked before a candidate reaches this function. */
function confirms(html, item) {
  const want = titleWords(item.name).join(' ');
  if (!want) return false;
  for (const t of pageTitles(html)) {
    if ((' ' + titleWords(t).join(' ') + ' ').indexOf(' ' + want + ' ') !== -1) return true;
  }
  return false;
}

function pickFilm(html, item) {
  const want = titleWords(item.name).join(' ');
  const wantYear = yearOf(item);
  if (!want || !wantYear) return null;
  for (const r of parseSearch(html)) {
    const words = titleWords(r.text).join(' ');
    if (words !== want) continue;
    if (!r.years.length || r.years.indexOf(wantYear) === -1) continue;
    return r.id;
  }
  return null;
}

/* A film page lists its trailers as /filmler/film-<id>/fragman-<videoId>/ with
   a label. The plain trailer wins over a teaser or a clip. */
function parseTrailers(html, filmId) {
  const out = [];
  const s = String(html || '');
  const re = new RegExp('href="/filmler/film-' + filmId + '/fragman-(\\d+)/"[^>]*>([\\s\\S]{0,120}?)<\\/a>', 'g');
  let m;
  while ((m = re.exec(s))) {
    const label = String(m[2] || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    out.push({ videoId: m[1], label: label });
  }
  return out;
}

function pickTrailer(list) {
  if (!list || !list.length) return null;
  const rank = (x) => {
    const l = norm(x.label);
    if (/teaser/.test(l)) return 2;
    if (/klip|clip|sahne|interview|roportaj/.test(l)) return 3;
    return 1;                       /* a plain "Fragman" */
  };
  return list.slice().sort((a, b) => rank(a) - rank(b))[0];
}

/* The trailer page carries the file itself: a plain mp4 on the acsta CDN. */
function parseMp4(html) {
  const m = /https?:\/\/[^"'\s]+\.mp4(?:\?[^"'\s]*)?/i.exec(String(html || ''));
  return m ? m[0] : '';
}

/* ---------------- resolution ---------------- */

const filmCache = new Map();   // "name|year" -> filmId

async function get(url, attempts, delayMs) {
  let last = null;
  for (let i = 0; i < (attempts || DEFAULTS.attempts); i++) {
    try { return await deps.fetchText(url); }
    catch (e) { last = e; if (i < (attempts || DEFAULTS.attempts) - 1) await sleep((delayMs || DEFAULTS.retryDelayMs) * (i + 1)); }
  }
  throw last || new Error('no answer');
}

async function filmIdFor(item, o) {
  const given = String((item && (item.beyazperdeId || item.bpId)) || '').replace(/\D/g, '');
  if (given) return given;
  const key = norm(item && item.name) + '|' + yearOf(item);
  const hit = filmCache.get(key);
  if (hit && deps.now() - hit.ts < o.ttlMs) return hit.id;
  if (!deps.render) return '';
  let html = '';
  try { html = await deps.render(SEARCH(item.name)); } catch (e) { return ''; }
  const id = pickFilm(html, item);
  if (id) filmCache.set(key, { id: id, ts: deps.now() });
  return id || '';
}

/* resolve(item, opts) -> {ok, url, ext:'mp4', title, videoId}
   A plain file: the player takes it as a source, nothing to proxy. */
async function resolve(item, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const started = deps.now();
  const it = item || {};
  if (!titleWords(it.name).length) return { ok: false, reason: 'no-match' };
  let filmId = await filmIdFor(it, o);
  if (!filmId && deps.render) {
    /* The card text did not carry the name (the site lists the Turkish title).
       Take the year-matching candidates and let the film page confirm itself. */
    let html = '';
    try { html = await deps.render(SEARCH(it.name)); } catch (e) { html = ''; }
    for (const id of candidatesByYear(html, it)) {
      let page = '';
      try { page = await get(FILM(id), 1, 100); } catch (e) { continue; }
      if (confirms(page, it)) { filmId = id; break; }
    }
  }
  if (!filmId) { logLine({ status: 'miss', reason: deps.render ? 'no-match' : 'no-id' }); return { ok: false, reason: 'no-match' }; }
  let page = '';
  try { page = await get(FILM(filmId), o.attempts, o.retryDelayMs); }
  catch (e) { logLine({ filmId: filmId, status: 'fail', reason: 'film-page' }); return { ok: false, reason: 'error' }; }
  const pick = pickTrailer(parseTrailers(page, filmId));
  if (!pick) { logLine({ filmId: filmId, status: 'miss', reason: 'no-trailer' }); return { ok: false, reason: 'no-trailer' }; }
  let tpage = '';
  try { tpage = await get(FILM(filmId) + 'fragman-' + pick.videoId + '/', o.attempts, o.retryDelayMs); }
  catch (e) { logLine({ filmId: filmId, videoId: pick.videoId, status: 'fail', reason: 'trailer-page' }); return { ok: false, reason: 'error' }; }
  const url = parseMp4(tpage);
  if (!url) { logLine({ filmId: filmId, videoId: pick.videoId, status: 'fail', reason: 'no-file' }); return { ok: false, reason: 'no-file' }; }
  logLine({ filmId: filmId, videoId: pick.videoId, status: 'ok', ms: deps.now() - started });
  return { ok: true, url: url, ext: 'mp4', title: it.name || '', videoId: pick.videoId, filmId: filmId };
}

function logLine(fields) {
  const parts = [];
  for (const k of ['filmId', 'videoId', 'status', 'reason', 'ms']) {
    if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') parts.push(k + '=' + fields[k]);
  }
  try { deps.log(parts.join(' ')); } catch (e) {}
}

module.exports = {
  resolve,
  _parseSearch: parseSearch,
  _pickFilm: pickFilm,
  _parseTrailers: parseTrailers,
  _pickTrailer: pickTrailer,
  _parseMp4: parseMp4,
  _candidatesByYear: candidatesByYear,
  _confirms: confirms,
  _pageTitles: pageTitles,
  __setDeps,
  __reset
};
