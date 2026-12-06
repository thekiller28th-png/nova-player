'use strict';
/* The id index on disk: a title resolved once is not resolved again, across
   restarts. The cold read is what the picker pays six seconds for, and the id
   is the part of it that never changes.

   Run with:  node test/imdb-index.test.js

   What it pins down:
     - a title that resolved is written to the file, keyed as the memory map is
       keyed, so the year is part of the entry and a remake is a different one
     - a fresh launch that loads the file resolves the title without a request
     - a missing file, a damaged file and a row with a bad id are an empty index,
       never an error and never a bad id */

const fs = require('fs');
const os = require('os');
const path = require('path');
const imdb = require('../lib/imdb.js');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-index-'));
const file = path.join(dir, 'imdb-ids.json');

let fetches = 0;
const payload = { d: [{ id: 'tt0133093', l: 'Index Probe', y: 2020, qid: 'movie' }] };
imdb.__setDeps({ fetchJson: async () => { fetches++; return payload; } });

(async () => {
  imdb.__reset();
  check('with no file set, a write is a no-op, not a crash', imdb.saveIndex() === false);
  check('no file yet reads as an empty index', imdb.loadIndex(file) === 0);

  imdb.loadIndex(file);
  const first = await imdb.findTconst('Index Probe', 2020, 500, 1);
  check('the title resolves from the suggestion endpoint', first === 'tt0133093', String(first));
  check('and it cost exactly one request', fetches === 1, fetches + ' requests');

  check('the index is written', imdb.saveIndex() === true && fs.existsSync(file));
  const body = JSON.parse(fs.readFileSync(file, 'utf8'));
  const pair = (body.ids || []).find((p) => p[0] === 'index probe|2020');
  check('keyed as the memory map is keyed, year included', !!pair && pair[1] === 'tt0133093',
    JSON.stringify(body.ids));

  /* A new launch: memory empty, file on disk. */
  imdb.__reset();
  imdb.loadIndex(file);
  const before = fetches;
  const again = await imdb.findTconst('Index Probe', 2020, 500, 1);
  check('a resolved title is not resolved again', again === 'tt0133093' && fetches === before,
    fetches + ' requests');
  check('and it reports the same reason it did the first time', imdb.lookupReason() === 'ok');

  /* The year is part of the key: another year is another question. */
  const other = await imdb.findTconst('Index Probe', 1999, 500, 1);
  check('another year is another entry and is asked again', fetches === before + 1,
    fetches + ' requests');

  /* The file's own robustness. */
  fs.writeFileSync(file, 'not json at all');
  imdb.__reset();
  check('a damaged index reads as empty, not as an error', imdb.loadIndex(file) === 0);

  fs.writeFileSync(file, JSON.stringify({ v: 1, ids: [['a|2020', 'not-an-id'], ['b|2020', 'tt1234567'], 'junk'] }));
  imdb.__reset();
  check('only well-formed ids are kept', imdb.loadIndex(file) === 1);
  const kept = await imdb.findTconst('B', 2020, 500, 1);
  check('and the kept one answers without a request', kept === 'tt1234567' && fetches === before + 1,
    kept + ' after ' + fetches + ' requests');

  /* ---- the signed playback URL store ---- */
  const urls = path.join(dir, 'imdb-urls.json');
  const now = Date.now();
  imdb.__reset();
  check('an empty url store reads as nothing yet', imdb.loadUrlStore(urls) === 0);
  imdb.__cache().set('tt5550001', { tconst: 'tt5550001', videoId: 'vi1', hls: 'https://media/x.m3u8', mp4: '', ext: 'm3u8', expiresAt: now + 3600 * 1000 });
  imdb.__cache().set('tt5550002', { tconst: 'tt5550002', videoId: 'vi2', hls: '', mp4: 'https://media/y.mp4', ext: 'mp4', expiresAt: now - 1000 });
  check('the url store writes', imdb.saveUrlStore() === true && fs.existsSync(urls));
  const written = JSON.parse(fs.readFileSync(urls, 'utf8')).urls || [];
  check('a live entry is written', written.some((p) => p[0] === 'tt5550001'));
  check('an expired entry is not written', !written.some((p) => p[0] === 'tt5550002'), JSON.stringify(written.map((p) => p[0])));

  imdb.__reset();
  check('loading the url store restores the live entry', imdb.loadUrlStore(urls) === 1);
  const beforeResolve = fetches;
  const played = await imdb.resolve({ tconst: 'tt5550001' }, { deadlineMs: 200 });
  check('a title played once is played again with no read', played && played.ok === true && played.cached === true && fetches === beforeResolve,
    JSON.stringify(played));
  check('and it is the same URL that was stored', played && played.hls === 'https://media/x.m3u8');

  fs.writeFileSync(urls, 'not json');
  imdb.__reset();
  check('a damaged url store reads as empty, not as an error', imdb.loadUrlStore(urls) === 0);

  fs.rmSync(dir, { recursive: true, force: true });
  for (const c of checks) {
    if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
  }
  console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
  process.exit(failures ? 1 : 0);
})();
