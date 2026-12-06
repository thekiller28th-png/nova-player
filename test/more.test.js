'use strict';
/* "More like this" ranking: unit tests.

   Run with:  node test/more.test.js

   What it pins down, because this is the row he called "always the same set":
     - two films in one provider category do not get the same twelve cards
     - the same film twice in a row does get the same cards (deterministic)
     - a TMDB candidate resolves to his catalogue by name, and to the right
       remake when the catalogue carries a year
     - a near-miss name with no year to confirm it stays out
     - the sheet's own title is never in its own row, and nothing repeats
     - TMDB's order is kept, and the local pass only fills what is missing
     - a thin catalogue widens instead of showing a short or empty row

   Pure functions, no network, no DOM. */

const More = require('../lib/more');
const Match = require('../lib/match');

let failures = 0;
const checks = [];
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

/* A catalogue shaped like the app's: films carry a category and a rating and
   nothing else (the provider sends no genre on film rows), series carry a
   year and a genre. */
const FILMS = [];
for (let i = 0; i < 30; i++) {
  FILMS.push({ kind: 'movie', id: String(100 + i), name: 'Shelf Film ' + (i + 1), catId: '10', rating: 5 + (i % 5), added: 1700000000 });
}
const CAT = {
  vod: [
    { kind: 'movie', id: '1', name: 'Inception', catId: '10', rating: 8.8, added: 1700000000 },
    { kind: 'movie', id: '2', name: 'Interstellar', catId: '10', rating: 8.6, added: 1700000000 },
    { kind: 'movie', id: '3', name: 'Dune', catId: '11', rating: 8.0, added: 1700000000, released: '2021-10-22' },
    { kind: 'movie', id: '4', name: 'Dune Part Two', catId: '11', rating: 8.5, added: 1700000000 },
    { kind: 'movie', id: '5', name: 'The Dark Knight Rises', catId: '12', rating: 8.4, added: 1700000000 },
    { kind: 'movie', id: '6', name: 'Prisoners', catId: '13', rating: 8.1, added: 1700000000 }
  ].concat(FILMS),
  series: [
    { kind: 'series', id: 's1', name: 'Breaking Bad', catId: '20', rating: 9.5, genre: 'Drama, Crime', released: '2008-01-20' },
    { kind: 'series', id: 's2', name: 'Better Call Saul', catId: '20', rating: 9.0, genre: 'Drama, Crime', released: '2015-02-08' },
    { kind: 'series', id: 's3', name: 'The Wire', catId: '20', rating: 9.3, genre: 'Drama, Crime', released: '2002-06-02' },
    { kind: 'series', id: 's4', name: 'Narcos', catId: '20', rating: 8.8, genre: 'Drama, Crime', released: '2015-08-28' },
    { kind: 'series', id: 's5', name: 'Chernobyl', catId: '21', rating: 9.4, genre: 'Drama, History', released: '2019-05-06' },
    { kind: 'series', id: 's6', name: 'The Sopranos', catId: '20', rating: 9.2, genre: 'Drama, Crime', released: '1999-01-10' }
  ]
};

const index = More.buildIndex(CAT);

/* ---------------------------------------------------------------- local -- */

const inception = { kind: 'movie', id: '1', name: 'Inception', catId: '10' };
const interstellar = { kind: 'movie', id: '2', name: 'Interstellar', catId: '10' };

const rowA = More.localRank(inception, { name: 'Inception', genre: 'Sci-Fi, Thriller' }, index, { kind: 'movie', limit: 12 });
const rowA2 = More.localRank(inception, { name: 'Inception', genre: 'Sci-Fi, Thriller' }, index, { kind: 'movie', limit: 12 });
const rowB = More.localRank(interstellar, { name: 'Interstellar', genre: 'Sci-Fi, Drama' }, index, { kind: 'movie', limit: 12 });

