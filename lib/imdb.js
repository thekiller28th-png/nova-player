'use strict';
/* Nova - IMDb trailer source.

   What makes this work without a login, a cookie jar or a proxy:
   - The title page's Next.js payload (__NEXT_DATA__) carries the trailer's own
     playbackURLs, and those are CloudFront signed URLs: Signature, Expires and
     Key-Pair-Id all sit in the query string. Nothing in them is tied to the
     browser that read the page, so a plain GET from the main process fetches
     the same bytes. (A URL with the Signature stripped answers 403 MissingKey,
     which is the only reason this ever looked like a cookie problem.)
   - The media host answers Access-Control-Allow-Origin: * on the master, on
     the variant playlists and on the segments, so hls.js in the renderer plays
     the master URL directly. Only the master carries the signature; the
     variant playlists and segments below it are served unsigned, so hls.js
     resolving them relative to the master (which drops the query) is fine.
   - The signature lasts 24 hours. Past that, or on a 403, the page is read
     again. Nothing here is cached longer than its own signature.

   The signed URL is a bearer token for ~24h: it is never logged, never put in
   an error message, and never sent to the renderer's console. Only the tconst,
   the video id and a status travel in the log.

   Access is automated reading of IMDb's pages against their terms. That is a
   terms question, not a technical one, and it is kept out of this file.
*/

const https = require('https');
const zlib = require('zlib');
const fs = require('fs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TITLE_URL = (t) => 'https://www.imdb.com/title/' + t + '/';
const SUGGEST_URL = (q) => 'https://v3.sg.media-imdb.com/suggestion/x/' + encodeURIComponent(q) + '.json';

const DEFAULTS = {
  deadlineMs: 4000,          // a blocked or slow IMDb must fall through, not hang
  slackMs: 30 * 60 * 1000,   // re-resolve this long before the signature dies
  cacheMax: 80,              // titles kept in memory; a session never needs more
  attempts: 3,               // one throw is a flake, not "no trailer"
  retryDelayMs: 250
};

/* Trailer first, teaser second, anything else last. A title page lists clips
   beside the trailer, and the clip is never what a trailer button wants. */
const TYPE_RANK = { trailer: 0, teaser: 1 };
const MP4_RANK = { DEF_1080P: 5, DEF_720P: 4, DEF_480P: 3, DEF_SD: 2 };

const cache = new Map();      // tconst -> entry
const byName = new Map();     // normalized "name|year" -> tconst

/* Why the last name lookup ended the way it did: 'ok', 'no-match' when the
   endpoint answered and nothing matched, 'unreachable' when every attempt
   threw. The return value cannot carry it without changing every caller, and
   a caller that says "no match" when the network was down is telling the
   viewer something untrue, so the reason rides beside it. */
let lookupReason = '';

let deps = {
  fetchText: nodeFetchText,
  fetchJson: async (url) => JSON.parse(await nodeFetchText(url)),
  now: () => Date.now(),
  log: (line) => console.log('[imdb] ' + line),
  /* Optional: main.js can hand in a reader that loads the title page in a
     hidden BrowserWindow and returns __NEXT_DATA__ text. Used only when the
     plain GET comes back empty or challenged. */
  browserPayload: null
};

function __setDeps(d) { deps = Object.assign({}, deps, d || {}); }
function __reset() { cache.clear(); byName.clear(); lookupReason = ''; }
function __cache() { return cache; }

/* ---------------- the id index, on disk ---------------- */

/* A title resolved once is never resolved again, across restarts. The cold read
   is what the picker pays six seconds for, and the id is the part of it that
   does not change: the year is in the key, so a remake is a different entry.
   Keyed exactly as the in-memory map is keyed, and written through a temp file
   so a kill mid-write cannot leave half an index behind. */
const INDEX_VERSION = 1;
const INDEX_MAX = 5000;
let indexFile = null;
let indexTimer = null;

function saveIndex() {
  if (!indexFile) return false;
  try {
    const entries = Array.from(byName.entries()).slice(-INDEX_MAX);
    const body = JSON.stringify({ v: INDEX_VERSION, at: deps.now(), ids: entries });
    const tmp = indexFile + '.tmp';
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, indexFile);
    return true;
  } catch (e) {
    /* An index that cannot be written costs a lookup, not a run. */
    return false;
  }
}

