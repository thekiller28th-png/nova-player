'use strict';
/* What the trailer picker says about what it is holding.

   Run with:  node test/picker-panel.test.js

   Two statements the panel got wrong, both of them claims about the app's own
   state rather than about the title:
     - a film's own trailer list was headed "Series", because the gallery calls
       its first group 'series' whatever the item is. Only a series has a
       show-level list and seasons; a film's group is its trailers.
     - a read that had stopped with nothing to show still said "Still looking",
       which describes a walk that is not running. A stopped read says the list
       could not be read and offers the two ways forward.

   The markup here is the panel's own: the real renderer file is run in a
   sandbox with the smallest DOM that lets paintPicker() write it. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const ROOT = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'renderer/js/player.js'), 'utf8');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pickerEl = { hidden: false, innerHTML: '' };
const hostEl = { id: 'player' };
const $ = (sel) => (sel === '#pl-picker' ? pickerEl : (sel === '#player' ? hostEl : null));
const sandbox = {
  window: { API: {} },
  UI: { $, $$: () => [], esc, fmtDur: (n) => String(n), ICONS: { close: '<svg/>' }, App: {} },
  console: { log() {}, info() {}, warn() {}, error() {} },
  Map, Promise, Date, setTimeout, clearTimeout
};
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const P = sandbox.window.Player;
check('the renderer file exposes the player', !!P && typeof P.paintPicker === 'function');

function paint(state) {
  P.item = state.item || null;
  P.picker = state.gallery || null;
  P.pickerFail = state.fail || null;
  P.pickerMore = !!state.more;
  pickerEl.innerHTML = '';
  P.paintPicker();
  return pickerEl.innerHTML;
}
const heads = (html) => Array.from(html.matchAll(/class="pk-head"><b>([^<]*)<\/b>/g)).map((m) => m[1]);
const states = (html) => Array.from(html.matchAll(/class="pk-state[^"]*">([^<]*)</g)).map((m) => m[1]);
const rows = (html) => (html.match(/class="pk-row"/g) || []).length;
const count = (html, needle) => html.split(needle).length - 1;

const vid = (id, name) => ({ videoId: id, kindLabel: 'Trailer', name, seconds: 148 });
const film = { kind: 'movie', name: 'Inception', year: 2010 };
const series = { kind: 'series', name: 'Breaking Bad', year: 2008 };
const gallery = (over) => Object.assign({
  ok: true, more: false, totals: { complete: true }, picker: { extrasCount: 0 },
  order: [{ group: 'series', items: [vid('v1', 'Official Trailer')], extras: [], hidden: 0 }]
}, over || {});

/* ------------------------------------------------------ a film's headers -- */

const filmHtml = paint({ item: film, gallery: gallery() });
check('a film does not get a group header under its own title', heads(filmHtml).length === 0, heads(filmHtml).join(' / '));
check('a film\'s panel never says "Series"', count(filmHtml, 'Series') === 0);
check('a film\'s panel never says "Season"', count(filmHtml, 'Season') === 0);
check('the count is folded into the panel title', count(filmHtml, 'Trailers \u00b7 1 video') === 1,
  (filmHtml.match(/<span class="pk-title">[^<]*<\/span>/) || [''])[0]);
check('the film\'s trailer is still a row', rows(filmHtml) === 1);

const filmTwo = paint({ item: film, gallery: gallery({
  order: [{ group: 'series', items: [vid('v1', 'Trailer'), vid('v2', 'Teaser')], extras: [], hidden: 0 }]
}) });
check('two trailers on a film are both rows', rows(filmTwo) === 2);
check('and the title counts both', count(filmTwo, 'Trailers \u00b7 2 videos') === 1,
  (filmTwo.match(/<span class="pk-title">[^<]*<\/span>/) || [''])[0]);

/* ---------------------------------------------------- a series' headers -- */

const seriesHtml = paint({ item: series, gallery: gallery({
  order: [
    { group: 'series', items: [vid('v1', 'Series Trailer')], extras: [], hidden: 0 },
    { group: 1, state: 'has', items: [vid('v2', 'Season 1 Trailer')], extras: [], hidden: 0 },
    { group: 2, state: 'none', items: [], extras: [], hidden: 0 }
  ]
}) });
check('a series keeps the show-level header', heads(seriesHtml)[0] === 'Series', heads(seriesHtml).join(' / '));
check('a series keeps its season headers', heads(seriesHtml)[1] === 'Season 1' && heads(seriesHtml)[2] === 'Season 2',
  heads(seriesHtml).join(' / '));
check('a series with no trailers in a season still says so', states(seriesHtml).indexOf('No trailers') !== -1,
  states(seriesHtml).join(' / '));