check('local row has twelve cards', rowA.length === 12, rowA.length);
check('local row is deterministic', rowA.map((m) => m.id).join(',') === rowA2.map((m) => m.id).join(','));
check('two films in one category get different rows',
  rowA.map((m) => m.id).join(',') !== rowB.map((m) => m.id).join(','),
  rowA.map((m) => m.id).join(',') + ' vs ' + rowB.map((m) => m.id).join(','));
check('the title is not in its own row', !rowA.some((m) => m.id === '1'));
check('local row has no duplicates', new Set(rowA.map((m) => m.id)).size === rowA.length);

/* Series carry a real genre, so genre has to count there. */
const bb = { kind: 'series', id: 's1', name: 'Breaking Bad', catId: '20' };
const bbRow = More.localRank(bb, { name: 'Breaking Bad', genre: 'Drama, Crime' }, index, { kind: 'series', limit: 12 });
check('a series row stays on series', bbRow.length > 0 && bbRow.every((m) => m.kind === 'series'));
check('a series row leads with its own genre',
  bbRow.slice(0, 4).every((m) => /drama|crime/i.test(String(m.genre || ''))),
  bbRow.slice(0, 4).map((m) => m.name + ':' + (m.genre || '')).join(' | '));

/* ------------------------------------------------------------- matching -- */

const entries = [
  { id: 1, kind: 'movie', title: 'Interstellar', original: '', names: ['Interstellar'], year: 2014 },
  { id: 2, kind: 'movie', title: 'Dune: Part Two', original: '', names: ['Dune: Part Two'], year: 2024 },
  { id: 3, kind: 'movie', title: 'The Dark Knight Rises', original: '', names: ['The Dark Knight Rises'], year: 2012 },
  { id: 4, kind: 'movie', title: 'Prisoners', original: '', names: ['Prisoners'], year: 2013 }
];
const matched = More.matchEntries(entries, index, { kind: 'movie', limit: 12 });
check('TMDB candidates resolve against the catalogue',
  matched.map((m) => m.name).join(',') === 'Interstellar,Dune Part Two,The Dark Knight Rises,Prisoners',
  matched.map((m) => m.name).join(','));

/* "Dark Knight" alone is not "The Dark Knight Rises": two of three words and no
   year to confirm it is a different film. */
const nearMiss = More.matchEntries(
  [{ id: 9, kind: 'movie', title: 'Dark Knight', names: ['Dark Knight'], year: null }], index, { kind: 'movie', limit: 5 });
check('a partial name with no year stays out', nearMiss.length === 0, nearMiss.map((m) => m.name).join(','));

/* The remake rule: the year the catalogue carries has to agree, or the weaker
   name score is not enough. */
const remake = More.matchEntries(
  [{ id: 10, kind: 'movie', title: 'Dune', names: ['Dune'], year: 2021 }], index, { kind: 'movie', limit: 5 });
check('a candidate matches the remake the catalogue actually carries',
  remake.length === 1 && remake[0].id === '3', remake.map((m) => m.name).join(','));

/* Arabic display name against TMDB's English title, via the original title. */
const arCat = {
  vod: [{ kind: 'movie', id: 'ar1', name: 'البداية', catId: '30', rating: 8.8, released: '2010-07-16' }],
  series: []
};
const arIndex = More.buildIndex(arCat);
const arHit = More.matchEntries(
  [{ id: 11, kind: 'movie', title: 'Inception', original: 'البداية', names: ['Inception', 'البداية'], year: 2010 }],
  arIndex, { kind: 'movie', limit: 5 });
check('an Arabic catalogue row matches the original title', arHit.length === 1 && arHit[0].id === 'ar1');

/* ------------------------------------------------------------- compose -- */

const composed = More.compose({
  item: inception, info: { name: 'Inception', genre: 'Sci-Fi' }, kind: 'movie', index,
  catId: '10', limit: 12, entries
});
check('compose keeps TMDB order at the front',
  composed.slice(0, 4).map((m) => m.name).join(',') === 'Interstellar,Dune Part Two,The Dark Knight Rises,Prisoners',
  composed.map((m) => m.name).join(','));
