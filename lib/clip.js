'use strict';
/* Nova - the guaranteed trailer.

   When no real trailer resolves from any source, the sheet still plays
   something: thirty seconds of the film itself, from a point that is not the
   opening titles, with the title card over it and the app's own transport.
   This is the branch that can never come back empty, so the button is never a
   dead end.

   It is not a re-encode. The provider stream already plays in #player, so the
   clip is a window on that stream: seek to startAt, stop at endAt, draw the
   card over the first seconds. No ffmpeg, no temp file, nothing to clean up.
*/

const CLIP_SECONDS = 30;

function minutesOf(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v > 600 ? Math.round(v / 60) : Math.round(v);
  const s = String(v).trim();
  const hms = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (hms) return Number(hms[1]) * 60 + Number(hms[2]);
  const n = parseFloat(s.replace(/[^\d.]/g, ''));
  if (!isFinite(n)) return 0;
  return /sec/i.test(s) || n > 600 ? Math.round(n / 60) : Math.round(n);
}

/* A third of the way in is past the studio logos and the opening scene, which
   is where a real trailer would take its footage from anyway. A short film
   gets a smaller offset so the clip still lands inside it. */
function describe(item) {
  const mins = minutesOf(item && (item.runtime || item.duration || item.episode_run_time));
  const total = mins > 0 ? Math.round(mins * 60) : 0;
  let startAt;
  if (total) {
    startAt = Math.round(total * 0.33);
    const latest = Math.max(0, total - CLIP_SECONDS - 15);
    startAt = Math.min(startAt, latest);
    startAt = Math.max(startAt, Math.min(45, latest));
  } else {
    /* No runtime from the provider: ten minutes in is past the titles on
       anything long enough to have them. */
    startAt = 600;
  }
  startAt = Math.max(0, Math.round(startAt));
  return {
    startAt: startAt,
    endAt: startAt + CLIP_SECONDS,
    duration: CLIP_SECONDS,
    total: total,
    card: true,
    cardSeconds: 3.5
  };
}

module.exports = { describe, CLIP_SECONDS, _minutesOf: minutesOf };
