'use strict';
/* Learned skip points, per series.

   Nothing here is guessed: a point exists only because the user marked it on a
   real episode. The store keeps, per series, the intro start and end, the
   credits window, and the episode length each was learned on. If a later
   episode runs longer or shorter than the length the end was learned on, the
   start is kept and the end is treated as unknown, so we never cut into the
   cold open on a padded episode.

   Shape:
   { seriesId: { intro: {start, end, len}, credits: {start, end, len}, episodes: { "<s:e>": {intro:{...}} } } }
*/

const TOLERANCE_SECONDS = 4;

function normPoint(p) {
  if (!p) return null;
  const start = Number(p.start), end = Number(p.end);
  if (!Number.isFinite(start) || start < 0) return null;
  if (!Number.isFinite(end) || end <= start) return null;
  const len = Number(p.len);
  return { start: Math.round(start), end: Math.round(end), len: Number.isFinite(len) && len > 0 ? Math.round(len) : null };
}

/* Record a learned point for a series (or for one episode when episodeKey is given). */
function learn(store, seriesId, kind, point, episodeKey) {
  if (!seriesId || !kind || (kind !== 'intro' && kind !== 'credits')) return store;
  const clean = normPoint(point);
  if (!clean) return store;
  const s = store || {};
  const entry = s[seriesId] || (s[seriesId] = {});
  if (episodeKey) {
    entry.episodes = entry.episodes || {};
    const ep = entry.episodes[episodeKey] || (entry.episodes[episodeKey] = {});
    ep[kind] = clean;
  } else {
    entry[kind] = clean;
  }
  return s;
}

/* What to offer for this episode: the episode override wins, then the series
   value if the episode length still agrees with the one it was learned on. */
function resolve(store, seriesId, kind, episodeLength, episodeKey) {
  const entry = store && store[seriesId];
  if (!entry) return null;
  if (episodeKey && entry.episodes && entry.episodes[episodeKey] && entry.episodes[episodeKey][kind]) {
    return Object.assign({ source: 'episode' }, entry.episodes[episodeKey][kind]);
  }
  const p = entry[kind];
  if (!p) return null;
  const len = Number(episodeLength);
  if (p.len && Number.isFinite(len) && len > 0 && Math.abs(len - p.len) > TOLERANCE_SECONDS) {
    // runtime drifted: keep the start, drop the end until it is re-learned
    return { start: p.start, end: null, len: p.len, source: 'series-drifted' };
  }
  return Object.assign({ source: 'series' }, p);
}

/* Credits appear inside the last N seconds, where N was learned. */
function creditsWindow(store, seriesId, episodeLength, episodeKey) {
  const p = resolve(store, seriesId, 'credits', episodeLength, episodeKey);
  if (!p) return null;
  if (p.end != null && p.start != null) {
    const len = Number(episodeLength);
    const tail = Number.isFinite(len) && len > 0 ? Math.max(0, len - p.start) : null;
    return { start: p.start, tail, source: p.source };
  }
  const len = Number(episodeLength);
  if (p.len && Number.isFinite(len) && len > 0) return { start: Math.max(0, len - (p.len - p.start)), tail: p.len - p.start, source: p.source };
  return null;
}

module.exports = { learn, resolve, creditsWindow, TOLERANCE_SECONDS };