function saveIndexSoon() {
  if (!indexFile || indexTimer) return;
  indexTimer = setTimeout(() => { indexTimer = null; saveIndex(); }, 400);
  if (indexTimer.unref) indexTimer.unref();
}

/* ---------------- the signed URL store, on disk ---------------- */

/* The page's playback URL is signed and carries its own Expires, so a title
   played once can be played again for a day without reading anything. The file
   holds a bearer URL for its own signature's lifetime and lives in the app's own
   userData next to the id index; it is never logged and never leaves the
   machine. Entries past their expiry are dropped on the way in and on the way
   out. */
const URL_STORE_MAX = 500;
let urlFile = null;
let urlTimer = null;

function urlEntries() {
  const now = deps.now();
  const out = [];
  for (const [tconst, e] of cache.entries()) {
    if (!e || !/^tt\d+$/.test(String(tconst))) continue;
    if (!(e.expiresAt > now)) continue;
    if (!e.hls && !e.mp4) continue;
    out.push([String(tconst), {
      tconst: String(tconst), videoId: e.videoId || '', hls: e.hls || '', mp4: e.mp4 || '',
      ext: e.ext || '', expiresAt: e.expiresAt
    }]);
  }
  return out.slice(-URL_STORE_MAX);
}

function saveUrlStore() {
  if (!urlFile) return false;
  try {
    const body = JSON.stringify({ v: 1, at: deps.now(), urls: urlEntries() });
    const tmp = urlFile + '.tmp';
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, urlFile);
    return true;
  } catch (e) { return false; }
}

function saveUrlSoon() {
  if (!urlFile || urlTimer) return;
  urlTimer = setTimeout(() => { urlTimer = null; saveUrlStore(); }, 400);
  if (urlTimer.unref) urlTimer.unref();
}

/* Returns how many entries were read and are still good. */
function loadUrlStore(file) {
  urlFile = file ? String(file) : null;
  if (!urlFile) return 0;
  let n = 0;
  try {
    const body = JSON.parse(fs.readFileSync(urlFile, 'utf8'));
    const urls = body && Array.isArray(body.urls) ? body.urls : [];
    const now = deps.now();
    for (const pair of urls) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const tconst = String(pair[0] || '');
      const e = pair[1] || {};
      if (!/^tt\d+$/.test(tconst)) continue;
      if (!(Number(e.expiresAt) > now)) continue;
      if (!e.hls && !e.mp4) continue;
      cache.set(tconst, {
        tconst: tconst, videoId: String(e.videoId || ''), hls: String(e.hls || ''),
        mp4: String(e.mp4 || ''), ext: String(e.ext || ''), expiresAt: Number(e.expiresAt)
      });
      n++;
    }
  } catch (e) { n = 0; }
  return n;
}

/* Returns how many ids were read. A missing or damaged file is an empty index,
   never an error: the app resolves the title the slow way and writes again. */
function loadIndex(file) {
  indexFile = file ? String(file) : null;
  if (!indexFile) return 0;
  let n = 0;
  try {
    const body = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    const ids = body && Array.isArray(body.ids) ? body.ids : [];
    for (const pair of ids) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const key = String(pair[0] || '');
      const id = String(pair[1] || '');
      if (!key || !/^tt\d+$/.test(id)) continue;
      byName.set(key, id);
      n++;
    }
  } catch (e) { n = 0; }
  return n;
}

/* ---------------- transport ---------------- */

