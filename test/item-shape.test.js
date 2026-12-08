/* The shape of a catalogue item, for the one field that was missing.

   A film row carried no date at all, so a film's hero could never show a year
   and the IMDb lookup had nothing but a name to work with. The panel states the
   date as `releasedate`; it is mapped here the way the series path maps its
   release, and a row that states nothing still yields nothing. */

const assert = require('assert');
const Shape = require('../lib/item-shape');
const Match = require('../lib/match');

/* --- a film with the panel's own date --- */
const withDate = Shape.movie({ stream_id: 1000, name: 'The Godfather', rating: '9.0', added: 1700000000,
  container_extension: 'mp4', releasedate: '1972-03-14' }, '/art/1.png');
assert.strictEqual(withDate.released, '1972-03-14', 'releasedate is carried as released');
assert.strictEqual(Match.yearOf(withDate), 1972, 'the year the rest of the app reads is there');
assert.strictEqual(String(withDate.released).slice(0, 4), '1972', 'the hero meta row can print it');

/* --- a film with no date at all: nothing is invented --- */
const noDate = Shape.movie({ stream_id: 1001, name: 'Library Film 001', rating: '6.4', added: 1700000000,
  container_extension: 'mp4' }, '/art/2.png');
assert.strictEqual(noDate.released, '', 'a row with no date carries an empty string');
assert.strictEqual(noDate.released ? String(noDate.released).slice(0, 4) : '', '', 'and the meta row prints no year');
assert.strictEqual(Match.yearOf(noDate), null, 'no year is read from an empty string');

/* --- the other spellings a panel uses --- */
assert.strictEqual(Shape.movie({ stream_id: 1, name: 'A', release_date: '1999-01-01' }, '').released, '1999-01-01');
assert.strictEqual(Shape.movie({ stream_id: 1, name: 'A', released: '1988-05-05' }, '').released, '1988-05-05');
assert.strictEqual(Shape.movie({ stream_id: 1, name: 'A', releasedate: '' }, '').released, '', 'an empty date stays empty');

/* --- nothing else about a film row moved --- */
assert.deepStrictEqual(Object.keys(withDate).sort(),
  ['added', 'art', 'catId', 'ext', 'id', 'kind', 'name', 'rating', 'released', 'youtube'],
  'the film shape gains the date and nothing else');

/* --- the series path is untouched --- */
const show = Shape.series({ series_id: 5000, name: 'Breaking Bad', releaseDate: '2008-01-20', rating: '8.9' }, '');
assert.strictEqual(show.released, '2008-01-20', 'a show still maps its release date');
assert.strictEqual(Shape.series({ series_id: 5001, name: 'Show 002' }, '').released, '', 'and a show with no date stays empty');

console.log('item-shape: all cases pass');
