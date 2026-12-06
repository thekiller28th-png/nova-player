'use strict';
/* Nova - Dailymotion trailers, the second source after IMDb.

   Why it exists: IMDb has no video at all for a large part of a Middle-Eastern
   catalogue (5 of 10 Arabic/Turkish titles in my sample). Dailymotion carries
   the JustWatch channel, whose uploads are titled exactly
   "<Film> | movie | <Year> | Official Trailer", which is a title-and-year
   match with almost no way to pick the wrong film.

   Order, and both halves matter:
     1. the JustWatch channel, exact title and exact year;
     2. plain Dailymotion search, exact title and exact year. Without the year
        check it hands back a 1961 Portuguese film for "Reis" and a Filipino
        remake for "Miracle in Cell No. 7" - measured, not hypothetical.

   Transport, as measured by the research agent and re-checked here:
   - the search API and the player metadata endpoint answer an unauthenticated
     plain client;
   - the entry manifest is signed per request (sec/dmTs/dmV1st), so metadata is
     re-requested for every play and no manifest URL is ever cached;
   - variant playlists and segments carry their own signature in the path and
     fetch with no cookies and no referer;
   - the manifest host sends no Access-Control-Allow-Origin, so the renderer
     cannot read it. Everything goes through the loopback proxy below, which
     also rewrites the playlists so hls.js never needs to reach the CDN itself.

   The signed URLs are bearer tokens. They are never logged and never stored.
*/

const https = require('https');
const http = require('http');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const API = 'https://api.dailymotion.com';
const META = (id) => 'https://www.dailymotion.com/player/metadata/video/' + encodeURIComponent(id);

const DEFAULTS = { deadlineMs: 4000, matchTtlMs: 6 * 60 * 60 * 1000, attempts: 3, retryDelayMs: 250 };

/* Words that carry no title: a trailer title is the film plus these. */
const NOISE = new Set(('official trailer trailers teaser teasers hd full movie film 4k uhd hq sd ' +
  'new final international english arabic turkish subtitle subtitles subbed dubbed clip ' +
  'exclusive first look featurette promo').split(' '));

const matchCache = new Map();   // "kind|name|year" -> {videoId, title, source, ts}
let deps = {
  fetchText: nodeFetchText,
  /* Segments are bytes, not text: a TS packet is not valid UTF-8, and decoding
     it as a string corrupts the stream. Playlists come through fetchText. */
  fetchBuffer: nodeFetchBuffer,
  fetchJson: async (url, t) => JSON.parse(await nodeFetchText(url, t)),
  now: () => Date.now(),
  log: (l) => console.log('[dm] ' + l)
};
function __setDeps(d) { deps = Object.assign({}, deps, d || {}); }
function __reset() { matchCache.clear(); if (proxy) { try { proxy.srv.close(); } catch (e) {} proxy = null; } }

function nodeFetchText(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': UA, 'accept': '*/*', 'accept-language': 'en-US,en;q=0.9' } }, (res) => {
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

function nodeFetchBuffer(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': UA, 'accept': '*/*' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode >= 400) { const e = new Error('http ' + res.statusCode); e.status = res.statusCode; return reject(e); }
        resolve(Buffer.concat(chunks));
      });
    });
    req.setTimeout(timeoutMs || 15000, () => req.destroy(new Error('socket timeout')));
    req.on('error', reject);
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------------- matching ---------------- */

