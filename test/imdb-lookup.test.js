'use strict';
/* Why a name lookup ended the way it did. No framework, no network:
   `node test/imdb-lookup.test.js`.

   findTconst returns a tconst or nothing, and nothing has two meanings: IMDb
   answered and has no such title, or IMDb was never reached at all. The picker
   used to paint both as "No IMDb match for this title", which is a statement
   about the title that the app cannot make when the request never left. The
   reason now rides beside the return value. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const imdb = require('../lib/imdb');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
function countIn(src, needle) { return src.split(needle).length - 1; }

let passed = 0, failed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log('  ok   ' + name); },
    (e) => { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
  );
}

function stub(fetchJson) {
  imdb.__reset();
  imdb.__setDeps({ fetchJson: fetchJson });
}

const SUGGEST_INCEPTION = { d: [{ id: 'tt1375666', l: 'Inception', y: 2010, qid: 'movie' }] };

(async function run() {
  console.log('lookup reason');

  await ok('every attempt throwing is unreachable, not a statement about the title', async () => {
    stub(async () => { throw new Error('getaddrinfo ENOTFOUND suggest.imdb.com'); });
    const t = await imdb.findTconst('Inception', 2010, 50, 2);
    assert.strictEqual(t, null, 'no tconst expected');
    assert.strictEqual(imdb.lookupReason(), 'unreachable', imdb.lookupReason());
  });

  await ok('a refusal that throws is unreachable too', async () => {
    stub(async () => { throw new Error('HTTP 403'); });
    await imdb.findTconst('Inception', 2010, 50, 1);
    assert.strictEqual(imdb.lookupReason(), 'unreachable');
  });

  await ok('an answer with nothing that matches is no-match', async () => {
    stub(async () => ({ d: [{ id: 'tt0111161', l: 'The Shawshank Redemption', y: 1994, qid: 'movie' }] }));
    const t = await imdb.findTconst('Inception', 2010, 50, 2);
    assert.strictEqual(t, null);
    assert.strictEqual(imdb.lookupReason(), 'no-match', imdb.lookupReason());
  });

  await ok('an empty answer is no-match', async () => {
    stub(async () => ({ d: [] }));
    await imdb.findTconst('Inception', 2010, 50, 2);
    assert.strictEqual(imdb.lookupReason(), 'no-match');
  });

  await ok('a match is ok', async () => {
    stub(async () => SUGGEST_INCEPTION);
    const t = await imdb.findTconst('Inception', 2010, 50, 2);
    assert.strictEqual(t, 'tt1375666');
    assert.strictEqual(imdb.lookupReason(), 'ok');
  });

  await ok('a remembered answer is ok without asking again', async () => {
    stub(async () => SUGGEST_INCEPTION);
    const first = await imdb.findTconst('Inception', 2010, 50, 2);
    assert.strictEqual(first, 'tt1375666');
    /* the same process, the endpoint now unreachable: the remembered answer
       still stands and is still called ok */
    imdb.__setDeps({ fetchJson: async () => { throw new Error('should not be called'); } });
    const t = await imdb.findTconst('Inception', 2010, 50, 2);
    assert.strictEqual(t, 'tt1375666', 'the remembered answer is used');
    assert.strictEqual(imdb.lookupReason(), 'ok');
  });

  await ok('two candidates the year cannot separate is no-match, never a guess', async () => {
    stub(async () => ({ d: [
      { id: 'tt1111111', l: 'Inception', y: 2010, qid: 'movie' },
      { id: 'tt2222222', l: 'Inception', y: 2010, qid: 'movie' }
    ] }));
    const t = await imdb.findTconst('Inception', 2010, 50, 2);
    assert.strictEqual(t, null, 'a coin toss is not an answer');
    assert.strictEqual(imdb.lookupReason(), 'no-match');
  });

  await ok('an empty name never asks and is not called a no-match', async () => {
    let called = 0;
    stub(async () => { called++; return SUGGEST_INCEPTION; });
    const t = await imdb.findTconst('', 2010, 50, 2);
    assert.strictEqual(t, null);
    assert.strictEqual(called, 0, 'nothing was asked');
    assert.strictEqual(imdb.lookupReason(), 'no-name', 'the app had nothing to ask about');
  });

  await ok('the reader is exported', () => {
    assert.strictEqual(typeof imdb.lookupReason, 'function');
  });

  console.log('wiring');

  const main = read('main.js');
  const player = read('renderer/js/player.js');
  check('both gallery handlers ask the reason, not a blanket no-match', countIn(main, 'reason: lookupFailReason()') === 2);
  check('the reason only reports unreachable when the lookup said so',
    /if \(why === 'unreachable'\) return 'unreachable'/.test(main));
  check('the panel has a third sentence for a lookup that never landed',
    /'unreachable' \? 'Could not reach IMDb'/.test(player));
  check('the panel still says no match when IMDb answered',
    /'No IMDb match for this title'/.test(player));
  check('the panel says plainly when there was nothing to look up',
    /'no-name' \? 'Nothing to look up for this title'/.test(player));
  check('the main process passes the no-name reason through',
    /why === 'no-name'\) return 'no-name'/.test(main));
  check('a catalogue item with no year is enriched before the trailer is asked for',
    /!\(item\.year \|\| item\.released\)/.test(read('renderer/js/app.js')));
  check('the panel keeps the way on for a failed lookup',
    countIn(player, 'id="pk-imdb"') === 1 && countIn(player, 'id="pk-again"') === 1);

  function check(name, cond) {
    if (cond) { passed++; console.log('  ok   ' + name); }
    else { failed++; console.log('  FAIL ' + name); }
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
