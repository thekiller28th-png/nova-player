'use strict';
/* The logo matcher, against fixed fixtures: no network, no key.

   The rule under test is the same one the trailer lookup uses. A mark is used
   only when the record is certain: exact title, the same year, and when two
   records carry both, exactly one corroborated by runtime or a credited name.
   No year means nothing can be confirmed, so nothing is drawn. */
const tmdb = require('../lib/tmdb');

let fails = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  got=' + JSON.stringify(got) + ' want=' + JSON.stringify(want)));
};

const LOGO = '/abc123.png';
const SVG = '/def456.svg';
const png = (path, votes) => ({ file_path: path, vote_average: votes, vote_count: 10, iso_639_1: 'en' });

function fixture(routes) {
  tmdb.__setFetcher(async (url) => {
    for (const [test, body] of routes) if (url.indexOf(test) !== -1) return body;
    throw new Error('unexpected ' + url);
  });
  /* The pixel check downloads the file; a fixture that is not a PNG leaves the
     verdict unknown, which is "leave the mark alone". */
  tmdb.__setImageFetcher(async () => { throw new Error('no bytes in fixtures'); });
}

const DUNE = { kind: 'movie', name: 'Dune: Part Two', released: '2024-02-27', duration: '2:46:00' };

(async () => {
  fixture([
    ['/search/movie', { results: [{ id: 693134, title: 'Dune: Part Two', release_date: '2024-02-27' }] }],
    ['/movie/693134/images', { logos: [png(LOGO, 6.2)] }]
  ]);
  const one = await tmdb.logo('k', DUNE);
  eq('exact title and year draws the mark', one && one.path, LOGO);
  eq('the mark carries both sizes', !!(one && one.url && one.heroUrl), true);
  eq('the record id comes back for the badge', one && one.tmdbId, 693134);

  fixture([
    ['/search/movie', { results: [{ id: 1, title: 'Dune: Part Two', release_date: '2021-10-01' }] }],
    ['/movie/1/images', { logos: [png(LOGO, 9)] }]
  ]);
  eq('a different year draws nothing', await tmdb.logo('k', DUNE), null);

  eq('no year in the provider data draws nothing', await tmdb.logo('k', { kind: 'movie', name: 'Dune: Part Two' }), null);

  fixture([
    ['/search/movie', { results: [{ id: 1, title: 'Dune', release_date: '2024-01-01' }] }],
    ['/movie/1/images', { logos: [png(LOGO, 9)] }]
  ]);
  eq('a title that only nearly matches draws nothing', await tmdb.logo('k', DUNE), null);

  fixture([
    ['/search/movie', { results: [
      { id: 1, title: 'Dune: Part Two', release_date: '2024-02-27' },
      { id: 2, title: 'Dune: Part Two', release_date: '2024-03-01' }] }],
    ['/movie/1?', { id: 1, runtime: 166 }],
    ['/movie/2?', { id: 2, runtime: 94 }],
    ['/movie/2/images', { logos: [png('/wrong.png', 9)] }],
    ['/movie/1/images', { logos: [png(LOGO, 9)] }]
  ]);
  eq('two records, one corroborated by runtime: that one wins', (await tmdb.logo('k', DUNE)).path, LOGO);

  fixture([
    ['/search/movie', { results: [
      { id: 1, title: 'Dune: Part Two', release_date: '2024-02-27' },
      { id: 2, title: 'Dune: Part Two', release_date: '2024-03-01' }] }],
    ['/movie/1?', { id: 1, runtime: 94 }],
    ['/movie/2?', { id: 2, runtime: 94 }]
  ]);
  eq('two records, neither corroborated: nothing', await tmdb.logo('k', DUNE), null);

  fixture([
    ['/search/movie', { results: [{ id: 3, title: 'Dune: Part Two', release_date: '2024-02-27' }] }],
    ['/movie/3/images', { logos: [png(SVG, 9)] }]
  ]);
  eq('an svg-only mark draws nothing', await tmdb.logo('k', DUNE), null);

  fixture([
    ['/search/movie', { results: [{ id: 4, title: 'Dune: Part Two', release_date: '2024-02-27' }] }],
    ['/movie/4/images', { logos: [] }]
  ]);
  eq('a record with no png mark draws nothing', await tmdb.logo('k', DUNE), null);

  fixture([['/search/movie', { results: [] }]]);
  eq('no record draws nothing', await tmdb.logo('k', DUNE), null);

  eq('no key draws nothing', await tmdb.logo('', DUNE), null);

  console.log(fails ? '\n' + fails + ' failed' : '\nall logo matcher cases pass');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