function norm(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    /* Letters and digits in any script: an Arabic title has to survive
       normalisation or the whole Arabic half of the catalogue never matches. */
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/* A film title reduced to its words, with the trailer noise removed. */
function titleWords(s) {
  return norm(s).split(' ').filter((w) => w && !NOISE.has(w));
}

function yearOf(item) {
  const raw = item && (item.year || item.released || item.releaseDate || item.release_date);
  const m = /(\d{4})/.exec(String(raw || ''));
  return m ? Number(m[1]) : 0;
}

/* "<Film> | movie | <Year> | Official Trailer" -> parts, or null. */
function parseJustWatchTitle(title) {
  const parts = String(title || '').split('|').map((p) => p.trim());
  if (parts.length < 3) return null;
  const year = /^(\d{4})$/.exec(parts[2]);
  if (!year) return null;
  const kind = norm(parts[1]);
  if (!/^(movie|tv|series|tv series|tv movie)$/.test(kind)) return null;
  const tail = norm(parts.slice(3).join(' '));
  return { film: parts[0], year: Number(year[1]), kind: kind, trailerish: /trailer|teaser/.test(tail) };
}

/* Pass 1: the JustWatch channel. Exact title, exact year, nothing else. */
function pickJustWatch(list, item) {
  const want = titleWords(item.name);
  const wantYear = yearOf(item);
  if (!want.length || !wantYear) return null;
  const hits = [];
  for (const v of list || []) {
    const p = parseJustWatchTitle(v && v.title);
    if (!p || !p.trailerish) continue;
    if (p.year !== wantYear) continue;
    if (titleWords(p.film).join(' ') !== want.join(' ')) continue;
    hits.push(v);
  }
  return hits.length ? hits[0] : null;
}

/* Pass 2: plain search. The title has to be the film's own words and the year
   has to be in the title as a token. A remake from another year, or a
   same-name film from another country, fails one of the two. */
function pickSearch(list, item) {
  const want = titleWords(item.name);
  const wantYear = yearOf(item);
  if (!want.length || !wantYear) return null;
  const hits = [];
  for (const v of list || []) {
    const t = String((v && v.title) || '');
    if (!/\b(trailer|teaser)\b/i.test(t)) continue;
    if (!new RegExp('\\b' + wantYear + '\\b').test(t)) continue;
    const words = titleWords(t.replace(new RegExp('\\b' + wantYear + '\\b', 'g'), ' '));
    /* Strict: once the trailer noise and the year are gone, the words left have
       to be exactly the film's. "Reis ve Kral 2017 Trailer" is not "Reis", and
       an actor name in the title is not worth the risk of the wrong film. */
    if (words.join(' ') !== want.join(' ')) continue;
    hits.push(v);
  }
  return hits.length ? hits[0] : null;
}

/* ---------------- network ---------------- */

async function getJson(url, attempts, delayMs) {
  let last = null;
  for (let i = 0; i < (attempts || 2); i++) {
    try { return await deps.fetchJson(url); }
    catch (e) { last = e; if (i < (attempts || 2) - 1) await sleep((delayMs || 150) * (i + 1)); }
  }
  throw last || new Error('no answer');
}

async function findMatch(item, o) {
  const it = item || {};
  const name = String(it.name || '').trim();
  const year = yearOf(it);
  if (!name || !year) return { ok: false, reason: 'no-match' };
  const key = [it.kind === 'series' ? 'tv' : 'movie', norm(name), year].join('|');
  const hit = matchCache.get(key);
  if (hit && deps.now() - hit.ts < o.matchTtlMs) return Object.assign({ ok: true, cached: true }, hit);

  const q = encodeURIComponent(name + ' ' + year);
  const fields = 'id,title,created_time,duration';

  /* 1. JustWatch's channel, searched only inside that channel. */
  try {
    const jw = await getJson(`${API}/user/justwatch/videos?search=${q}&fields=${fields}&limit=30`, 2, 150);
    const pick = pickJustWatch((jw && jw.list) || [], it);
    if (pick) {
      const out = { videoId: String(pick.id), title: String(pick.title || ''), source: 'justwatch', ts: deps.now() };
      matchCache.set(key, out);
      logLine({ source: 'justwatch', videoId: out.videoId, status: 'ok' });
      return Object.assign({ ok: true }, out);
    }
  } catch (e) { /* fall through to plain search */ }

  /* 2. Plain search, with the year gate. */
  try {
    const pl = await getJson(`${API}/videos?search=${q}&fields=${fields}&limit=40`, 2, 150);
    const pick = pickSearch((pl && pl.list) || [], it);
    if (pick) {
      const out = { videoId: String(pick.id), title: String(pick.title || ''), source: 'search', ts: deps.now() };
      matchCache.set(key, out);
      logLine({ source: 'search', videoId: out.videoId, status: 'ok' });
      return Object.assign({ ok: true }, out);
    }
  } catch (e) { /* nothing */ }

  logLine({ status: 'miss', reason: 'no-match' });
  return { ok: false, reason: 'no-match' };
}

/* The manifest URL, freshly minted every time: it carries a per-request
   timestamp and hash and is never stored. */
async function manifestFor(videoId, o) {
  const j = await getJson(META(videoId), o.attempts, o.retryDelayMs);
  const auto = j && j.qualities && j.qualities.auto && j.qualities.auto[0];
  const url = auto && auto.url;
  if (!url) return '';
  return String(url);
}

/* ---------------- loopback proxy ----------------
   The manifest host sends no Access-Control-Allow-Origin, so the renderer
   cannot read it. Every request goes through here: the master is fetched with
   fresh metadata, and each playlist line is rewritten to a proxy URL, so
   hls.js only ever talks to 127.0.0.1 and never needs the CDN's CORS. */

let proxy = null;
function ensureProxy() {
  if (proxy) return proxy;
  const token = crypto.randomBytes(12).toString('hex');
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (!u.pathname.startsWith('/' + token + '/')) { res.writeHead(403); return res.end('forbidden'); }
    const cors = {
      'access-control-allow-origin': '*',
      'cache-control': 'no-store'
    };
    if (u.pathname === '/' + token + '/m') {
      const src = u.searchParams.get('src') || '';
      if (!/^[A-Za-z0-9]+$/.test(src)) { res.writeHead(400, cors); return res.end('bad src'); }
      manifestFor(src, DEFAULTS).then((url) => fetchPlaylist(url).then((text) => ({ url: url, text: text }))).then((m) => {
        res.writeHead(200, Object.assign({ 'content-type': 'application/vnd.apple.mpegurl' }, cors));
        /* The master's variant URLs are absolute and signed in the path; they
           become proxy URLs here so hls.js never touches the CDN. */
        res.end(rewrite(m.text, m.url, token));
      }).catch((e) => { res.writeHead(502, cors); res.end('manifest ' + (e && e.status || '')); });
      return;
    }
    if (u.pathname === '/' + token + '/p') {
      const raw = u.searchParams.get('u') || '';
      let target = '';
      try { target = Buffer.from(raw, 'base64url').toString('utf8'); } catch (e) { target = ''; }
      if (!/^https:\/\/[^/]*dmcdn\.net\//.test(target)) { res.writeHead(403, cors); return res.end('host'); }
      deps.fetchBuffer(target).then((buf) => {
        const head = buf.slice(0, 7).toString('latin1');
        if (head === '#EXTM3U') {
          res.writeHead(200, Object.assign({ 'content-type': 'application/vnd.apple.mpegurl' }, cors));
          return res.end(rewrite(buf.toString('utf8'), target, token));
        }
        res.writeHead(200, Object.assign({ 'content-type': 'video/mp2t' }, cors));
        res.end(buf);
      }).catch((e) => { res.writeHead(502, cors); res.end('segment ' + (e && e.status || '')); });
      return;
    }
    res.writeHead(404, cors); res.end('not found');
  });
  srv.listen(0, '127.0.0.1');
  proxy = { srv: srv, token: token, port: 0, ready: new Promise((resolve) => { srv.on('listening', () => { proxy.port = srv.address().port; resolve(); }); }) };
  return proxy;
}

