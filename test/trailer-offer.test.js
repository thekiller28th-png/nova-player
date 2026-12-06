'use strict';
/* The "Real trailer" offer: unit tests.

   Run with:  node test/trailer-offer.test.js

   What it pins down, because the button once opened an IMDb search for
   "Dec 4, 2026" on a provider row that had no title at all:
     - a name that is only a date, a clock time or a number is not a title,
       in every shape a provider sends one
     - a real title is a title, including a one-word one and an Arabic one
     - the offer prefers the trailer's own page, then the title's gallery page,
       then a search, and is absent when there is nothing to open

   Pure functions, no network, no DOM. */

const TrailerOffer = require('../lib/trailer-offer');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

/* ------------------------------------------------------- what is a title -- */

const NOT_TITLES = [
  '', '   ', 'Dec 4, 2026', 'dec 4 2026', 'December 4, 2026', '4 December 2026',
  '2026-12-04', '04.12.2026', '4/12/26', '2026/12/04', 'Dec 4', '4 Dec', 'Fri', 'Friday',
  '20:15', '20:15:00', '4', '101', '4K', '1080', '- - -', 'AM', 'S01E04', 'E04'
];
for (const n of NOT_TITLES) {
  check('not a title: ' + JSON.stringify(n), TrailerOffer.searchableTitle(n) === '');
}

const TITLES = [
  'Dune', 'Dune: Part Two', 'Inception (2010)', 'The Silent Coast', 'Nightfall',
  'Northbound 2', 'واحة', '1917', '1984', '2026', 'Blade Runner 2049'
];
for (const n of TITLES) {
  check('a title: ' + JSON.stringify(n), TrailerOffer.searchableTitle(n) !== '');
}
check('a title keeps its own spelling, only the spacing is tidied',
  TrailerOffer.searchableTitle('  Dune:   Part Two ') === 'Dune: Part Two',
  JSON.stringify(TrailerOffer.searchableTitle('  Dune:   Part Two ')));

/* ----------------------------------------------------------- the offer -- */

check('the offer is absent for a row named after its date',
  TrailerOffer.canOffer({ name: 'Dec 4, 2026', source: 'clip' }) === false);
check('the offer is absent for a row with no name',
  TrailerOffer.canOffer({ name: '', source: 'clip' }) === false);
check('the offer exists for a row with a title',
  TrailerOffer.canOffer({ name: 'Dune', source: 'clip' }) === true);
check('the offer exists for a row with only an IMDb number',
  TrailerOffer.canOffer({ name: '', tconst: 'tt0087182', source: 'clip' }) === true);

const VURL = 'https://www.imdb.com/video/vi2959588889/';
check('the resolved trailer page wins',
  TrailerOffer.offerTarget({ name: 'Dune' }, { ok: true, url: VURL, tconst: 'tt0087182' }) === VURL);
check('the gallery page when only the IMDb number is known',
  TrailerOffer.offerTarget({ name: 'Dune' }, { ok: false, tconst: 'tt0087182' }) === 'https://www.imdb.com/title/tt0087182/videogallery/');
check('the item\'s own IMDb number is enough',
  TrailerOffer.offerTarget({ name: '', tconst: 'tt0087182' }, null) === 'https://www.imdb.com/title/tt0087182/videogallery/');
check('a search only for a name that is a title',
  TrailerOffer.offerTarget({ name: 'Dune: Part Two' }, null) === 'https://www.imdb.com/find/?q=Dune%3A%20Part%20Two');
check('no search for a date',
  TrailerOffer.offerTarget({ name: 'Dec 4, 2026' }, { ok: false }) === '');
check('nothing at all when there is no name and no number',
  TrailerOffer.offerTarget({}, null) === '');
check('a failed lookup with a title still ends on the gallery-free search',
  TrailerOffer.offerTarget({ name: 'Inception' }, { ok: false, reason: 'timeout' }) === 'https://www.imdb.com/find/?q=Inception');

/* --------------------------------------------------------------- report -- */

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
