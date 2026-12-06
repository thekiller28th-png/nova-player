'use strict';
/* Which code is allowed to reach the full-screen player.

   Run with:  node test/trailer-path.test.js

   What it pins down, because a cold launch opened straight into the player,
   playing the hero billboard's preview, and the home screen never appeared:
     - the home billboard's file has no route to the player at all: it calls
       playInline(), and it does not know that TrailerPlay exists
     - playInline() itself has no route to the player: no TrailerPlay, no
       Player.play, no modal
     - the chain is reachable from exactly one call site, the viewer's Trailer
       button, and only through Trailer.play()
     - one chain attempt per launch per title, and a miss stays missed until the
       viewer asks again

   The last two are behaviour, run against the real renderer file in a sandbox;
   the first three are source invariants, because the guarantee has to be that
   the route does not exist, not that a flag happens to be false. */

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
const views = read('renderer/js/views.js');
const trailer = read('renderer/js/trailer.js');
const play = read('renderer/js/trailer-play.js');
const rendererFiles = fs.readdirSync(path.join(ROOT, 'renderer/js')).filter((f) => f.endsWith('.js'));

function countIn(src, needle) { return src.split(needle).length - 1; }

/* The body of one method, from its declaration to the closing brace that lines
   up with it. */
function body(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return '';
  const start = src.indexOf('{', at + signature.length);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  return src.slice(start);
}

/* ------------------------------------------------- the billboard's route -- */

check('the home file does not know TrailerPlay exists', countIn(views, 'TrailerPlay') === 0,
  countIn(views, 'TrailerPlay') + ' mentions');
check('the home file never calls the viewer-act entry point', countIn(views, 'Trailer.play(') === 0,
  countIn(views, 'Trailer.play(') + ' calls');
/* The user asked for the opposite of what this check used to hold: the home
   billboard shows a still, and a hero that starts playing the moment the app
   opens reads as a video player rather than a billboard. So the billboard must
   have NO route to a trailer any more. */
check('the billboard is a still and has no route to a trailer', countIn(views, 'Trailer.playInline(') === 0,
  countIn(views, 'Trailer.playInline(') + ' calls');

const inline = body(trailer, 'async playInline(host, item, opts)');
check('playInline has a body', inline.length > 400, inline.length + ' chars');
check('playInline cannot reach the chain', countIn(inline, 'TrailerPlay') === 0);
check('playInline cannot open the player', countIn(inline, 'Player.play') === 0);
check('playInline cannot open the modal', countIn(inline, 'openModal') === 0);

/* ------------------------------------------------- where the chain lives -- */

const chainCalls = rendererFiles.reduce((n, f) => n + countIn(read('renderer/js/' + f), 'TrailerPlay.start'), 0);
check('the chain has exactly one call site in the renderer', chainCalls === 1, chainCalls + ' call sites');
check('the one call site is the viewer-act entry', countIn(trailer, 'TrailerPlay.start') === 1);
const viewerAct = body(trailer, 'async play(host, item, opts)');
check('the viewer-act entry is the only thing that spends an attempt',
  countIn(viewerAct, 'TrailerPlay.start') === 1, viewerAct.slice(0, 120));
check('the viewer-act entry is reached from the Trailer button only',
  countIn(trailer, 'this.play(') === 1, countIn(trailer, 'this.play(') + ' call sites');

/* ------------------------------------------------ one attempt per title -- */

const sandbox = { window: {}, console: { log() {}, info() {}, warn() {}, error() {} }, Map, Promise, Date, setTimeout, clearTimeout };
let resolves = 0;
let plays = 0;
let answer = { ok: false, reason: 'miss' };
sandbox.window.API = {
  trailerResolve: async () => { resolves++; return answer; },
  trailerResolveRefresh: async () => { resolves++; return answer; }
};
sandbox.window.Player = { play() { plays++; } };
vm.createContext(sandbox);
vm.runInContext(play, sandbox);
const TP = sandbox.window.TrailerPlay;
check('the renderer file exposes the chain', !!TP && typeof TP.start === 'function');

(async () => {
  const item = { kind: 'movie', id: '101', name: 'Inception' };
  const first = await TP.start(item);
  check('a miss answers false', first === false);
  check('the first attempt did ask the chain', resolves === 1, resolves + ' resolves');

  const second = await TP.start(item);
  check('a title that missed is not asked again on its own', second === false && resolves === 1,
    resolves + ' resolves');
  const third = await TP.start(item);
  check('and not a third time either', third === false && resolves === 1, resolves + ' resolves');

  const asked = await TP.start(item, { again: true });
  check('the viewer asking again does spend one more attempt', asked === false && resolves === 2,
    resolves + ' resolves');

  const other = await TP.start({ kind: 'movie', id: '202', name: 'Dune' });
  check('another title is its own attempt', other === false && resolves === 3, resolves + ' resolves');

  answer = { ok: true, url: 'http://127.0.0.1:8099/movie/test/test/101.mp4', ext: 'mp4', source: 'imdb' };
  const ok = await TP.start(item, { again: true });
  check('a resolved trailer plays in the app player', ok === true && plays === 1, 'plays ' + plays);

  answer = { ok: false, reason: 'miss' };
  const afterHit = await TP.start(item);
  check('a title that played is asked again after a miss', afterHit === false && resolves === 5,
    resolves + ' resolves');

  /* ------------------------------------------------------------- report -- */
  for (const c of checks) {
    if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
  }
  console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
  process.exit(failures ? 1 : 0);
})();