/* A series the source gave no per-video season data for: no season rows, one
   line saying why. */
const noSeasons = paint({ item: series, gallery: gallery({
  seasonsUnavailable: true,
  order: [{ group: 'series', items: [vid('v1', 'Series Trailer')], extras: [], hidden: 0 }]
}) });
check('a series with no per-season data keeps its show-level rows', heads(noSeasons).join(' / ') === 'Series' && rows(noSeasons) === 1,
  heads(noSeasons).join(' / '));
check('and says once that per-season lists were not available',
  count(noSeasons, 'Per-season lists were not available for this title') === 1);
check('and shows no season header at all', count(noSeasons, 'Season ') === 0);

/* ------------------------------------------- a read that has stopped ----- */

/* The gallery walked once and will not walk again: no more pages, and the
   answer never claimed to be complete. Nothing to show. This is the case the
   panel used to draw as "Still looking". */
const stoppedHtml = paint({ item: film, gallery: gallery({
  more: false, totals: { complete: false }, order: [{ group: 'series', items: [], extras: [], hidden: 0 }]
}) });
check('a stopped read with no rows says the list could not be read',
  states(stoppedHtml).indexOf('The list could not be read') !== -1, states(stoppedHtml).join(' / '));
check('a stopped read never says it is still looking', count(stoppedHtml, 'Still looking') === 0);
check('a stopped read still offers Try again', count(stoppedHtml, 'id="pk-again"') === 1);
check('a stopped read still offers Open on IMDb', count(stoppedHtml, 'id="pk-imdb"') === 1);

/* A read that came back with a reason, and no gallery answer at all. */
const noAnswer = paint({ item: film, gallery: null, fail: 'unreachable' });
check('a read that never reached IMDb says so', count(noAnswer, 'Could not reach IMDb') === 1);
check('a read that never reached IMDb offers both ways on',
  count(noAnswer, 'id="pk-again"') === 1 && count(noAnswer, 'id="pk-imdb"') === 1);
check('a read that never reached IMDb does not say it is looking', count(noAnswer, 'Still looking') === 0);

/* A partial list keeps its rows and says underneath that it is not the whole list. */
const partial = paint({ item: film, gallery: gallery({
  more: false, totals: { complete: false }, order: [{ group: 'series', items: [vid('v1', 'Official Trailer')], extras: [], hidden: 0 }]
}), fail: 'partial' });
check('a partial read keeps the rows it did get', rows(partial) === 1);
check('a partial read says underneath that it could not be read', count(partial, 'The list could not be read') === 1);
check('a partial read does not say it is looking', count(partial, 'Still looking') === 0);

/* A series whose list has rows but whose seasons were never read: the sentence
   belongs in the foot once, not six times down the column. */
const seriesStopped = paint({ item: series, gallery: gallery({
  more: false, totals: { complete: false },
  order: [
    { group: 'series', items: [vid('v1', 'Series Trailer')], extras: [], hidden: 0 },
    { group: 1, state: 'unknown', items: [], extras: [], hidden: 0 },
    { group: 2, state: 'unknown', items: [], extras: [], hidden: 0 }
  ]
}) });
check('a season that was never read says so plainly', states(seriesStopped)[0] === 'Not read' && states(seriesStopped)[1] === 'Not read',
  states(seriesStopped).join(' / '));
check('the stopped sentence is said once, in the foot', count(seriesStopped, 'The list could not be read') === 1);
check('and the two ways on are there', count(seriesStopped, 'id="pk-again"') === 1 && count(seriesStopped, 'id="pk-imdb"') === 1);

/* ------------------------------------------ a read that is still running -- */

const running = paint({ item: film, gallery: gallery({
  more: true, totals: { complete: false }, order: [{ group: 'series', items: [], extras: [], hidden: 0 }]
}) });
check('a walk that is still running says it is still looking', states(running).indexOf('Still looking') !== -1,
  states(running).join(' / '));
check('a running walk does not say the list could not be read', count(running, 'could not be read') === 0);
check('a running walk offers Try again but not IMDb yet', count(running, 'id="pk-again"') === 1 && count(running, 'id="pk-imdb"') === 0);

/* ------------------------------------------------------- nothing at all -- */

const empty = paint({ item: film, gallery: gallery({
  totals: { complete: true }, order: [{ group: 'series', items: [], extras: [], hidden: 0 }]
}) });
check('a source that stated there are no trailers says No trailers', states(empty).indexOf('No trailers') !== -1,
  states(empty).join(' / '));
check('a finished list with nothing in it offers no retry', count(empty, 'pk-again') === 0);
check('a finished list with nothing in it never says it is looking', count(empty, 'looking') === 0);

/* ------------------------------------------------------------- report --- */

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