function nodeFetchText(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'user-agent': UA,
        'accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
        'accept-encoding': 'gzip, deflate'
      }
    }, (res) => {
      const chunks = [];
      let stream = res;
      const enc = String(res.headers['content-encoding'] || '');
      if (/gzip/.test(enc)) stream = res.pipe(zlib.createGunzip());
      else if (/deflate/.test(enc)) stream = res.pipe(zlib.createInflate());
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) {
          const e = new Error('http ' + res.statusCode);
          e.status = res.statusCode;
          e.body = body;
          return reject(e);
        }
        resolve(body);
      });
      stream.on('error', reject);
    });
    req.setTimeout(timeoutMs || 8000, () => req.destroy(new Error('socket timeout')));
    req.on('error', reject);
  });
}

/* ---------------- parsing (pure) ---------------- */

function normName(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractNextData(html) {
  const m = /<script[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(String(html || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

function typeOf(node) {
  const ct = node && node.contentType;
  const v = ct && ((ct.displayName && ct.displayName.value) || ct.text || ct.id || '');
  return normName(v);
}

function videoIdOf(node) {
  const raw = node && (node.id || node.videoId || '');
  const m = /(vi\d+)/.exec(String(raw));
  return m ? m[1] : '';
}

function candidates(pageProps) {
  const out = [];
  const push = (edges) => {
    for (const e of (edges || [])) {
      const n = e && (e.node || e);
      if (n) out.push(n);
    }
  };
  const a = pageProps && pageProps.aboveTheFoldData;
  const m = pageProps && pageProps.mainColumnData;
  push(a && a.primaryVideos && a.primaryVideos.edges);
  push(m && m.videoStrip && m.videoStrip.edges);
  push(m && m.videos && m.videos.edges);
  return out;
}

/* The trailer the button should play: a real Trailer first, a Teaser second.
   A page also lists Clips, Featurettes and Interviews; none of those is a
   trailer, so a title with only clips answers "no trailer" and the sheet keeps
   its browser button instead of playing the wrong two minutes. */
function pickTrailer(pageProps) {
  const ranked = candidates(pageProps)
    .map((n) => ({ node: n, type: typeOf(n), id: videoIdOf(n), urls: (n && n.playbackURLs) || [] }))
    .filter((c) => c.id && c.urls.length && TYPE_RANK[c.type] !== undefined)
    .sort((x, y) => TYPE_RANK[x.type] - TYPE_RANK[y.type]);
  return ranked.length ? ranked[0] : null;
}

function rankMp4(u) {
  const def = String(u.videoDefinition || '').toUpperCase();
  if (MP4_RANK[def]) return MP4_RANK[def];
  const url = String(u.url || '');
  if (/1080/.test(url)) return 4;
  if (/720/.test(url)) return 3;
  return 1;
}

/* hls master for adaptive playback, best mp4 for the one-request fallback. */
function pickPlayback(urls) {
  const list = (urls || []).filter((u) => u && u.url);
  const m3u8 = list.filter((u) => /M3U8/i.test(String(u.videoMimeType || '')) || /\.m3u8(\?|$)/i.test(u.url));
  const mp4 = list.filter((u) => /MP4/i.test(String(u.videoMimeType || '')) || /\.mp4(\?|$)/i.test(u.url));
  const auto = m3u8.find((u) => /AUTO/i.test(String(u.videoDefinition || ''))) || m3u8[0] || null;
  const best = mp4.slice().sort((a, b) => rankMp4(b) - rankMp4(a))[0] || null;
  return { hls: auto ? auto.url : '', mp4: best ? best.url : '' };
}

function expiryOf(url) {
  const m = /[?&]Expires=(\d+)/.exec(String(url || ''));
  return m ? Number(m[1]) * 1000 : 0;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------------- resolution ---------------- */

/* The IMDb id, from IMDb's own suggestion endpoint: no API key, no TMDB call,
   and the year is part of the match so a remake does not win. */
/* A year reaches this from a provider, so it can be 2010, "2010", "2010-07-15"
   or "". Only a real year may narrow a match: a date string read with Number()
   is NaN, which used to be handed on as "no year" and turned an unambiguous
   title into an ambiguous one. */
function yearOf(v) {
  if (v == null) return 0;
  if (typeof v === 'number') return Number.isFinite(v) && v > 1800 && v < 2200 ? Math.floor(v) : 0;
  const m = /(?:18|19|20|21)\d{2}/.exec(String(v));
  const n = m ? Number(m[0]) : 0;
  return n > 1800 && n < 2200 ? n : 0;
}

async function findTconst(name, year, timeoutMs, attempts) {
  const clean = String(name || '').trim();
  /* Nothing was asked: no name to ask about. That is the app's own gap, not a
     statement about the title. */
  if (!clean) { lookupReason = 'no-name'; return null; }
  const key = normName(clean) + '|' + (yearOf(year) || '');
  if (byName.has(key)) { lookupReason = 'ok'; return byName.get(key); }
  let json = null;
  for (let i = 0; i < (attempts || 2); i++) {
    try { json = await deps.fetchJson(SUGGEST_URL(clean), timeoutMs); break; }
    catch (e) { json = null; if (i < 1) await sleep(150); }
  }
  /* Every attempt threw: nothing was asked and answered, so this is not a
     statement about the title. */
  if (!json) { lookupReason = 'unreachable'; return null; }
  const items = (json && json.d) || [];
  const want = normName(clean);
  const y = yearOf(year);
  const matches = [];
  const seenIds = new Set();
  for (const it of items) {
    if (!it || !/^tt\d+$/.test(String(it.id || ''))) continue;
    const qid = String(it.qid || '');
    if (!/^(movie|tvMovie|tvSeries|tvMiniSeries|short|video)$/.test(qid)) continue;
    const name2 = normName(it.l || '');
    if (name2 !== want) continue;
    const id = String(it.id);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const iy = Number(it.y) || 0;
    let score = 2;
    if (y && iy === y) score += 3;
    else if (y && Math.abs(iy - y) === 1) score += 1;
    else if (y && iy) score -= 1;
    if (qid === 'movie') score += 1;
    matches.push({ id: id, score: score });
  }
  if (!matches.length) { lookupReason = 'no-match'; return null; }
  const bestScore = matches.reduce((m, c) => (c.score > m ? c.score : m), 0);
  const top = matches.filter((m) => m.score === bestScore);
  /* One candidate is an answer; two are a guess, and a guess is the one thing
     this must never hand back. Without a year the score can only say "a title
     with this exact name", so the most popular of two is a coin toss - that is
     how a 1984 film ends up with a 2021 film's page, trailer and gallery. Two
     candidates the year cannot separate are the same coin toss. Blank, not
     wrong: a missing number is the trade he asked for. */
  if (top.length > 1) { lookupReason = 'no-match'; return null; }
  const tconst = top[0].id;
  byName.set(key, tconst);
  saveIndexSoon();
  lookupReason = 'ok';
  return tconst;
}

function logLine(fields) {
  /* Only these fields ever reach a log line. No URLs, no query strings. */
  const parts = [];
  for (const k of ['tconst', 'videoId', 'type', 'ms', 'status', 'reason', 'http', 'challenge']) {
    if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') parts.push(k + '=' + fields[k]);
  }
  try { deps.log(parts.join(' ')); } catch (e) {}
}

function trimCache() {
  while (cache.size > DEFAULTS.cacheMax) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

/* The page, tried three times. A single throw or an empty body is a flake: it
   is retried and never cached as a miss. Only a page that answers the same way
   every time becomes a reason code. */
async function readPayload(tconst, timeoutMs, attempts, delayMs, urlFor) {
  const pageUrl = typeof urlFor === 'function' ? urlFor : TITLE_URL;
  const tries = Math.max(1, attempts || DEFAULTS.attempts);
  let last = { reason: 'error' };
  for (let i = 0; i < tries; i++) {
    let html = '';
    try { html = await deps.fetchText(pageUrl(tconst), timeoutMs); }
    catch (e) {
      const st = e && e.status;
      if (st === 404) return { reason: 'not-found' };          // a fact, not a flake
      /* The status and whether it looks like a bot challenge are logged with
         every resolve: a 202 with a short body is a block, a 404 is a real
         miss, and the two must never read the same in the log. */
      last = { reason: (st === 403 || st === 429 || st === 202) ? 'blocked' : 'error',
        http: st || 0, challenge: st === 202 || st === 403 };
      if (i < tries - 1) await sleep((delayMs || DEFAULTS.retryDelayMs) * (i + 1));
      continue;
    }
    let nd = extractNextData(html);
    if (!nd) {
      last = { reason: String(html || '').length < 2000 ? 'blocked' : 'no-payload',
        http: 200, challenge: String(html || '').length < 2000 };
      if (i < tries - 1) await sleep((delayMs || DEFAULTS.retryDelayMs) * (i + 1));
      continue;
    }
    return { nd: nd, html: html };
  }
  /* Every plain attempt failed: the same page in a real Chromium, when main.js
     provides one. This is the path a bot challenge cannot fake. */
  if (deps.browserPayload) {
    try {
      const txt = await deps.browserPayload(pageUrl(tconst), timeoutMs);
      if (txt) {
        let nd = null;
        try { nd = JSON.parse(txt); } catch (e) { nd = null; }
        if (nd) return { nd: nd };
      }
    } catch (e) {}
  }
  return last;
}

async function resolveUncached(item, o, started) {
  const it = item || {};
  let tconst = String(it.tconst || it.imdbId || it.imdb || '').trim();
  if (!/^tt\d+$/.test(tconst)) tconst = '';
  if (!tconst) {
    tconst = await findTconst(it.name || it.title, it.year || it.released || it.release_date, o.deadlineMs, 2);
    if (!tconst) { logLine({ status: 'miss', reason: 'no-match', ms: Date.now() - started }); return { ok: false, reason: 'no-match' }; }
  }
  /* The id is known now, so the URL this app was already given for it can be
     used without reading anything: it is signed for a day and carries its own
     Expires. A provider item carries a name and a year, not an id, so this is
     the check that makes a second play of the same title free. */
  const held = cache.get(tconst);
  if (held && held.expiresAt - deps.now() > o.slackMs && (held.hls || held.mp4)) {
    logLine({ tconst: tconst, videoId: held.videoId, type: held.type, status: 'cached', ms: Date.now() - started });
    return Object.assign({ ok: true, cached: true }, held);
  }
  const payload = await readPayload(tconst, o.deadlineMs, o.attempts, o.retryDelayMs);
  if (!payload.nd) {
    logLine({ tconst: tconst, status: 'fail', reason: payload.reason, http: payload.http, challenge: payload.challenge, ms: Date.now() - started });
    return { ok: false, reason: payload.reason, tconst: tconst };
  }
  const pageProps = payload.nd.props && payload.nd.props.pageProps;
  if (pageProps) pageCache.set(tconst, pageProps);
  const pick = pickTrailer(pageProps);
  if (!pick) {
    logLine({ tconst: tconst, status: 'fail', reason: 'no-trailer', ms: Date.now() - started });
    return { ok: false, reason: 'no-trailer', tconst: tconst };
  }
  const play = pickPlayback(pick.urls);
  const entry = {
    tconst: tconst,
    videoId: pick.id,
    type: pick.type,
    hls: play.hls,
    mp4: play.mp4,
    ext: play.mp4 ? 'mp4' : 'm3u8',
    expiresAt: Math.max(expiryOf(play.hls), expiryOf(play.mp4)) || 0,
    at: deps.now()
  };
  cache.set(tconst, entry);
  saveUrlSoon();
  trimCache();
  logLine({ tconst: tconst, videoId: entry.videoId, type: entry.type, status: 'ok', ms: Date.now() - started });
  return Object.assign({ ok: true }, entry);
}

/* One named video from a title's own page payload, when the page carries it.
   The picker lists every video IMDb states for a title; the page payload only
   carries the newest handful, so an older one answers not-in-page and the
   picker offers that exact video on IMDb rather than playing something else. */
async function resolveVideo(item, videoId) {
  const it = item || {};
  const want = String(videoId || '').trim();
  if (!/^vi\d+$/.test(want)) return { ok: false, reason: 'bad-id' };
  let tconst = String(it.tconst || it.imdbId || '').trim();
  if (!/^tt\d+$/.test(tconst)) tconst = await findTconst(it.name || it.title, it.year || it.released || it.release_date, 4000, 2);
  if (!tconst) return { ok: false, reason: 'no-match' };
  /* The same video, played once, is played again from what was kept: the URL is
     signed for a day and carries its own Expires, so nothing needs reading. */
  const held = cache.get(tconst);
  if (held && held.videoId === want && held.expiresAt - deps.now() > DEFAULTS.slackMs && (held.hls || held.mp4)) {
    logLine({ tconst: tconst, videoId: want, status: 'cached', ms: 0 });
    return Object.assign({ ok: true, cached: true, url: held.mp4 || held.hls, ext: held.ext || (held.mp4 ? 'mp4' : 'm3u8') }, held);
  }
  const payload = await readPayload(tconst, 4000, 3, 250);
  if (!payload.nd) return { ok: false, reason: payload.reason || 'no-page', tconst };
  const node = candidates(payload.nd.props && payload.nd.props.pageProps).find((n) => videoIdOf(n) === want);
  if (!node) return { ok: false, reason: 'not-in-page', tconst };
  const play = pickPlayback(node.playbackURLs || []);
  if (!play.mp4 && !play.hls) return { ok: false, reason: 'no-url', tconst };
  const entry = {
    tconst: tconst, videoId: want, hls: play.hls, mp4: play.mp4,
    ext: play.mp4 ? 'mp4' : 'm3u8',
    expiresAt: Math.max(expiryOf(play.hls), expiryOf(play.mp4)) || 0
  };
  cache.set(tconst, entry);
  saveUrlSoon();
  return Object.assign({ ok: true, url: play.mp4 || play.hls, type: typeOf(node) }, entry);
}

/* The page payload that produced a trailer, kept for this session. The picker
   asks the same page for its video list, and a second read of a page this app
   has just read is ten seconds of nothing on screen: so the payload the trailer
   chain already parsed is handed over instead. Session-scoped on purpose - a
   page payload is a megabyte and the cache on disk is for trailers, not this. */
const pageCache = new Map();

/* The videogallery page carries the first fifty videos and the cursor the
   paging endpoint needs. The title page's twelve-item strip is not used for the
   picker at all: it is a different, smaller list, and page one of the gallery
   cannot be asked for from the pagination endpoint (its `after` is ID!). */
const galleryCache = new Map();
const GALLERY_URL = (t) => TITLE_URL(t) + 'videogallery/';

const galleryPending = new Map();

async function galleryPropsFor(tconst, opts) {
  const id = String(tconst || '').trim();
  if (!/^tt\d+$/.test(id)) return null;
  if (galleryCache.has(id)) return galleryCache.get(id);
  /* A read already in flight is joined, not repeated: the page is warmed while
     the trailer plays, and the picker opening a second later must wait on that
     read rather than start another one. */
  if (galleryPending.has(id)) return galleryPending.get(id);
  const o = opts || {};
  const job = (async () => {
    try {
      const payload = await readPayload(id, o.deadlineMs || 9000, o.attempts || 1, o.retryDelayMs || 250, GALLERY_URL);
      const pp = payload.nd ? ((payload.nd.props && payload.nd.props.pageProps) || null) : null;
      if (pp) galleryCache.set(id, pp);
      return pp;
    } finally { galleryPending.delete(id); }
  })();
  galleryPending.set(id, job);
  return job;
}

/* Whatever the trailer chain already read for this title, without a read of
   its own. The picker uses it for the season count when the gallery page does
   not state one. */
function cachedGalleryProps(tconst) {
  return galleryCache.get(String(tconst || '').trim()) || null;
}

function cachedTitleProps(tconst) {
  return pageCache.get(String(tconst || '').trim()) || null;
}

async function pagePropsFor(tconst, opts) {
  const id = String(tconst || '').trim();
  if (!/^tt\d+$/.test(id)) return null;
  if (pageCache.has(id)) return pageCache.get(id);
  const o = opts || {};
  const payload = await readPayload(id, o.deadlineMs || 6000, o.attempts || 3, o.retryDelayMs || 250);
  if (!payload.nd) return null;
  const pp = (payload.nd.props && payload.nd.props.pageProps) || null;
  if (pp) pageCache.set(id, pp);
  return pp;
}

function withDeadline(promise, ms) {
  let timer = null;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), Math.max(250, ms));
  });
  return Promise.race([promise, deadline]).then((r) => { clearTimeout(timer); return r; });
}

/* resolve({kind, name, year|released, tconst?}, {deadlineMs}) ->
   {ok:true, tconst, videoId, type, hls, mp4, expiresAt, cached}
   {ok:false, reason: 'no-match'|'blocked'|'no-payload'|'no-trailer'|'timeout'|'not-found'|'error'} */
async function resolve(item, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const started = deps.now();
  const it = item || {};
  const known = String(it.tconst || it.imdbId || it.imdb || '').trim();
  const hit = /^tt\d+$/.test(known) ? cache.get(known) : null;
  if (hit && hit.expiresAt && hit.expiresAt - deps.now() > o.slackMs && (hit.hls || hit.mp4)) {
    logLine({ tconst: hit.tconst, videoId: hit.videoId, status: 'cached', ms: 0 });
    return Object.assign({ ok: true, cached: true }, hit);
  }
  const r = await withDeadline(resolveUncached(it, o, started), o.deadlineMs);
  if (!r || !r.ok) {
    /* A stale entry is better than nothing when the page cannot be read. */
    if (hit && (hit.hls || hit.mp4)) return Object.assign({ ok: true, cached: true, stale: true }, hit);
    return r || { ok: false, reason: 'error' };
  }
  return r;
}

/* Called by the player when the media host answers 403 or the signature is
   past: drop the entry and read the page once more. */
async function refresh(item, opts) {
  const t = String((item && (item.tconst || item.imdbId)) || '').trim();
  if (t) cache.delete(t);
  return resolve(item, opts);
}

function invalidate(tconst) { if (tconst) { cache.delete(String(tconst)); saveUrlSoon(); } }

module.exports = {
  resolve,
  resolveVideo,
  pagePropsFor,
  galleryPropsFor,
  cachedGalleryProps,
  cachedTitleProps,
  refresh,
  invalidate,
  findTconst,
  /* 'ok' | 'no-match' | 'unreachable', for the last findTconst call. */
  lookupReason: () => lookupReason,
  // exposed for the tests
  _extractNextData: extractNextData,
  _pickTrailer: pickTrailer,
  _pickPlayback: pickPlayback,
  _expiryOf: expiryOf,
  _normName: normName,
  _yearOf: yearOf,
  _logLine: logLine,
  /* The id index: one file, loaded at startup, written when a title resolves. */
  loadIndex,
  saveIndex,
  /* The signed playback URL store: one file, loaded at startup, written when a
     title's URL is read or dropped. */
  loadUrlStore,
  saveUrlStore,
  __setDeps,
  __reset,
  __cache
};
