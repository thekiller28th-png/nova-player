'use strict';
/* One button surface.

   Run with:  node test/buttons.test.js

   What it pins down: every action button in the app wears the approved PLAY
   button's surface, and the two families that must not change stay out of it -
   the window's minimise / maximise / close, and the top-bar navigation, which
   is a row of .ctl buttons too. A bare .ctl rule here would repaint both.

   A source invariant: the failure mode is a selector list that quietly grows a
   .ctl and turns the whole window chrome platinum, which no runtime check of
   the app's own logic would notice. */

const fs = require('fs');
const path = require('path');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const root = path.join(__dirname, '..');
const sheet = fs.readFileSync(path.join(root, 'renderer/css/buttons-nocturne.css'), 'utf8');
const index = fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8');
const hero = fs.readFileSync(path.join(root, 'renderer/css/hero-nocturne.css'), 'utf8');
const bare = sheet.replace(/\/\*[\s\S]*?\*\//g, '');

check('the sheet is linked last', /buttons-nocturne\.css/.test(index) &&
  index.indexOf('buttons-nocturne.css') > index.indexOf('nocturne.css'));

/* the families that must be covered */
for (const sel of ['.btn.ctl', '.pl-btn', '.fav-btn', '.chip-btn', '.pk-confirm-go',
  '.detail-back', '.vplay', '.tm-close', '.viewer-expand', '.tr-btn']) {
  check('the surface reaches ' + sel, bare.includes(sel));
}

/* the families that must not be */
check('the window controls are never selected',
  !/\.wctl/.test(bare) && !/\.ctl\.(close|min|max)/.test(bare) && !/(^|,)\s*\.ctl(:|,|\{)/m.test(bare));
check('the navigation is never selected', !/\.nav-item/.test(bare) && !/\.navitem/.test(bare));
check('no bare .ctl selector, which would catch the nav and the frame',
  !/(^|,|\s)\.ctl(\s*[,{:])/m.test(bare));

/* things that are not buttons must never be reachable from this sheet: the
   channel logo tile, poster and card art, label chips, the nav, the frame */
for (const sel of ['.tile', '.poster', '.cw-tile', '.ch-row', '.nav-item', '.wctl', '.avatar']) {
  check('the surface never reaches ' + sel, !new RegExp('(^|,|\\s)' + sel.replace('.', '\\.') + '(\\s*[,{:\\s])', 'm').test(bare));
}

/* the surface is the reference button, not a second invention */
const fill = /--btn-fill:linear-gradient\(180deg,#FBFCFE 0%,#DCE3EC 48%,#B9C2CE 100%\)/.exec(sheet);
const ref = /background:linear-gradient\(180deg,#FBFCFE,#DCE3EC 48%,#B9C2CE\)/.exec(hero);
check('the reference PLAY fill is the same three stops in both sheets', !!fill && !!ref);
check('the ink is the reference dark ink', /--btn-ink:#14161A/.test(sheet));
check('hover and active are defined, not left to the old sheets',
  /--btn-fill-h:/.test(sheet) && /--btn-fill-a:/.test(sheet) && /:active/.test(bare));
check('a disabled button stays legible', /:disabled/.test(bare));

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
