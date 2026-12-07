'use strict';
/* The detail sheet must always end up gone.

   Run with:  node test/sheet.test.js

   What it pins down, because the sheet opened on an episode tile and would not
   close at all (a spinner, no title, no close button, nothing but Escape):
     - only a film and a series have a sheet; every other kind the cards can
       pass opens nothing
     - a sheet with no name is never on screen
     - a close empties the sheet whether or not the 240ms motion reports back
     - an older close never empties a newer open, and a newer open's content is
       never wiped by the close that was in flight before it

   The last four are behaviour, run against lib/sheet.js in a sandbox; the rest
   are source invariants, because the guarantee has to be that the sheet cannot
   be left standing, not that one code path happens to clear it. */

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
const app = read('renderer/js/app.js');
const html = read('renderer/index.html');
const lib = read('lib/sheet.js');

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

/* ------------------------------------------------------- the sheet's rules -- */

const openBody = body(views, 'async open(kind, id)');
check('the sheet is wired to the rules file', countIn(views, 'Sheet.openable(kind)') === 1);
check('the kind is refused before the sheet is shown',
  openBody.indexOf('Sheet.openable') >= 0 && openBody.indexOf('Sheet.openable') < openBody.indexOf("classList.remove('hidden')"),
  'openable at ' + openBody.indexOf('Sheet.openable') + ', shown at ' + openBody.indexOf("classList.remove('hidden')"));
check('a sheet with no name is not left standing', countIn(openBody, 'Sheet.named') === 1);
check('the close goes through the rules file', countIn(views, 'Sheet.close(') === 1);
check('the renderer no longer animates the close itself', countIn(views, 'Motion.sheetClose') === 0,
  countIn(views, 'Motion.sheetClose') + ' calls');
check('the rules file is the only place the close animation is asked for', countIn(lib, 'motion.sheetClose(') === 1,
  countIn(lib, 'motion.sheetClose(') + ' calls');
check('the page loads the rules file', countIn(html, 'lib/sheet.js') === 1);

check('the title a machine reads is set from the value that fills the heading',
  countIn(views, "host.dataset.title = String(info.name || '').trim();") === 2,
  countIn(views, "host.dataset.title = String(info.name || '').trim();") + ' setters, one per sheet kind');
check('the blank-title guard reads that same value', countIn(openBody, 'Sheet.named(host.dataset.title)') === 1);

/* --------------------------------------------------- the closing routes -- */

check('Escape goes through back, which closes the sheet', countIn(app, "if (e.key === 'Escape') App.back();") === 1);
const backBody = body(app, 'App.back = function ()');
check('back closes the sheet before it moves the view',
  backBody.indexOf('Detail.close') >= 0 && backBody.indexOf('Detail.close') < backBody.indexOf('setView('),
  backBody.slice(0, 80));
check('the close button goes through back', countIn(app, "if (backBtn) { App.back(); return; }") === 1);
check('a click on the sheet\'s own backdrop dismisses it',
  countIn(app, "e.target.id === 'detail'") === 1);

/* The hover panel is gone, at his request: a poster does nothing on hover and
   opens its sheet on click. Nothing may quietly reintroduce the panel, the clip
   preview that existed to feed it, or the dismissal plumbing that only those
   two needed. */
const playerSrc = read('renderer/js/player.js');
const cssAll = ['renderer/css/app.css', 'renderer/css/gold.css', 'renderer/css/motion.css', 'renderer/css/sys.css'].map(read).join('\n');
check('no hover panel is built', countIn(app, 'HoverCard') === 0);
check('no hover dismissal is wired', countIn(app, 'dismissHover') === 0 && countIn(views, 'dismissHover') === 0);
check('no hover panel styles are left behind', countIn(cssAll, '.ph') === 0);
check('no hover preview engine is left behind', countIn(playerSrc, 'window.Preview') === 0);
check('a poster still opens its sheet on a click', countIn(app, 'Views.Detail.open(kind, id)') >= 1);
check('the home repaint still paints before anything waits',
  body(views, 'async function home()').indexOf('await') > body(views, 'async function home()').indexOf('h-shelves'),
  'no await before the shelves');

