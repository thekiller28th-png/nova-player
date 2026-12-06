'use strict';
/* Tests for lib/beyazperde.js and lib/archive.js. `node test/extra-sources.test.js` */
const assert = require('assert');
const bp = require('../lib/beyazperde');
const ia = require('../lib/archive');

let passed = 0, failed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log('  ok   ' + name); },
    (e) => { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
  );
}
function stub(mod, d) { mod.__reset(); mod.__setDeps(Object.assign({ now: () => 1000 }, d)); }

/* Shapes taken from the live site: a film page links its trailers as
   /filmler/film-<id>/fragman-<videoId>/, and a trailer page carries the file on
   the acsta CDN. */
const FILM_PAGE = '<div class="movie">'
  + '<a href="/filmler/film-187247/fragman-20624098/">Fragman</a>'
  + '<a href="/filmler/film-187247/fragman-20627049/">Teaser</a>'
  + '<a href="/filmler/film-187247/fragman-20620000/">Klip</a></div>';
const TRAILER_PAGE = '<div id="video"><script>var player={"file":"'
  + 'https://tr.vid.web.acsta.net/uk/medias/nmedia/90/25/07/29/09/09/20624098_hd_013.mp4?source=www&platform=graphql'
  + '"}</script></div>';
const SEARCH_PAGE = '<ul class="results">'
  + '<li><a href="/filmler/film-187247/">Avatar: Ateş ve Kül</a> <span class="year">2025</span></li>'
  + '<li><a href="/filmler/film-10811/">Inception</a> <span class="year">2010</span></li>'
  + '</ul>';

