'use strict';
/* The TMDB side of "More like this": unit tests against fixtures.

   Run with:  node test/related.test.js

   No network: lib/related.js takes an injected fetcher, the same hook the
   trailer tests use. What this pins down:
     - the title has to resolve exactly (name, and year when the provider
       gives one); two records sharing the name and year mean no answer
     - candidates come back in TMDB's order: recommendations, then similar,
       then the director's and the lead actor's other work
     - the title itself is never one of its own candidates
     - an actor's credits are read from `cast`, a director's from `crew` with
       job Director
     - a failed lookup is an empty list, never an exception
     - a second call for the same title is served from the cache */

const R = require('../lib/related');

let failures = 0;
const checks = [];
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const REC_A = { id: 1001, title: 'Interstellar', release_date: '2014-11-05', vote_average: 8.4, vote_count: 30000, poster_path: '/a.jpg' };
const REC_B = { id: 1002, title: 'The Prestige', release_date: '2006-10-20', vote_average: 8.2, vote_count: 24000 };
const SIM_C = { id: 1003, title: 'Memento', release_date: '2000-10-11', vote_average: 8.1, vote_count: 21000 };
const SELF = { id: 27205, title: 'Inception', release_date: '2010-07-16' };
const NOLAN = { id: 525, media_type: 'movie', title: 'Dunkirk', release_date: '2017-07-19', vote_count: 18000, job: 'Director' };
const LEO = { id: 2004, media_type: 'movie', title: 'Titanic', release_date: '1997-11-18', vote_count: 25000 };

let calls = [];
function fixture(opts) {
  const o = opts || {};
  return async (url) => {
    calls.push(url);
    if (url.indexOf('/search/movie') >= 0) {
      if (o.search) return o.search;
      return { results: [{ id: 27205, title: 'Inception', release_date: '2010-07-16' }] };
    }
    if (url.indexOf('/movie/27205') >= 0) {
      return {
        id: 27205,
        title: 'Inception',
        genres: [{ name: 'Science Fiction' }, { name: 'Thriller' }],
        credits: {
          cast: [{ id: 6193, name: 'Leonardo DiCaprio' }, { id: 1234, name: 'Elliot Page' }],
          crew: [{ id: 525, name: 'Christopher Nolan', job: 'Director' }]
        },
        recommendations: { results: [SELF, REC_A, REC_B] },
        similar: { results: [REC_B, SIM_C] }
      };
    }
    if (url.indexOf('/person/525/combined_credits') >= 0) return { crew: [NOLAN], cast: [] };
    if (url.indexOf('/person/6193/combined_credits') >= 0) return { cast: [LEO], crew: [] };
    throw new Error('unexpected request ' + url);
  };
}