/* --------------------------------------------------------- the behaviour -- */

const sandbox = { window: {}, console: { log() {}, info() {}, warn() {}, error() {} }, Promise, setTimeout, clearTimeout };
vm.createContext(sandbox);
vm.runInContext(lib, sandbox);
const Sheet = sandbox.window.Sheet;
check('the rules file exposes itself', !!Sheet && typeof Sheet.close === 'function');

function host() {
  const cls = new Set(['detail']);
  return {
    innerHTML: '<div class="detail-inner">x</div>',
    style: { transformOrigin: '10px 10px' },
    dataset: { title: 'Nightfall' },
    classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
    _cls: cls
  };
}
const gone = (h) => h._cls.has('hidden') && h.innerHTML === '' && h.style.transformOrigin === '' && !('title' in h.dataset);

check('a film has a sheet', Sheet.openable('movie') === true);
check('a series has a sheet', Sheet.openable('series') === true);
check('an episode tile has none', Sheet.openable('episode') === false);
check('a channel has none', Sheet.openable('live') === false);
check('no kind at all has none', Sheet.openable(undefined) === false && Sheet.openable('') === false);
check('a name is what makes a sheet worth showing', Sheet.named('Inception') === true);
check('a blank name is not', Sheet.named('') === false && Sheet.named('   ') === false && Sheet.named(undefined) === false && Sheet.named(null) === false);

(async () => {
  /* the close that reports back */
  let h = host();
  Sheet.take(h);
  let resolves = 0;
  let release = null;
  const motion = { sheetClose: () => { resolves++; return new Promise((r) => { release = r; }); } };
  const closed = Sheet.close(h, motion, { wait: 0 });
  check('closing an open sheet answers true', closed === true);
  check('the close asks the motion once', resolves === 1, resolves + ' asks');
  check('the sheet is not emptied before the motion lands', !gone(h), h.innerHTML);
  release();
  await new Promise((r) => setTimeout(r, 10));
  check('the sheet is emptied and hidden when the motion lands', gone(h), h.innerHTML);

  /* the close whose motion never reports back */
  h = host();
  Sheet.take(h);
  const stuck = { sheetClose: () => new Promise(() => {}) };
  Sheet.close(h, stuck, { wait: 20 });
  check('a close with a lost animation is not left on screen', !gone(h), 'still there before the fallback');
  await new Promise((r) => setTimeout(r, 40));
  check('the fallback empties it anyway', gone(h), h.innerHTML);

  /* a motion that throws */
  h = host();
  Sheet.take(h);
  Sheet.close(h, { sheetClose: () => { throw new Error('no animate'); } }, { wait: 0 });
  check('a motion that throws still closes the sheet', gone(h), h.innerHTML);

  /* no motion at all */
  h = host();
  Sheet.take(h);
  Sheet.close(h, null, { wait: 0 });
  check('no motion closes it at once', gone(h));

  /* an older close must not empty a newer open */
  h = host();
  Sheet.take(h);
  let release2 = null;
  const slow = { sheetClose: () => new Promise((r) => { release2 = r; }) };
  Sheet.close(h, slow, { wait: 0 });
  h.classList.remove('hidden');
  h.innerHTML = '<div class="detail-head"><h1>Dune</h1></div>';   /* a new open, mid-close */
  Sheet.take(h);
  release2();
  await new Promise((r) => setTimeout(r, 10));
  check('the close that was in flight leaves the new sheet alone',
    !h._cls.has('hidden') && h.innerHTML.indexOf('Dune') >= 0, h.innerHTML);

  /* closing a sheet that is already closed is a no-op */
  h = host();
  h.classList.add('hidden');
  check('closing a closed sheet answers false', Sheet.close(h, null, { wait: 0 }) === false);

  /* vanish: the sheet that must not be seen */
  h = host();
  Sheet.take(h);
  Sheet.vanish(h);
  check('vanish hides and empties at once', gone(h));

  for (const c of checks) {
    if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
  }
  console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
  process.exit(failures ? 1 : 0);
})();