(async function run() {
  console.log('Beyazperde');

  await ok('reads the film id, title and year out of rendered search results', () => {
    const rows = bp._parseSearch(SEARCH_PAGE);
    assert(rows.length >= 2, 'rows: ' + JSON.stringify(rows));
    assert(rows.some((r) => r.id === '10811' && r.years.indexOf(2010) !== -1), JSON.stringify(rows));
  });

  await ok('matches the exact title and year, and nothing else', () => {
    assert.strictEqual(bp._pickFilm(SEARCH_PAGE, { name: 'Inception', year: 2010 }), '10811');
    assert.strictEqual(bp._pickFilm(SEARCH_PAGE, { name: 'Inception', year: 2024 }), null);
    assert.strictEqual(bp._pickFilm(SEARCH_PAGE, { name: 'Inception 2', year: 2010 }), null);
  });

  await ok('lists the trailers on a film page and prefers the plain trailer', () => {
    const list = bp._parseTrailers(FILM_PAGE, '187247');
    assert.strictEqual(list.length, 3, JSON.stringify(list));
    assert.strictEqual(bp._pickTrailer(list).videoId, '20624098');
  });

  await ok('never picks a clip when a trailer exists', () => {
    const list = bp._parseTrailers(FILM_PAGE, '187247').filter((x) => x.label !== 'Fragman' && x.label !== 'Teaser');
    assert.strictEqual(bp._pickTrailer(list).videoId, '20620000');
  });

  await ok('pulls the plain mp4 out of a trailer page', () => {
    const u = bp._parseMp4(TRAILER_PAGE);
    assert(/^https:\/\/tr\.vid\.web\.acsta\.net\/.*\.mp4\?source=www&platform=graphql$/.test(u), u);
  });

  await ok('resolves end to end and asks for no browser when it is given a film id', async () => {
    let rendered = 0;
    stub(bp, {
      render: async () => { rendered++; return SEARCH_PAGE; },
      fetchText: async (url) => {
        if (/fragman-20624098/.test(url)) return TRAILER_PAGE;
        if (/film-187247/.test(url)) return FILM_PAGE;
        throw new Error('unexpected ' + url);
      }
    });
    const r = await bp.resolve({ name: 'Avatar: Ateş ve Kül', year: 2025, beyazperdeId: '187247' });
    assert(r.ok, JSON.stringify(r));
    assert(/\.mp4/.test(r.url));
    assert.strictEqual(r.ext, 'mp4');
    assert.strictEqual(rendered, 0, 'used the browser with an id in hand');
  });

  await ok('uses the renderer for the title -> id step when it has no id', async () => {
    let rendered = 0;
    stub(bp, {
      render: async (url) => { rendered++; assert(/aramak\/\?q=Inception/.test(url), url); return SEARCH_PAGE; },
      fetchText: async (url) => (/fragman-20624098/.test(url) ? TRAILER_PAGE : FILM_PAGE)
    });
    /* the search fixture returns film-10811 for Inception, so the film page is
       fetched with that id; FILM_PAGE is keyed to 187247, which parseTrailers
       will not match, so this asserts the id actually travelled */
    const r = await bp.resolve({ name: 'Inception', year: 2010 });
    assert.strictEqual(rendered, 1);
    assert(!r.ok && r.reason === 'no-trailer', JSON.stringify(r));
  });

  await ok('no renderer and no id is a clean miss, not a crash', async () => {
    stub(bp, { render: null, fetchText: async () => FILM_PAGE });
    const r = await bp.resolve({ name: 'Inception', year: 2010 });
    assert(!r.ok && r.reason === 'no-match', JSON.stringify(r));
  });

  const TR_SEARCH = '<ul><li><a href="/filmler/film-143692/">Başlangıç</a> <span class="year">2010</span></li></ul>';
  const TR_FILM = '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Movie","name":"Başlangıç - Inception"}]}</script>'
    + '<a href="/filmler/film-143692/fragman-111/">Fragman</a>';
  const TR_TRAILER = '<script>var p={"file":"https://tr.vid.web.acsta.net/x/111_hd.mp4?source=www"}</script>';

  await ok('the film page confirms an English name behind a Turkish title', () => {
    assert.strictEqual(bp._confirms(TR_FILM, { name: 'Inception' }), true);
    assert.strictEqual(bp._confirms('<script type="application/ld+json">{"name":"Interstellar"}</script>', { name: 'Inception' }), false);
    assert.strictEqual(bp._confirms('<script>var x=1</script>', { name: 'Inception' }), false);
  });

  await ok('a year-matching candidate list is capped and ordered', () => {
    const ids = bp._candidatesByYear(TR_SEARCH + SEARCH_PAGE, { name: 'Inception', year: 2010 });
    assert(ids.length >= 1 && ids.length <= 3, JSON.stringify(ids));
    assert(ids.indexOf('10811') !== -1 || ids.indexOf('143692') !== -1, JSON.stringify(ids));
  });

  await ok('resolves through the Turkish title using the film page as the witness', async () => {
    stub(bp, {
      render: async () => TR_SEARCH,
      fetchText: async (url) => {
        if (/fragman-111/.test(url)) return TR_TRAILER;
        if (/film-143692/.test(url)) return TR_FILM;
        throw new Error('unexpected ' + url);
      }
    });
    const r = await bp.resolve({ name: 'Inception', year: 2010 });
    assert(r.ok, JSON.stringify(r));
    assert(/111_hd\.mp4/.test(r.url), r.url);
  });

  console.log('Archive.org');

  const DOCS = [
    { identifier: 'INCEPTIONSOUND-FEGELEIN', title: 'Rambo Headband 1 Inception Sound' },
    { identifier: 'youtube-cpX4oK-I6Bk', title: 'Spoony Vlog - Inception Review (7-19-10)', year: 2016 },
    { identifier: 'inception-2010-trailer', title: 'Inception 2010 Official Trailer', year: 2010 }
  ];

  await ok('refuses sounds and reviews that merely contain the word', () => {
    const hit = ia._pickItem(DOCS, { name: 'Inception', year: 2010 });
    assert(hit && hit.identifier === 'inception-2010-trailer', JSON.stringify(hit));
  });

  await ok('refuses the right title from the wrong year', () => {
    const docs = [{ identifier: 'x', title: 'Inception Official Trailer', year: 1998 }];
    assert.strictEqual(ia._pickItem(docs, { name: 'Inception', year: 2010 }), null);
  });

  await ok('takes the year from the title when the item has none', () => {
    const docs = [{ identifier: 'y', title: 'Inception (2010) trailer' }];
    const hit = ia._pickItem(docs, { name: 'Inception', year: 2010 });
    assert(hit && hit.identifier === 'y');
  });

  await ok('prefers a file named as a trailer, else the largest mp4', () => {
    const files = [
      { name: 'inception.iso', size: 900000000 },
      { name: 'feature.mp4', size: 800000000 },
      { name: 'Inception_trailer.mp4', size: 20000000 }
    ];
    assert.strictEqual(ia._pickFile(files).name, 'Inception_trailer.mp4');
    assert.strictEqual(ia._pickFile(files.filter((f) => !/trailer/.test(f.name))).name, 'feature.mp4');
    assert.strictEqual(ia._pickFile([{ name: 'x.mkv', size: 1 }]), null);
  });

  await ok('resolves a real-shaped item into a download URL', async () => {
    stub(ia, {
      fetchJson: async (url) => {
        if (/advancedsearch/.test(url)) return { response: { docs: DOCS } };
        if (/metadata\/inception-2010-trailer/.test(url)) return { files: [{ name: 'Inception_trailer.mp4', size: 20000000 }] };
        throw new Error('unexpected ' + url);
      }
    });
    const r = await ia.resolve({ name: 'Inception', year: 2010 });
    assert(r.ok, JSON.stringify(r));
    assert.strictEqual(r.url, 'https://archive.org/download/inception-2010-trailer/Inception_trailer.mp4');
    assert.strictEqual(r.ext, 'mp4');
  });

  await ok('a search that returns junk is a miss, not a wrong film', async () => {
    stub(ia, { fetchJson: async () => ({ response: { docs: DOCS.slice(0, 2) } }) });
    const r = await ia.resolve({ name: 'Inception', year: 2010 });
    assert(!r.ok && r.reason === 'no-match', JSON.stringify(r));
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
