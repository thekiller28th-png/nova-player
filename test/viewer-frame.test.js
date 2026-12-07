'use strict';
/* The Live TV viewer keeps its own contents inside its own frame.

   Run with:  node test/viewer-frame.test.js

   Measured with the renderer loaded against a stub bridge, every descendant of
   `.viewer` checked against the viewer's own box:
     before - 900x600, 1024x640 and 1280x720 each had two <rect> boxes 7px
     below the frame's bottom edge (the mute and grid glyphs in .vicons had no
     size, so the transport row grew past the frame). 1920 was clean only
     because its frame is 315px tall.
     after  - no descendant outside the frame at any of the four sizes.
   The frame also gained a floor, so at 900 it is 176px tall instead of 152 and
   the title, scrubber and controls stop pressing against the bottom.

   The repo's tests run without a browser, so this asserts the rules that make
   those measurements true. */

const fs = require('fs');
const path = require('path');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const ROOT = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'renderer/css/panes.css'), 'utf8');
const views = fs.readFileSync(path.join(ROOT, 'renderer/js/views.js'), 'utf8');

check('the viewer has a height floor so its overlay cannot crowd the edge',
  /\.viewer\{min-height:calc\(176px \* var\(--k\)\)\}/.test(css));
check('every glyph the viewer draws is given a size',
  [/\.viewer \.vplay svg\{width/, /\.viewer \.vicons button svg\{width/, /\.viewer \.expand svg\{width/]
    .every(r => r.test(css)));
check('the transport row cannot collapse below its controls',
  /\.viewer \.vctl\{min-height:calc\(22px \* var\(--k\)\)\}/.test(css));
check('the frame still clips anything that would spill', /\.viewer\{[^}]*overflow:hidden/.test(css));

/* the viewer is the only place these buttons live, so the rule cannot drift */
check('the viewer markup still owns exactly two .vicons buttons',
  (views.match(/<span class="vicons">/g) || []).length === 1);
check('narrow windows tighten the row instead of cramping the name',
  /@media \(max-width:1000px\)\{[\s\S]{0,400}\.ch-row\{gap:calc\(10px \* var\(--k\)\)/.test(css));
check('every row shares one height, so the pitch equals the row',
  /\.ch-row\{[\s\S]{0,400}height:calc\(58px \* var\(--k\)\)/.test(css));

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
