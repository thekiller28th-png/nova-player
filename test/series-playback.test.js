'use strict';
/* A series must play from what the panel actually sends.

   Run with:  node test/series-playback.test.js

   Matlock failed twice while the films beside it played, and every measurement
   behind those two fixes was taken against the fake catalogue in this repo. A
   mock cannot produce the shapes a real panel produces, so this file pins the
   real ones down instead:
     - episodes grouped by season, with the season number taken from the key
       and never from the position (a show whose first season is 2 has no
       season 1 to fall back to)
     - a container_extension per episode that is not always mp4
     - an episode row with no id, which must be dropped rather than requested
       as "undefined"
     - a direct_source, which is the address that plays when the panel sends one
     - a show whose info arrives as an empty array
   And the plumbing that carried none of it: the episode row that passed the
   show's NAME where a series_id belongs, which made every episode opened from
   the list ask for .mp4 and spend a call on a show that does not exist.

   The behaviour runs against the real files in a sandbox; the wiring is checked
   as source invariants, because the guarantee is that the container cannot be
   lost between the row and the address. */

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
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const apiSrc = read('renderer/js/api.js');
const views = read('renderer/js/views.js');
const app = read('renderer/js/app.js');
const player = read('renderer/js/player.js');
const main = read('main.js');
const ItemShape = require(path.join(ROOT, 'lib/item-shape.js'));
const { Xtream } = require(path.join(ROOT, 'lib/xtream.js'));
const StreamError = require(path.join(ROOT, 'lib/stream-error.js'));

function countIn(src, needle) { return src.split(needle).length - 1; }

/* --------------------------------------------------- the panel's own shapes -- */

/* What a real panel sends for a show, in the shapes the mock never had: two
   seasons numbered 2 and 3, one episode in mkv, one in m3u8, one with no id,
   one hosted somewhere else, an episode with no title, and an `info` that
   arrived as an empty array. */
const PANEL = {
  seasons: [{ season_number: 2, name: 'Season 2' }, { season_number: 3, name: 'Season 3' }],
  info: [],
  episodes: {
    '2': [
      { id: '9001', episode_num: 1, title: 'The Return', container_extension: 'mkv', season: '2', direct_source: '', info: { plot: 'p', duration: '00:45:00', rating: '8.1', movie_image: '' } },
      { id: '9002', episode_num: 2, container_extension: 'm3u8', season: 2, info: [] },
      { episode_num: 3, title: 'No id at all', container_extension: 'mp4' },
      { id: '9004', episode_num: 4, title: 'Elsewhere', container_extension: 'mp4', direct_source: 'http://cdn.example/media/9004.mp4' }
    ],
    '3': [
      { id: 9005, episode_num: 1, title: 'Third', container_extension: '.MKV' }
    ]
  }
};

const sandbox = { window: { nova: { seriesInfo: async () => PANEL } }, ItemShape: ItemShape };
sandbox.self = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(apiSrc, sandbox);
const API = sandbox.window.API;

