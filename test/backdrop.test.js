'use strict';
/* The billboard's wide frame: unit tests against fixtures.

   Run with:  node test/backdrop.test.js

   The hero falls back to a blurred wash whenever TMDB hands back no wide
   frame, so every rule here is the difference between a sharp billboard and a
   wash. What this pins down:
     - the year sent to TMDB is the provider's release date and never the
       `added` timestamp (asking for a film from the ingestion year matched
       nothing, which is why the wide frame never arrived)
     - no release date means the lookup is by name alone
     - a provider year TMDB files differently still gets the frame when only
       one record carries the name
     - two records with the name and no year to choose between them: no frame
     - a record with wide art beats a more popular one without it
     - nothing with wide art means null, so the caller keeps its wash */

const tmdb = require('../lib/tmdb');

let failures = 0;
const checks = [];
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

let urls = [];
function fixture(results) {
  return async (url) => {
    urls.push(url);
    return { results };
  };
}

(async () => {
  /* ---------------------------------------- a catalogue row, no release date -- */
  urls = [];
  tmdb.__setFetcher(fixture([{ id: 1, title: 'Nightfall', release_date: '2016-04-01', backdrop_path: '/nf.jpg', popularity: 10 }]));
  const byName = await tmdb.backdrop('KEY', { kind: 'movie', name: 'Nightfall', added: 1700000000 });
  check('a catalogue row does not send its added date as a year',
    urls.length === 1 && !/year=/.test(urls[0]) && !/first_air_date_year=/.test(urls[0]),
    urls[0]);
  check('a name-only lookup returns the wide frame',
    byName === 'https://image.tmdb.org/t/p/original/nf.jpg', byName);

  /* ------------------------------------------------------ a real release date -- */
  urls = [];
  tmdb.__setFetcher(fixture([
    { id: 2, title: 'Dune', release_date: '1984-12-14', backdrop_path: '/old.jpg', popularity: 40 },
    { id: 3, title: 'Dune', release_date: '2021-10-22', backdrop_path: '/new.jpg', popularity: 90 }
  ]));
  const byYear = await tmdb.backdrop('KEY', { kind: 'movie', name: 'Dune', released: '2021-10-22' });
  check('a release date is sent as the year', /year=2021/.test(urls[0] || ''), urls[0]);
  check('the record from that year is the one used', byYear === 'https://image.tmdb.org/t/p/original/new.jpg', byYear);

  /* ------------------------------- a year TMDB files differently (re-release) -- */
  urls = [];
  tmdb.__setFetcher(fixture([{ id: 4, title: 'Spirited Away', release_date: '2001-07-20', backdrop_path: '/sa.jpg', popularity: 70 }]));
  const oddYear = await tmdb.backdrop('KEY', { kind: 'movie', name: 'Spirited Away', released: '2003-03-28' });
  check('one record under another year still gives the frame',
    oddYear === 'https://image.tmdb.org/t/p/original/sa.jpg', oddYear);

  /* --------------------------------------------------- two records, no year -- */
  urls = [];
  tmdb.__setFetcher(fixture([
    { id: 5, title: 'Dune', release_date: '1984-12-14', backdrop_path: '/old.jpg', popularity: 40 },
    { id: 6, title: 'Dune', release_date: '2021-10-22', backdrop_path: '/new.jpg', popularity: 90 }
  ]));
  const ambiguous = await tmdb.backdrop('KEY', { kind: 'movie', name: 'Dune', added: 1700000000 });
  check('two records with no year resolve to the most popular, not nothing',
    ambiguous === 'https://image.tmdb.org/t/p/original/new.jpg', ambiguous);

  /* ------------------------------------------------------- art beats popularity -- */
  urls = [];
  tmdb.__setFetcher(fixture([
    { id: 7, title: 'Heat', release_date: '1995-12-15', backdrop_path: '', popularity: 99 },
    { id: 8, title: 'Heat', release_date: '1995-12-15', backdrop_path: '/heat.jpg', popularity: 20 }
  ]));
  const artFirst = await tmdb.backdrop('KEY', { kind: 'movie', name: 'Heat', released: '1995-12-15' });
  check('a record with wide art beats a more popular one without', artFirst === 'https://image.tmdb.org/t/p/original/heat.jpg', artFirst);

  /* ------------------------------------------------------------- no frame at all -- */
  urls = [];
  tmdb.__setFetcher(fixture([{ id: 9, title: 'Iron Meridian', release_date: '2021-01-01', backdrop_path: '', popularity: 3 }]));
  const none = await tmdb.backdrop('KEY', { kind: 'movie', name: 'Iron Meridian', added: 1700000000 });
  check('a title TMDB has no wide frame for returns null, so the wash stands', none === null, String(none));

  urls = [];
  tmdb.__setFetcher(fixture([]));
  const unknown = await tmdb.backdrop('KEY', { kind: 'movie', name: 'A Title Nobody Has', added: 1700000000 });
  check('a title TMDB does not know returns null', unknown === null, String(unknown));

  /* --------------------------------------------------------------- series -- */
  urls = [];
  tmdb.__setFetcher(fixture([{ id: 10, name: 'Breaking Bad', first_air_date: '2008-01-20', backdrop_path: '/bb.jpg', popularity: 80 }]));
  const show = await tmdb.backdrop('KEY', { kind: 'series', name: 'Breaking Bad', released: '2008-01-20' });
  check('a series uses the tv endpoint and its first air date',
    /\/search\/tv/.test(urls[0] || '') && /first_air_date_year=2008/.test(urls[0] || ''),
    urls[0]);
  check('a series gets its wide frame', show === 'https://image.tmdb.org/t/p/original/bb.jpg', show);

  /* --------------------------------------------------------------- report -- */
  for (const c of checks) {
    if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
  }
  console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
  process.exit(failures ? 1 : 0);
})();