check('compose fills the rest of the row', composed.length === 12, composed.length);
check('compose never repeats a title', new Set(composed.map((m) => m.kind + ':' + m.id)).size === composed.length);
check('compose never shows the sheet title', !composed.some((m) => m.id === '1'));

/* A candidate that is the title on screen is dropped even when TMDB returns it
   under its own id, which it does: recommendations never include the title, but
   a person's credits do. */
const selfEntry = More.compose({
  item: inception, info: { name: 'Inception' }, kind: 'movie', index, catId: '10', limit: 12,
  entries: [{ id: 99, kind: 'movie', title: 'Inception', names: ['Inception'], year: 2010 }]
});
check('the title on screen is never its own recommendation', !selfEntry.some((m) => m.id === '1'));

/* A catalogue with almost nothing in it: the row widens across kinds rather
   than showing two cards or none. */
const thin = {
  vod: [{ kind: 'movie', id: 't1', name: 'Only Film', catId: '1', rating: 7 }],
  series: [
    { kind: 'series', id: 't2', name: 'Show One', catId: '2', rating: 7 },
    { kind: 'series', id: 't3', name: 'Show Two', catId: '2', rating: 7 },
    { kind: 'series', id: 't4', name: 'Show Three', catId: '2', rating: 7 }
  ]
};
const thinIndex = More.buildIndex(thin);
const thinRow = More.localRank({ kind: 'movie', id: 't1', name: 'Only Film', catId: '1' }, { name: 'Only Film' }, thinIndex, { kind: 'movie', limit: 12 });
check('a thin catalogue widens instead of going short', thinRow.length >= 3, thinRow.length);
check('widening still leaves out the title itself', !thinRow.some((m) => m.id === 't1'));

/* Index reuse: the same catalogue shape must not be rebuilt. */
const again = More.buildIndex(CAT, index);
check('the index is reused while the catalogue is unchanged', again === index);
const grown = More.buildIndex({ vod: CAT.vod.concat([{ kind: 'movie', id: 'z', name: 'New' }]), series: CAT.series }, index);
check('the index rebuilds when the catalogue changes', grown !== index && grown.rows.length === index.rows.length + 1);

/* --------------------------------------------------------------- top 10 -- */

/* "A row always has ten cards when the catalogue has ten of that kind,
   whatever TMDB returns." The popularity match decides the order; the fill
   comes from his own catalogue. */
const shelf = FILMS.slice(0, 14);
const junk = [];
for (let i = 0; i < 12; i++) junk.push({ id: 900 + i, kind: 'movie', title: 'Not In This Catalogue ' + i, names: ['Not In This Catalogue ' + i], year: 1999 });

const filledNone = More.fillRow([], shelf, 10);
const filledOne = More.fillRow([shelf[3]], shelf, 10);
const filledJunk = More.fillRow(More.matchEntries(junk, index, { kind: 'movie', limit: 10 }), shelf, 10);

check('ten cards when the popularity match found nothing', filledNone.length === 10, filledNone.length);
check('ten cards when it found one', filledOne.length === 10, filledOne.length);
check('ten cards when TMDB returned only titles he does not have', filledJunk.length === 10, filledJunk.length);
check('the matched card keeps the front of the row', filledOne[0] === shelf[3]);
check('a filled row never repeats a title',
  new Set(More.fillRow([shelf[0], shelf[0], shelf[1]], shelf, 10).map((m) => m.id)).size === 10);
check('a catalogue with four of that kind gives four cards, not ten',
  More.fillRow([], shelf.slice(0, 4), 10).length === 4);
check('the fill is ordered by rating',
  More.fillRow([], [{ kind: 'movie', id: 'a', name: 'Low Rated', rating: 3 }, { kind: 'movie', id: 'b', name: 'High Rated', rating: 9 }], 10)[0].id === 'b');

/* --------------------------------------------------------------- report -- */

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