function proxyUrl(target, token) {
  return '/' + token + '/p?u=' + Buffer.from(target, 'utf8').toString('base64url');
}

/* Playlist lines are absolute (variants) or relative (segments); both become
   proxy URLs, so nothing below the master is ever fetched by the renderer. */
function rewrite(text, base, token) {
  return String(text).split('\n').map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t[0] === '#') {
      /* EXT-X-KEY / EXT-X-MAP carry a URI attribute that also needs proxying. */
      return line.replace(/URI="([^"]+)"/g, (m, href) => {
        let abs = href;
        try { abs = new URL(href, base).toString(); } catch (e) {}
        return /^https:\/\/[^/]*dmcdn\.net\//.test(abs) ? 'URI="' + proxyUrl(abs, token) + '"' : m;
      });
    }
    let abs = t;
    try { abs = new URL(t, base).toString(); } catch (e) {}
    return /^https:\/\/[^/]*dmcdn\.net\//.test(abs) ? proxyUrl(abs, token) : line;
  }).join('\n');
}

function fetchPlaylist(url) {
  return deps.fetchText(url);
}

/* ---------------- public ---------------- */

function logLine(fields) {
  const parts = [];
  for (const k of ['source', 'videoId', 'status', 'reason', 'ms']) {
    if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') parts.push(k + '=' + fields[k]);
  }
  try { deps.log(parts.join(' ')); } catch (e) {}
}

/* The match only: used by tests and by a caller that wants to know whether a
   Dailymotion trailer exists without starting the proxy. */
async function match(item, opts) {
  return findMatch(item, Object.assign({}, DEFAULTS, opts || {}));
}

/* resolve() -> {ok, url, videoId, title, source} where url is a loopback
   master playlist the renderer can hand straight to hls.js. The manifest
   behind it is minted fresh on every call. */
async function resolve(item, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const started = deps.now();
  const m = await findMatch(item, o);
  if (!m.ok) return m;
  const p = ensureProxy();
  await p.ready;
  /* One metadata request now, so a geo or rights refusal is a clean failure
     here rather than a broken playlist in the player. */
  let url = '';
  try { url = await manifestFor(m.videoId, o); }
  catch (e) { logLine({ videoId: m.videoId, status: 'fail', reason: 'metadata', ms: deps.now() - started }); return { ok: false, reason: 'no-manifest', videoId: m.videoId }; }
  if (!url) return { ok: false, reason: 'no-manifest', videoId: m.videoId };
  logLine({ source: m.source, videoId: m.videoId, status: 'ok', ms: deps.now() - started });
  return {
    ok: true,
    url: 'http://127.0.0.1:' + p.port + '/' + p.token + '/m?src=' + encodeURIComponent(m.videoId),
    videoId: m.videoId,
    title: m.title,
    source: m.source
  };
}

function __proxyInfo() { return proxy ? { port: proxy.port, token: proxy.token } : null; }

module.exports = {
  match,
  resolve,
  // tests
  _parseJustWatchTitle: parseJustWatchTitle,
  _pickJustWatch: pickJustWatch,
  _pickSearch: pickSearch,
  _rewrite: rewrite,
  _norm: norm,
  _titleWords: titleWords,
  __setDeps,
  __reset,
  __proxyInfo
};
