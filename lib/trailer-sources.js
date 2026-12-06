'use strict';
/* Nova - the trailer chain.

   One entry point for the sheet: resolveAny(item) always answers with something
   playable, and every source returns the same shape, so adding a source is a
   small file and nothing downstream changes.

   A source is:
     { name: 'imdb', resolve(item, opts) -> {ok, url, ext, title?, videoId?} }
   A source that cannot answer returns {ok:false, reason}. It never throws: the
   chain treats a throw as a miss and moves on.

   The order is the order of the list. The last step is not a source: it is the
   film's own thirty seconds, which cannot fail, so the button is never a dead
   end.

   One deadline covers the whole chain, not one per source: four seconds total,
   which is what the sheet can afford before it must show something.
*/

const imdb = require('./imdb');
const beyazperde = require('./beyazperde');
const dm = require('./dm');
const archive = require('./archive');
const clip = require('./clip');
const { isNotATrailer } = require('./trailer-title');

const DEADLINE_MS = 4000;
const MIN_SLICE_MS = 250;

const sources = [];

function register(src) {
  if (src && src.name && typeof src.resolve === 'function') sources.push(src);
  return src;
}
function __clearSources() { sources.length = 0; }
function __sources() { return sources.slice(); }

function withDeadline(promise, ms) {
  let timer = null;
  const d = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), Math.max(MIN_SLICE_MS, ms));
  });
  return Promise.race([Promise.resolve(promise).catch((e) => ({ ok: false, reason: 'error', detail: String((e && e.message) || e) })), d])
    .then((r) => { clearTimeout(timer); return r; });
}

function norm(r) {
  if (!r || !r.ok || !r.url) return null;
  /* The source found a video, and its own name says it is not a trailer: an
     interview, a featurette, a recap. Refuse it here, in the one funnel every
     source passes through, so the chain moves on and a title with nothing but
     those answers "no trailer" rather than playing the best of the rest. A
     source whose title is the FILM's (archive.org) sets titleIsFilm and is
     never tested: a film may legitimately be called The Interview. */
  if (!r.titleIsFilm && isNotATrailer(r.title)) return null;
  return {
    ok: true,
    url: String(r.url),
    ext: r.ext || (/\.m3u8(\?|$)/i.test(r.url) ? 'm3u8' : 'mp4'),
    title: r.title || '',
    videoId: r.videoId || '',
    source: r.source || '',
    /* Carried through so the sheet can show the IMDb number that came with the
       same page read as the trailer. Absent for every source but IMDb. */
    tconst: r.tconst || '',
    rating: typeof r.rating === 'number' ? r.rating : null,
    ratingVotes: typeof r.ratingVotes === 'number' ? r.ratingVotes : null
  };
}

async function resolveAny(item, opts) {
  const o = Object.assign({ deadlineMs: DEADLINE_MS }, opts || {});
  const started = Date.now();
  /* A source can know which title it is looking at even when it has no video to
     play. That tconst is carried to the clip answer, because it is the same
     film either way and the picker and the browser offer both need it. */
  let hint = '';
  for (const src of sources) {
    const left = o.deadlineMs - (Date.now() - started);
    if (left < MIN_SLICE_MS) break;
    const r = await withDeadline(src.resolve(item, Object.assign({}, o, { deadlineMs: left })), left);
    const hit = norm(r);
    if (hit) return Object.assign(hit, { source: hit.source || src.name });
    if (r && r.tconst) hint = String(r.tconst);
    logLine(src.name, r && r.reason, Date.now() - started);
  }
  /* Nothing real resolved. The film's own window used to be the answer here,
     and that is exactly what he got when he pressed Trailer: the film, from a
     random point, labelled Preview. A Trailer press either plays a trailer or
     says there is none, so this is a miss that still carries the tconst the
     browser offer needs. */
  return { ok: false, source: 'none', url: '', ext: '', title: (item && item.name) || '',
    tconst: hint || String((item && (item.tconst || item.imdbId)) || ''), reason: 'no-trailer' };
}

function logLine(source, reason, ms) {
  try { console.log('[trailer] ' + source + ' miss' + (reason ? ' ' + reason : '') + ' ' + ms + 'ms'); } catch (e) {}
}

/* The two real sources, in the measured order. IMDb first: it is the only one
   that yields full-resolution files with a real trailer behind the button.
   Dailymotion second: it covers the titles IMDb has no video for at all. */
register({
  name: 'imdb',
  resolve: async (item, opts) => {
    const r = await imdb.resolve(item, { deadlineMs: opts.deadlineMs });
    if (!r || !r.ok) return r || { ok: false, reason: 'error' };
    const url = r.hls || r.mp4;
    return { ok: true, url: url, ext: r.hls ? 'm3u8' : 'mp4', title: r.title || '', videoId: r.videoId || '', source: 'imdb',
      tconst: r.tconst || '', rating: r.rating, ratingVotes: r.ratingVotes };
  }
});

/* Beyazperde: a plain mp4 on its own CDN, no session, no signature, no expiry
   and CORS open, so the player takes the URL directly. It only needs the
   Chromium reader for the title -> film id step, which the IMDb path already
   brings along. */
register({
  name: 'beyazperde',
  resolve: async (item, opts) => {
    const r = await beyazperde.resolve(item, { deadlineMs: opts.deadlineMs, render: opts.render });
    if (!r || !r.ok) return r || { ok: false, reason: 'error' };
    return { ok: true, url: r.url, ext: 'mp4', title: r.title || '', videoId: r.videoId || '', source: 'beyazperde' };
  }
});

register({
  name: 'dailymotion',
  resolve: async (item, opts) => {
    const r = await dm.resolve(item, { deadlineMs: opts.deadlineMs });
    if (!r || !r.ok) return r || { ok: false, reason: 'error' };
    return { ok: true, url: r.url, ext: 'm3u8', title: r.title || '', videoId: r.videoId || '', source: 'dailymotion' };
  }
});

/* Archive.org: the long shot, ahead of the cut. Strict title and year, a plain
   mp4, CORS open. It is in the chain because a miss costs almost nothing. */
register({
  name: 'archive',
  resolve: async (item, opts) => {
    const r = await archive.resolve(item, { deadlineMs: opts.deadlineMs });
    if (!r || !r.ok) return r || { ok: false, reason: 'error' };
    return { ok: true, url: r.url, ext: 'mp4', title: r.title || '', source: 'archive', titleIsFilm: true };
  }
});

module.exports = {
  resolveAny,
  isNotATrailer,
  register,
  sources: __sources,
  __clearSources,
  __withDeadline: withDeadline,
  DEADLINE_MS
};
