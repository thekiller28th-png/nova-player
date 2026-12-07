'use strict';
/* The windowed list's slot height and the row's own height are one number.

   Run with:  node test/row-pitch.test.js

   Measured on the rendered page at 900x600 before the fix: rows were 52px tall
   but sat 80px apart, so six channels filled the list with an empty band
   between each. Two causes, both here:
     1. virtual.js defaulted with `o.gapY || 22`, so the Live TV list's
        deliberate gapY 0 became 22 and the slot became 58 + 22 = 80.
     2. the row height came from a CSS media query (52) while the slot came
        from JS (58), so even with gapY 0 they were two different numbers.
   After: pitch equals row height at every size - 46/46 at 900, 58/58 at 1024
   and 1280, 104/104 at 1920 - and eight whole rows are on screen at 900. */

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
const virt = read('renderer/js/virtual.js');
const views = read('renderer/js/views.js');
const css = read('renderer/css/panes.css');

check('an explicit zero gap survives the defaults', /o\.gapY == null \? 22 : o\.gapY/.test(virt));
check('the same for the horizontal gap', /o\.gapX == null \? 16 : o\.gapX/.test(virt));
check('and for the minimum cell width', /o\.minW == null \? 150 : o\.minW/.test(virt));
check('no falsy default is left on a number that can legitimately be zero',
  !/o\.gap[XY] \|\|/.test(virt) && !/o\.minW \|\|/.test(virt));

check('the live list computes one row height', /const rowH = Math\.round\(/.test(views));
check('it hands that height to the list as the slot', /fixedH: rowH,/.test(views));
check('and hands the same number to the CSS', /setProperty\('--ch-row-h', rowH \+ 'px'\)/.test(views));
check('the row takes its height from that property', /\.ch-row\{height:var\(--ch-row-h,/.test(css));
check('no media query overrides the row height behind the list\'s back',
  !/@media[^{]*\{[^}]*\.ch-row\{height:/.test(css.replace(/\.ch-row\{height:var\(--ch-row-h,[^}]*\}/, '')));

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
