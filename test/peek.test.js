'use strict';
/* The peek: unit tests.

   Run with:  node test/peek.test.js

   What it pins down, because at 1440 the Trending row's cards ended 3px short
   of the edge with nothing cut and four more cards off-screen:
     - whenever the row holds more cards than fit, at least 40px of the next
       card shows, at every row width from a narrow window to a very wide one
     - a row whose cards all fit is left exactly at the shelf's own width, so a
       row that genuinely ends never fakes a card edge
     - the solved width stays close to the shelf's own width, and never falls to
       a stamp
     - a width the shelf already handles is not touched at all

   Pure function, no DOM. */

const Peek = require('../lib/peek');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const GAP = 17;      /* --gap, gold.css */
const PEEK = 40;
/* --poster-w, gold.css: clamp(104px, 10.8vw, 176px) */
function baseAt(viewport) { return Math.min(176, Math.max(104, viewport * 0.108)); }

/* ------------------------------------------------- the widths he named -- */

const NAMED = [1000, 1280, 1366, 1440, 1600, 1920, 2560];
for (const vw of NAMED) {
  const w = vw - 74;                     /* the row's own width in the app */
  const f = Peek.fit(w, GAP, baseAt(vw), PEEK, 12);
  check('at ' + vw + ' twelve cards leave at least 40px of the next one', f.peek >= PEEK - 0.01,
    f.count + ' cards at ' + f.card.toFixed(2) + ', peek ' + f.peek.toFixed(1));
  check('at ' + vw + ' the solved card is still a poster', f.card >= Peek.MIN_CARD, f.card.toFixed(2));
  check('at ' + vw + ' the solved card stays near the shelf width',
    Math.abs(f.card - baseAt(vw)) <= baseAt(vw) * 0.12,
    baseAt(vw).toFixed(2) + ' -> ' + f.card.toFixed(2));
}

/* --------------------------------------------------------- the sweep -- */

let worst = null;
let moved = 0;
for (let vw = 1000; vw <= 2560; vw++) {
  const w = vw - 74;
  const base = baseAt(vw);
  for (const count of [2, 3, 5, 6, 8, 12, 18]) {
    const f = Peek.fit(w, GAP, base, PEEK, count);
    /* how many cards actually fit whole at the width it chose */
    const whole = Math.max(0, Math.floor((w + GAP) / (f.card + GAP)));
    const more = count > whole;
    const peek = w - whole * (f.card + GAP);
    if (f.changed) moved++;
    if (!(f.card >= Peek.MIN_CARD)) { worst = worst || ('card ' + f.card.toFixed(2) + ' at ' + vw + '/' + count); }
    if (more && !(peek >= PEEK - 0.5)) worst = worst || ('peek ' + peek.toFixed(2) + ' at ' + vw + ' with ' + count + ' cards');
    if (!more && Math.abs(f.card - base) > 0.01) worst = worst || ('faked a peek at ' + vw + ' with ' + count + ' cards');
    if (f.count < 1) worst = worst || ('zero cards at ' + vw);
  }
}
check('every width from 1000 to 2560 obeys the rule, for rows of 2 to 18 cards', worst === null, worst || 'clean');
check('the rule does not touch most widths', moved > 0, moved + ' of ' + (1561 * 7) + ' cases solved a new width');

/* --------------------------------------------- what must not change -- */

check('at 1920 the shelf width already peeks, so nothing moves',
  Peek.fit(1846, GAP, 176, PEEK, 12).changed === false,
  JSON.stringify(Peek.fit(1846, GAP, 176, PEEK, 12)));
check('at 1280 the shelf width already peeks, so nothing moves',
  Peek.fit(1206, GAP, 138.24, PEEK, 12).changed === false,
  JSON.stringify(Peek.fit(1206, GAP, 138.24, PEEK, 12)));
check('at 1000 the shelf width already peeks, so nothing moves',
  Peek.fit(938, GAP, 108, PEEK, 12).changed === false,
  JSON.stringify(Peek.fit(938, GAP, 108, PEEK, 12)));
const at1440 = Peek.fit(1366, GAP, 155.52, PEEK, 12);
check('at 1440 the row is solved instead of ending 3px short',
  at1440.changed === true && Math.abs(at1440.card - 148.75) < 0.01,
  at1440.count + ' cards at ' + at1440.card.toFixed(2) + ', peek ' + at1440.peek.toFixed(1));
check('a row that ends by itself keeps the shelf width',
  Peek.fit(1846, GAP, 176, PEEK, 6).changed === false && Peek.fit(1846, GAP, 176, PEEK, 6).card === 176,
  JSON.stringify(Peek.fit(1846, GAP, 176, PEEK, 6)));
check('a row with one more card than fits is solved, not left flush',
  Peek.fit(1366, GAP, 155.52, PEEK, 9).changed === true,
  JSON.stringify(Peek.fit(1366, GAP, 155.52, PEEK, 9)));
check('an unmeasured row is left alone',
  Peek.fit(0, GAP, 176, PEEK, 12).changed === false);
check('the same row and width always solve the same way',
  JSON.stringify(Peek.fit(1366, GAP, 155.52, PEEK, 12)) === JSON.stringify(Peek.fit(1366, GAP, 155.52, PEEK, 12)));

/* ------------------------------------------- why the Top 10 stays out -- */

/* The Top 10 card is a numeral gutter plus its art: theme.css gives the card
   128px of left padding and puts the art after it. A 40px peek of that card is
   40px of empty gutter, so the row still looks finished, and a peek big enough
   to show art (gutter + 40) cuts the next numeral in half at the edge. The row
   keeps its own 292px card; measured at 1920, not argued. */
const T10 = 292;
const GUTTER = 128;
check('a 40px peek of a Top 10 card is only gutter, so it would show nothing',
  Peek.fit(1846, 17, T10, PEEK, 10).peek === PEEK && Peek.fit(1846, 17, T10, PEEK, 10).peek < GUTTER,
  'peek ' + Peek.fit(1846, 17, T10, PEEK, 10).peek + ' of a ' + GUTTER + 'px gutter');
/* Fit's own answer for that peek is five cards at 318.6; forcing six so the row
   keeps its count is 262.7. Both are changes he would see, which is why the row
   keeps its own width and the rule covers the poster shelves. */
const visible = Peek.fit(1846, 17, T10, GUTTER + PEEK, 10);
check('a peek that clears the gutter costs the row a visible card width',
  Math.abs(visible.card - 318.6) < 0.05 && visible.count === 5,
  visible.count + ' cards at ' + visible.card.toFixed(2) + ' at 1920');

/* --------------------------------------------------------------- report -- */

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
