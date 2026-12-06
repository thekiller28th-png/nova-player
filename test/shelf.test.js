'use strict';
/* The More like this row as a shelf: unit tests.

   Run with:  node test/shelf.test.js

   What it pins down, because the row he saw wrapped into seven and five with
   dead space under it:
     - a whole number of cards lands exactly on the row's right edge, with no
       leftover gap, at both window widths he uses and across a sweep of widths
     - the cards stay near the width the other shelves use, so this row still
       reads as the same shelf and not as a second, smaller grid
     - the count never falls to zero, and a card is never a stamp
     - the gap between cards is what the row actually pays for

   Pure functions, no DOM, no network. */

const Shelf = require('../lib/shelf');

let failures = 0;
const checks = [];
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const BASE = 172;  /* --poster-w, the card width every other shelf uses */
const GAP = 16;    /* --gap */

/* The widths the row is actually given, measured in the app: at 1000x600 the
   sheet is 930 wide (1000 less the 10px scrollbar and 30px of padding either
   side); at 1920x1080 the body is 1088 wide (1180 less 46px either side,
   inside a 1910px viewport). The row spans the whole sheet, not the text
   column, which is 282px narrower. */
const W_1000 = 930;
const W_1920 = 1088;

function flush(width, gap, base) {
  const f = Shelf.fit(width, gap, base);
  return Math.abs(f.total - width) < 0.01 && Math.abs(f.count * f.card + (f.count - 1) * f.gap - width) < 0.01;
}

const a = Shelf.fit(W_1000, GAP, BASE);
const b = Shelf.fit(W_1920, GAP, BASE);

check('1000x600 fills the row exactly', flush(W_1000, GAP, BASE), a.count + ' x ' + a.card.toFixed(2));
check('1920x1080 fills the row exactly', flush(W_1920, GAP, BASE), b.count + ' x ' + b.card.toFixed(2));
check('1000x600 shows five cards', a.count === 5, a.count);
check('1920x1080 shows six cards', b.count === 6, b.count);
check('no card is stretched far past the shelf width at 1000',
  Math.abs(a.card - BASE) / BASE < 0.15, a.card.toFixed(2));
check('no card is stretched far past the shelf width at 1920',
  Math.abs(b.card - BASE) / BASE < 0.15, b.card.toFixed(2));

/* Every width from a narrow window to a wide one, at both paddings the sheet
   uses: the row must land flush every time, and never leave a gap. */
let bad = 0;
for (let w = 320; w <= 2200; w += 1) {
  const f = Shelf.fit(w, GAP, BASE);
  if (!flush(w, GAP, BASE)) bad++;
  if (!(f.count >= 1) || !(f.card > 0)) bad++;
}
check('every width from 320 to 2200 lands flush', bad === 0, bad + ' widths off');

/* The window's own floor is 880 wide, so the sheet's content is never narrower
   than 820: over that range the cards stay within 15% of the shelf width. */
let worst = 0;
let at = 0;
for (let w = 820; w <= 2200; w += 1) {
  const f = Shelf.fit(w, GAP, BASE);
  const d = Math.abs(f.card - BASE) / BASE;
  if (d > worst) { worst = d; at = w; }
}
check('no width the window can reach stretches a card more than 15% past the shelf width',
  worst < 0.15, (worst * 100).toFixed(1) + '% at ' + at);

/* A poster below 96px is a stamp: the count gives way before the card does. */
const tiny = Shelf.fit(340, GAP, BASE);
check('a narrow row keeps a readable card', tiny.card >= Shelf.MIN_CARD, tiny.card.toFixed(1));
check('a narrow row still lands flush', Math.abs(tiny.total - 340) < 0.01, tiny.total.toFixed(2));

/* Degenerate input must not throw or return a zero-width card. */
const zero = Shelf.fit(0, GAP, BASE);
check('a row with no width yet falls back to one shelf-width card',
  zero.count === 1 && zero.card === BASE, zero.count + ' x ' + zero.card);
const noGap = Shelf.fit(900, 0, BASE);
check('a zero gap does not divide the row by nothing', noGap.count >= 1 && noGap.card > 0, noGap.card.toFixed(1));

/* The count is the nearest whole number of shelf-width cards, so a slightly
   wider window shows the same number of cards rather than one more. */
check('a few pixels wider does not add a card', Shelf.fit(W_1000 + 40, GAP, BASE).count === a.count,
  Shelf.fit(W_1000 + 40, GAP, BASE).count);

/* Arrow presses land on card boundaries: whole cards, and the last press is
   the end of the row, so the row is never left half way through a card. */
function fakeRow(scrollLeft, cards, card, gap, view) {
  const step = card + gap;
  return { scrollLeft: scrollLeft, clientWidth: view, scrollWidth: cards * card + (cards - 1) * gap };
}
const row1000 = fakeRow(0, 12, 173.19, GAP, 930);
const first = Shelf.arrowTarget(row1000, 1, 173.19, GAP);
check('one arrow press lands on a card boundary', Math.abs(first / (173.19 + GAP) - Math.round(first / (173.19 + GAP))) < 1e-9,
  first.toFixed(2));
check('one arrow press moves forward', first > 0, first.toFixed(2));
const max1000 = row1000.scrollWidth - row1000.clientWidth;
row1000.scrollLeft = first;
const second = Shelf.arrowTarget(row1000, 1, 173.19, GAP);
check('the last arrow press is the end of the row', second === max1000, second.toFixed(2) + ' of ' + max1000);
row1000.scrollLeft = second;
check('pressing forward at the end stays at the end', Shelf.arrowTarget(row1000, 1, 173.19, GAP) === max1000);
row1000.scrollLeft = first;
check('pressing back returns to the start', Shelf.arrowTarget(row1000, -1, 173.19, GAP) === 0);
row1000.scrollLeft = 0;
check('pressing back at the start stays at the start', Shelf.arrowTarget(row1000, -1, 173.19, GAP) === 0);

/* A resize puts the row back on a boundary, and keeps an end position at the
   end instead of leaving a gap or a clipped card. */
const mid = fakeRow(1072, 12, 173.19, GAP, 930);
Shelf.snap(mid, 173.19 + GAP, false);
check('a resize snaps a mid-row position to a card boundary',
  Math.abs(mid.scrollLeft / (173.19 + GAP) - Math.round(mid.scrollLeft / (173.19 + GAP))) < 1e-9, mid.scrollLeft.toFixed(2));
const atEnd = fakeRow(1104, 12, 173.19, GAP, 930);
Shelf.snap(atEnd, 173.19 + GAP, true);
check('a resize keeps a row that was at its end at its end', atEnd.scrollLeft === atEnd.scrollWidth - atEnd.clientWidth,
  atEnd.scrollLeft.toFixed(2) + ' of ' + (atEnd.scrollWidth - atEnd.clientWidth));

/* --------------------------------------------------------------- report -- */

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
