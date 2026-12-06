'use strict';
/* A Continue watching tile resumes what it names.

   Run with:  node test/continue-resume.test.js

   What it pins down, because clicking the episode tile in Continue watching
   opened a detail sheet with no title in it and no way out:
     - an episode tile resumes: it goes to the player at the saved position,
       never to a detail sheet
     - the entry keeps what a resume needs: the series, its name, the container
       and the second line the player showed
     - an episode with nothing to resume from opens nothing at all
     - a film or a series tile keeps its own sheet

   The first four are behaviour, run against lib/continue.js in a sandbox; the
   rest are source invariants, because the guarantee is that the tile has no
   route to the sheet, not that one branch happens to be false. */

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
const app = read('renderer/js/app.js');
const core = read('renderer/js/core.js');
const player = read('renderer/js/player.js');
const html = read('renderer/index.html');
const lib = read('lib/continue.js');

function countIn(src, needle) { return src.split(needle).length - 1; }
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

/* ------------------------------------------------------ where a tile goes -- */

const openBtn = body(app, "const openBtn = e.target.closest('[data-open]')");
check('the tile click has a body', openBtn.length > 100, openBtn.length + ' chars');
check('an episode tile goes to the resume, not to the sheet', countIn(openBtn, 'resumeEpisode(') === 1);
check('the tile click cannot open a sheet for an episode', countIn(openBtn, "Views.Detail.open(kind, id)") === 1,
  'the sheet is reached only by the else branch');
check('the resume asks the rules file what to do', countIn(app, 'Continue.tileTarget(') === 1);
check('the resume plays through the normal player path', countIn(body(app, 'function resumeEpisode(id)'), 'resolvePlay(') === 1);
check('the resume never opens a sheet', countIn(body(app, 'function resumeEpisode(id)'), 'Detail.open') === 0);
check('the page loads the rules file', countIn(html, 'lib/continue.js') === 1);

/* ------------------------------------------------- what a resume needs -- */

const recentWrite = body(core, 'addRecent(item)');
check('the entry keeps the series an episode belongs to', countIn(recentWrite, "seriesId: item.seriesId || ''") === 1);
check('the entry keeps the line the player showed', countIn(recentWrite, "subtitle: item.subtitle || ''") === 1);
check('the player hands those to the entry', countIn(player, 'seriesId: this.item.seriesId') === 1);
check('the player keeps the series id on what it is playing', countIn(player, 'seriesId: o.seriesId || item.seriesId') === 1);
check('the episode branch of resolvePlay carries the series id',
  countIn(app, "Player.play({ kind: 'episode', id, name, ext, seriesId:") === 1);

/* ------------------------------------------------------------- the rules -- */

const sandbox = { window: {}, console: { log() {}, info() {}, warn() {}, error() {} } };
vm.createContext(sandbox);
vm.runInContext(lib, sandbox);
const Continue = sandbox.window.Continue;
check('the rules file exposes itself', !!Continue && typeof Continue.tileTarget === 'function');

let t = Continue.tileTarget('episode', { id: '501', ext: 'mkv', name: 'Pilot', seriesId: '301', series: 'Harbour Lights', subtitle: 'S1 E2 · Pilot' });
check('an episode tile resumes', t.mode === 'resume', t.mode);
check('the resume carries the series', t.opts.seriesId === '301');
check('the resume carries the container the provider served', t.opts.ext === 'mkv');
check('the resume carries the name and the second line', t.opts.name === 'Pilot' && t.opts.subtitle === 'S1 E2 · Pilot');
check('the resume carries the series name', t.opts.seriesName === 'Harbour Lights');

t = Continue.tileTarget('episode', { id: '501', seriesId: '301' });
check('a series id alone is enough to resume', t.mode === 'resume' && t.opts.seriesId === '301', t.mode);
check('the container defaults to mp4 when the entry has none', t.opts.ext === 'mp4');

t = Continue.tileTarget('episode', { id: '501', ext: 'mp4' });
check('a container alone is enough to resume', t.mode === 'resume' && t.opts.seriesId === '');
check('the name falls back to Episode', t.opts.name === 'Episode');

t = Continue.tileTarget('episode', null);
check('an episode with no entry opens nothing', t.mode === 'none', t.mode);
t = Continue.tileTarget('episode', {});
check('an empty entry opens nothing', t.mode === 'none', t.mode);
t = Continue.tileTarget('episode', { id: '501', name: 'Pilot' });
check('an entry with nothing to play opens nothing', t.mode === 'none', t.mode);

check('a film tile keeps its sheet', Continue.tileTarget('movie', null).mode === 'open');
check('a series tile keeps its sheet', Continue.tileTarget('series', null).mode === 'open');

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