(async () => {
  /* ------------------------------------------------------------ happy path -- */
  R.__setFetcher(fixture());
  calls = [];
  const got = await R.related('KEY', { kind: 'movie', name: 'Inception', released: '2010-07-16' });

  check('the title resolves', got.found === true, got.reason);
  check('the resolved record is the one on screen', got.tmdbId === 27205, got.tmdbId);
  check('candidates keep TMDB order',
    got.entries.map((e) => e.title).join(',') === 'Interstellar,The Prestige,Memento,Dunkirk,Titanic',
    got.entries.map((e) => e.title).join(','));
  check('a title listed twice appears once',
    got.entries.filter((e) => e.title === 'The Prestige').length === 1);
  check('the title on screen is not its own candidate', !got.entries.some((e) => e.id === 27205));
  check('candidates carry the year and the kind',
    got.entries[0].year === 2014 && got.entries[0].kind === 'movie',
    got.entries[0].year + '/' + got.entries[0].kind);
  check('candidates carry a poster when TMDB has one',
    got.entries[0].poster === 'https://image.tmdb.org/t/p/w342/a.jpg', got.entries[0].poster);
  check('the director is named', got.director === 'Christopher Nolan', got.director);
  check('the cast is carried for the local pass', got.cast[0] === 'Leonardo DiCaprio', got.cast.join(','));
  check('genres are carried', got.genres.indexOf('science fiction') >= 0, got.genres.join(','));
  check('the counts say where the candidates came from',
    got.counts.recommendations === 3 && got.counts.similar === 2 && got.counts.people === 2,
    JSON.stringify(got.counts));

  const n = calls.length;
  const again = await R.related('KEY', { kind: 'movie', name: 'Inception', released: '2010-07-16' });
  check('a second call for the same title is cached', calls.length === n && again.tmdbId === 27205, calls.length - n);

  /* ------------------------------------------------------------ the year -- */
  R.__setFetcher(fixture({ search: { results: [{ id: 27205, title: 'Inception', release_date: '2010-07-16' }] } }));
  const wrongYear = await R.related('KEY', { kind: 'movie', name: 'Inception', released: '2009-01-01' });
  check('a year that disagrees resolves to nothing', wrongYear.found === false, wrongYear.reason);

  R.__setFetcher(fixture({ search: { results: [
    { id: 1, title: 'Dune', release_date: '1984-12-14' },
    { id: 2, title: 'Dune', release_date: '2021-10-22' }
  ] } }));
  const noYear = await R.related('KEY', { kind: 'movie', name: 'Dune' });
  check('two records sharing the name mean no answer', noYear.found === false, noYear.reason);

  R.__setFetcher(fixture({ search: { results: [{ id: 3, title: 'Inception: The Cobol Job', release_date: '2010-12-07' }] } }));
  const otherName = await R.related('KEY', { kind: 'movie', name: 'Inception', released: '2010-07-16' });
  check('a near name is not the title', otherName.found === false, otherName.reason);

  /* ------------------------------------------------------------- failures -- */
  R.__setFetcher(async () => { throw new Error('tmdb 500'); });
  const broken = await R.related('KEY', { kind: 'movie', name: 'Heat', released: '1995-12-15' });
  check('a failed lookup is an empty list, not an exception',
    broken.found === false && broken.entries.length === 0 && broken.reason === 'error', broken.reason);

  const noKey = await R.related('', { kind: 'movie', name: 'Heat' });
  check('no key is reported as such', noKey.found === false && noKey.reason === 'no-key', noKey.reason);

  /* A person lookup that fails must not lose the lists that did arrive. */
  R.__setFetcher(async (url) => {
    if (url.indexOf('/person/') >= 0) throw new Error('person failed');
    return fixture()(url);
  });
  const partial = await R.related('KEY', { kind: 'movie', name: 'Inception', released: '2010-07-16' });
  check('a failed person lookup keeps the recommendations',
    partial.found === true && partial.entries.map((e) => e.title).join(',') === 'Interstellar,The Prestige,Memento',
    partial.entries.map((e) => e.title).join(','));

  /* --------------------------------------------------------------- series -- */
  R.__setFetcher(async (url) => {
    calls.push(url);
    if (url.indexOf('/search/tv') >= 0) return { results: [{ id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20' }] };
    if (url.indexOf('/tv/1396') >= 0) {
      return {
        id: 1396,
        name: 'Breaking Bad',
        genres: [{ name: 'Drama' }, { name: 'Crime' }],
        created_by: [{ id: 66633, name: 'Vince Gilligan' }],
        credits: { cast: [{ id: 84497, name: 'Bryan Cranston' }], crew: [] },
        recommendations: { results: [{ id: 60059, name: 'Better Call Saul', first_air_date: '2015-02-08', media_type: 'tv' }] },
        similar: { results: [] }
      };
    }
    if (url.indexOf('/person/66633/combined_credits') >= 0) return { crew: [{ id: 1438, media_type: 'tv', name: 'The X-Files', first_air_date: '1993-09-10', vote_count: 5000, job: 'Writer' }], cast: [] };
    if (url.indexOf('/person/84497/combined_credits') >= 0) return { cast: [{ id: 1438, media_type: 'tv', name: 'Malcolm in the Middle', first_air_date: '2000-01-09', vote_count: 3000 }], crew: [] };
    throw new Error('unexpected request ' + url);
  });
  const show = await R.related('KEY', { kind: 'series', name: 'Breaking Bad', released: '2008-01-20' });
  check('a series resolves through the tv endpoints', show.found === true && show.kind === 'tv', show.kind);
  check('a series candidate carries the series kind', show.entries[0].kind === 'series', show.entries[0].kind);
  check('the creator is named for a series', show.director === 'Vince Gilligan', show.director);
  check('a writer credit is not the creator\'s directed work',
    !show.entries.some((e) => e.title === 'The X-Files'),
    show.entries.map((e) => e.title).join(','));
  check('the lead actor\'s other shows are included',
    show.entries.some((e) => e.title === 'Malcolm in the Middle'),
    show.entries.map((e) => e.title).join(','));

  /* --------------------------------------------------------------- report -- */
  for (const c of checks) {
    if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
  }
  console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
  process.exit(failures ? 1 : 0);
})();
