'use strict';
/* The window controls are on screen, clickable, on every page.

   Run with:  node test/window-controls.test.js

   He lost the minimise/maximise/close group on some pages, and at 900 wide the
   close button sat off the right edge. Both are the same class of fault: the
   group was a flex item inside the top bar, so any surface that covers the
   window covers it, and the bar's own overflow could push it out.

   Measured before the fix, with the renderer loaded against a stub bridge and
   elementFromPoint at each button's centre:
     1000x600, 1280x720, 1920x1080 - Home, Movies, Series, Live TV, My list,
     Settings and the detail sheet: all three buttons topmost and inside.
     Player open (and with a toast or the track menu over it): all three
     COVERED by the player's own layer (.pl-error at that pixel) at all three
     sizes. Anything that fills the window took the bar with it.
   After the fix every one of those 30 page/size combinations passes, and the
   900-wide bar measures 18px clear of the right edge instead of 53px past it.

   This file asserts the structure that makes those numbers true, because the
   repo's tests run without a browser. */

const fs = require('fs');
const path = require('path');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const css = read('renderer/css/win-controls.css');
const html = read('renderer/index.html');
const app = read('renderer/js/app.js');
const bar = read('renderer/css/topbar-1000.css');

/* --- the layer, not a bar item --- */
const rule = (css.match(/\.t10 \.topbar \.wctl\{[^}]*\}/g) || []).pop() || '';
check('the group is fixed to the window', /position:fixed/.test(rule), rule.slice(0, 60));
check('it is pinned to the top-right corner', /top:0/.test(rule) && /right:0/.test(rule));
check('it sits above every layer the app paints',
  (() => { const m = rule.match(/z-index:(\d+)/); return !!m && Number(m[1]) >= 1000000; })(), (rule.match(/z-index:\d+/) || ['none'])[0]);
check('it is not a drag region, so its buttons are clickable', /-webkit-app-region:no-drag/.test(rule));
check('its own margin no longer fights the bar padding', /margin:0/.test(rule));

/* --- the bar keeps its room, so nothing slides under the group --- */
check('a spacer reserves the group\'s width in the bar', /class="wctl-space"/.test(html));
const space = (css.match(/\.t10 \.topbar \.wctl-space\{[^}]*\}/g) || []).pop() || '';
check('the spacer is as wide as the group it stands in for', /flex:0 0 100px/.test(space), space.slice(0, 50));

/* --- the one state it is allowed to be absent --- */
check('fullscreen hides it', /body\.is-fs \.wctl\{display:none\}/.test(css));
check('the app sets that state from the real fullscreen element',
  /fullscreenchange/.test(app) && /classList\.toggle\('is-fs', !!document\.fullscreenElement\)/.test(app));

/* --- the 900-wide overflow that put close off screen --- */
check('the narrow bar gives the pill up its word',
  /\.t10 \.topbar \.account #account-text\{display:none\}/.test(bar));
check('the narrow bar closes the nav up', /\.t10 \.topbar nav\{gap:10px/.test(bar));
check('the narrow search field is narrower than the 1120 one',
  /\.topbar \.searchbox\{width:120px/.test(bar));

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
