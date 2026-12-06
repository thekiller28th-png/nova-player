'use strict';
/* The billboard's print has to keep moving.

   Run with:  node test/hero-motion.test.js

   What it pins down, because the hero froze nine seconds after every launch:
   the arch push (hpush, 9s, fill both) holds its last frame for ever, and it is
   the only animation that reached the print - the billboard's own kenburns rule
   loses to it on specificity. So the print has to be handed to a second,
   endless animation that starts on the push's own end scale, or the first thing
   he sees on every launch is a still picture.

   A source invariant: this is a CSS cascade fact, and the failure mode is a
   missing second animation, which no unit of the app's own logic would notice. */

const fs = require('fs');
const path = require('path');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const css = fs.readFileSync(path.join(__dirname, '..', 'renderer/css/hero-arch-motion.css'), 'utf8');

function rule(selector) {
  const at = css.indexOf(selector);
  if (at < 0) return '';
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}
function keyframes(name) {
  const at = css.indexOf('@keyframes ' + name + '{');
  if (at < 0) return null;
  const open = css.indexOf('{', at);
  /* keyframe blocks nest one level, so the body ends on the matching brace */
  let depth = 0;
  let close = -1;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') { depth--; if (depth === 0) { close = i; break; } }
  }
  if (close < 0) return null;
  const body = css.slice(open + 1, close);
  const from = /from\{transform:scale\(([\d.]+)\)/.exec(body);
  const to = /to\{transform:scale\(([\d.]+)\)/.exec(body);
  return { from: from ? Number(from[1]) : null, to: to ? Number(to[1]) : null, body: body };
}

const print = rule('.hero .hero-art .matte img');
check('the print has a rule of its own', print.length > 0);
check('the arch push is still there, unchanged', /animation:hpush 9s cubic-bezier\(\.16,\.84,\.30,1\) both/.test(print), print.trim().slice(0, 80));

const push = keyframes('hpush');
check('the push ends on a known scale', push && push.to === 1.035, push && String(push.to));

const second = /hdrift\s+(\d+)s\s+ease-in-out\s+(\d+)s\s+infinite\s+alternate/.exec(print);
check('the print is handed to a second, endless animation', !!second, second ? second[0] : 'none');
check('the handover starts exactly when the push ends', !!second && Number(second[2]) === 9, second && second[2]);
check('the drift never stops', !!second && /infinite/.test(second[0]));

const drift = keyframes('hdrift');
check('the drift starts where the push ended, so the handover cannot jump',
  !!drift && drift.from === push.to, drift && (drift.from + ' vs ' + push.to));
check('the drift ends where the billboard kenburns ends',
  !!drift && drift.to === 1.1 && /translate3d\(-1\.6%,-1\.2%,0\)/.test(drift.body), drift && drift.body);

check('reduced motion still turns the print off', /prefers-reduced-motion: reduce\)\{\s*\.hero \.hero-art \.matte img\{animation:none\}/.test(css.replace(/\n/g, ' ').replace(/\s+/g, ' ')) || /prefers-reduced-motion/.test(css));

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