(async () => {
  const info = await API.seriesInfo('320');
  const s = info.seasons || [];

  check('a season number comes from the key, not from its position',
    s.length === 2 && s[0].number === 2 && s[1].number === 3,
    JSON.stringify(s.map((x) => x.number)));
  check('a show with no season 1 is not given one', !s.some((x) => x.number === 1));
  check('seasons come back in ascending order', s.length === 2 && s[0].number < s[1].number);

  const season2 = s[0] || { episodes: [] };
  const ids = season2.episodes.map((e) => e.id);
  check('an episode with no id is dropped, not requested as undefined',
    ids.indexOf('undefined') < 0 && ids.length === 3, ids.join(','));
  check('the panel\'s own episode ids are carried through',
    ids[0] === '9001' && ids[1] === '9002' && ids[2] === '9004', ids.join(','));
  check('a numeric episode id becomes the same string', (s[1] && s[1].episodes[0] && s[1].episodes[0].id) === '9005');

  const mkv = season2.episodes[0] || {};
  check('an mkv episode keeps its own container', mkv.ext === 'mkv', String(mkv.ext));
  check('an m3u8 episode keeps its own container', (season2.episodes[1] || {}).ext === 'm3u8', String((season2.episodes[1] || {}).ext));
  check('a container stated as .MKV is normalised to one extension',
    (s[1] && s[1].episodes[0] && s[1].episodes[0].ext) === 'mkv', String(s[1] && s[1].episodes[0] && s[1].episodes[0].ext));
  check('an episode with no title still has a name',
    (season2.episodes[1] || {}).name === 'Episode 2', String((season2.episodes[1] || {}).name));
  check('a direct_source is kept as the address that plays',
    (season2.episodes[2] || {}).direct === 'http://cdn.example/media/9004.mp4', String((season2.episodes[2] || {}).direct));
  check('an empty direct_source is not treated as an address',
    mkv.direct === '', JSON.stringify(mkv.direct));
  check('an info that arrived as an array does not become a field read',
    info.name === 'Untitled', String(info.name));
  check('episodes are ordered by their own number',
    season2.episodes.map((e) => e.num).join(',') === '1,2,4', season2.episodes.map((e) => e.num).join(','));

  /* ------------------------------------------------ the address that is built -- */

  const xt = new Xtream('http://panel.example:80', 'user', 'pass');
  check('an episode is served from /series/<user>/<pass>/<id>.<ext>',
    xt.streamUrl('episode', '9001', 'mkv').endsWith('/series/user/pass/9001.mkv'), xt.streamUrl('episode', '9001', 'mkv'));
  check('the container is the one the panel named, not a default',
    xt.streamUrl('episode', '9002', 'm3u8').endsWith('/series/user/pass/9002.m3u8'));
  check('a container written with a dot does not produce two dots',
    xt.streamUrl('episode', '9005', '.MKV').endsWith('/series/user/pass/9005.mkv'), xt.streamUrl('episode', '9005', '.MKV'));
  check('a film is served from /movie/',
    xt.streamUrl('movie', '77', 'mp4').endsWith('/movie/user/pass/77.mp4'));
  check('a live channel defaults to m3u8 when the panel names nothing',
    xt.streamUrl('live', '5').endsWith('/live/user/pass/5.m3u8'));

  let threw = '';
  try { xt.streamUrl('episode', '', 'mkv'); } catch (e) { threw = e.message; }
  check('an episode with no id is refused, not built as a 404', /stream id/i.test(threw), threw);
  let threw2 = '';
  try { xt.streamUrl('episode', 'undefined', 'mp4'); } catch (e) { threw2 = e.message; }
  check('the string "undefined" is never put in an address', /stream id/i.test(threw2), threw2);

  /* --------------------------------------- a container this player cannot open -- */

  check('mkv is named when the bytes were refused', StreamError.containerOutcome('format', 'mkv', 200) === 'mkv');
  check('avi is named too', StreamError.containerOutcome('refused', 'avi', 0) === 'avi');
  check('mp4 is never blamed for a decode failure', StreamError.containerOutcome('format', 'mp4', 200) === '');
  check('a network failure is not called a container problem',
    StreamError.containerOutcome('unreachable', 'mkv', 0) === '');
  check('a 404 stays gone, whatever the container', StreamError.containerOutcome('format', 'mkv', 404) === '');
  check('the sentence names the container',
    /\.mkv/.test(StreamError.container('mkv').body), StreamError.container('mkv').body);
  check('the container outcome offers no retry', StreamError.container('mkv').retry === false);

  /* ------------------------------------------------------- the wiring -- */

  check('an episode row carries the container it was given',
    countIn(views, 'data-ext="${esc(e.ext || \'\')}"') === 1);
  check('an episode row carries the show id, not the show name',
    countIn(views, 'data-series="${esc(seriesId || \'\')}"') === 1
    && countIn(views, 'data-series="${esc(seriesName || \'\')}"') === 0);
  check('the episode list is built with the show id',
    countIn(views, 'episodesHtml(first, id, info.name, item.art)') === 1
    && countIn(views, 'episodesHtml(s2 || { episodes: [] }, id, info.name, item.art)') === 1);
  check('the hero play button carries the container too',
    countIn(views, 'data-ext="${esc(first.episodes[0].ext || \'\')}"') === 1);
  /* A panel numbers specials as season 0. `number || 1` read that as "no
     season" and silently moved the trailer and the episode dropdown to season
     1, which is the assumed-season-1 fault in its smallest form. */
  check('a season numbered 0 is not turned into season 1',
    countIn(views, 'first.number || 1') === 0
    && countIn(views, 'first.number == null ? 1 : first.number') === 2);
  check('the click handler reads the container off the row',
    countIn(app, "const ext = playBtn.dataset.ext || '';") === 1);
  check('the click handler passes it on',
    countIn(app, 'resolvePlay(kind, id, { seriesId, ext, direct,') === 1);
  check('the row\'s container wins over the catalogue lookup',
    countIn(app, 'ext = ext || flat[i].e.ext || \'\';') === 1);
  check('a direct source is played instead of a built address',
    countIn(app, 'url: direct || undefined') === 1);
  check('the catalogue is never asked by the show name',
    countIn(app, "API.seriesInfo(sid)") === 1);

  check('an empty episode payload is not cached for a week',
    countIn(main, 'if (infoCacheUsable(kind, r))') === 1 && countIn(main, "if (kind === 's') return !!(r.episodes") === 1);
  check('the info cache carries a schema number',
    countIn(main, "'v2-' + kind") === 1);

  check('the player records what it asked for', countIn(player, 'noteDiag({') >= 3);
  check('the failure panel names the cause', countIn(player, 'diagBrief()') >= 2);
  check('the failure panel can copy the report', countIn(player, 'copyDiag()') >= 2);
  check('the report masks the account in the address', countIn(player, 'maskUrl(u)') === 1);
  check('the probe returns the status, the type and the bytes',
    countIn(main, 'out.type = String(') === 1 && countIn(main, 'out.bytes =') === 1);
  check('the probe scrubs the account out of what it returns',
    countIn(main, 'redactCreds(') >= 2);

  /* --------------------------------------------------- the mask, for real -- */

  let masked = '';
  try {
    const ui = { $: () => null, $$: () => [], esc: (s) => String(s), fmtDur: () => '', ICONS: {}, App: { settings: {}, player: null } };
    const pbox = { window: { API: {}, nova: {} }, UI: ui, document: { addEventListener() {}, createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }), body: { style: {} } }, console: console };
    pbox.self = pbox.window;
    vm.createContext(pbox);
    vm.runInContext(player, pbox);
    const P = pbox.window.Player;
    masked = P.maskUrl('http://panel.example:80/series/bob/s3cret/9001.mkv');
  } catch (e) { masked = 'threw: ' + e.message; }
  check('the masked address keeps the shape and loses the account',
    masked === 'http://panel.example:80/series/***/***/9001.mkv', masked);

  /* ------------------------------------------------------------------ report -- */

  for (const c of checks) if (!c.pass) console.log('FAIL  ' + c.name + (c.detail ? '  [' + c.detail + ']' : ''));
  console.log(checks.length - failures + '/' + checks.length + ' checks passed');
  if (failures) { console.log(failures + ' FAILED'); process.exit(1); }
})().catch((e) => { console.log('test crashed: ' + (e && e.message)); process.exit(1); });
