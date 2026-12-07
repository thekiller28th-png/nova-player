'use strict';
/* What the player says when a stream will not play.

   Run with:  node test/stream-error.test.js

   The panel is the first thing he sees when his provider hiccups, so the
   guarantee is about the words and about the button under them:
     - one short sentence per outcome, in plain language, never engine text
     - a failure a retry cannot fix never offers a retry
     - a decode failure never says the provider failed to deliver
     - all three engines reach the same set of sentences
     - try again waits instead of re-attaching in the same tick
     - the internals stay behind a chord, not in the panel */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const checks = [];
let failures = 0;
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const player = read('renderer/js/player.js');
const html = read('renderer/index.html');
const lib = read('lib/stream-error.js');

function countIn(src, needle) { return src.split(needle).length - 1; }
function body(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return '';
  const start = src.indexOf('{', at + signature.length);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  return src.slice(start);
}

const sandbox = { window: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(lib, sandbox, { filename: 'lib/stream-error.js' });
const S = sandbox.window.StreamError;

/* ------------------------------------------------------------ the words -- */

const keys = Object.keys(S.outcomes);
check('there is a fixed set of outcomes', keys.length === 5, keys.join(','));
check('every outcome can be looked up', keys.every((k) => S.get(k) && S.get(k).key === k));
check('an unknown key falls back to something sayable', S.get('nonsense').key === 'refused');

for (const k of keys) {
  const o = S.get(k);
  check(k + ': has a title', typeof o.title === 'string' && o.title.length > 0);
  check(k + ': has one short sentence', typeof o.body === 'string' && o.body.length > 0 && o.body.length < 130, o.body && o.body.length);
  check(k + ': ends in a full stop', /\.$/.test(o.body), o.body);
  check(k + ': one sentence only', (o.body.match(/\./g) || []).length <= 2, o.body);
  check(k + ': no exclamation mark', o.body.indexOf('!') < 0);
  check(k + ': no apology and no please', !/sorry|apolog|please/i.test(o.body));
  check(k + ': no engine text', !/hls|mpegts|manifest|mse|codec|http|\b4\d\d\b|object object/i.test(o.body + ' ' + o.title), o.body);
  check(k + ': says something about retrying', typeof o.retry === 'boolean');
}

check('the decode sentence never blames the provider',
  !/provider/i.test(S.get('format').body), S.get('format').body);
check('the decode sentence says the file, not the stream',
  /file|format/i.test(S.get('format').body), S.get('format').body);
check('a connection limit names the limit', /connection limit/i.test(S.get('limit').body), S.get('limit').body);
check('a connection limit says what to do', /close another stream|wait/i.test(S.get('limit').body), S.get('limit').body);
check('unreachable says it could not be reached', /could not be reached/i.test(S.get('unreachable').body), S.get('unreachable').body);
check('gone says the title is gone', /no longer available/i.test(S.get('gone').body), S.get('gone').body);

/* ------------------------------------------------------- the retry rule -- */

check('a network failure can be retried', S.retryable('unreachable') === true);
check('a connection limit can be retried', S.retryable('limit') === true);
check('a title that is gone is not retried', S.retryable('gone') === false);
check('a decode failure is not retried', S.retryable('format') === false);
check('an unreadable refusal is not retried', S.retryable('refused') === false);

/* ------------------------------------------------------ what an element -- */

check('element 2 is a network failure', S.fromElement(2) === 'unreachable', S.fromElement(2));
check('element 3 is a decode failure', S.fromElement(3) === 'format', S.fromElement(3));
check('element 4 is the bucket that cannot be split', S.fromElement(4) === 'refused', S.fromElement(4));
check('element 1 (aborted) is not called a provider fault', S.fromElement(1) === 'refused', S.fromElement(1));
check('no code at all still says something', S.fromElement(undefined) === 'refused');

/* ---------------------------------------------------------- what hls.js -- */

check('a timeout is unreachable', S.fromHls({ type: 'networkError', details: 'manifestLoadTimeOut' }) === 'unreachable');
check('a 403 with no body is a connection limit', S.fromHls({ type: 'networkError', details: 'manifestLoadError', response: { code: 403 } }) === 'limit');
check('a 403 that says max connections is a connection limit',
  S.fromHls({ type: 'networkError', details: 'manifestLoadError', response: { code: 403, text: 'maximum connections reached' } }) === 'limit');
check('a 403 that says blocked is not called a limit',
  S.fromHls({ type: 'networkError', details: 'manifestLoadError', response: { code: 403, text: 'account blocked' } }) === 'refused');
check('a 404 is gone', S.fromHls({ type: 'networkError', details: 'manifestLoadError', response: { code: 404 } }) === 'gone');
check('a 500 is unreachable', S.fromHls({ type: 'networkError', details: 'manifestLoadError', response: { code: 500 } }) === 'unreachable');
check('a refused connection with no response is unreachable', S.fromHls({ type: 'networkError', details: 'manifestLoadError' }) === 'unreachable');
check('a media error is a format failure', S.fromHls({ type: 'mediaError', details: 'bufferAppendError' }) === 'format');
check('a mux error is a format failure', S.fromHls({ type: 'muxError', details: 'muxerAppendCallbackError' }) === 'format');
check('a playlist that is not a playlist is a refusal', S.fromHls({ type: 'networkError', details: 'manifestParsingError' }) === 'refused');
check('nothing at all is a refusal', S.fromHls(null) === 'refused');

/* --------------------------------------------------------- what mpegts -- */

check('a .ts network error is retryable', S.fromMpegts('NetworkError') === 'unreachable');
check('a .ts network exception is retryable', S.fromMpegts('NetworkException') === 'unreachable');
check('a .ts media error is a format failure', S.fromMpegts('MediaError') === 'format');
check('an unsupported codec is a format failure', S.fromMpegts('CodecUnsupported') === 'format');
check('an unsupported container is a format failure', S.fromMpegts('FormatUnsupported') === 'format');
check('an unknown .ts error is a refusal', S.fromMpegts('OtherError') === 'refused');
check('a detail object is read by its type', S.fromMpegts('', { type: 'NetworkException' }) === 'unreachable');

/* ------------------------------------------------------ the player wiring -- */

check('the page loads the sentences', countIn(html, 'lib/stream-error.js') === 1);
check('the old catch-all sentence is gone',
  player.indexOf('It may be offline, at its connection limit, or in a format this player cannot decode') < 0);

const nativeErr = body(player, "video.addEventListener('error'");
check('the video element is classified, not stringified', countIn(nativeErr, 'StreamError.fromElement(') === 1, nativeErr.length);
check('the element path goes through the same panel', countIn(nativeErr, 'this.failStream(') === 1);

const hlsErr = body(player, 'hls.on(window.Hls.Events.ERROR');
check('hls is classified', countIn(hlsErr, 'StreamError.fromHls(') === 1);
check('hls internals only choose the outcome and fill the hidden raw block', countIn(hlsErr, 'data.details') <= 2, countIn(hlsErr, 'data.details'));
check('the hls panel is built from the outcome', countIn(hlsErr, 'this.failStream(') === 1);

const ts = body(player, 'startTs(url) ');
check('the .ts path is re-enterable', ts.length > 200, ts.length + ' chars');
check('the .ts path classifies its errors', countIn(ts, 'StreamError.fromMpegts(') === 1);
check('a .ts network blip is retried before the panel', /kind === 'unreachable' && this\.tsTries < 3/.test(ts));
check('the .ts retry is spaced out', countIn(ts, '800 * this.tsTries') === 1);
check('the .ts retry recreates the engine', countIn(ts, 'this.startTs(url)') === 1, 'once, from the retry');
check('the .ts panel no longer keys off the playlist flag', countIn(ts, '!this.recovering') === 0);

const failBody = body(player, 'fail(title, body, opts)');
check('the panel renders a retry only when the outcome allows it',
  countIn(failBody, "o.retry === false ? '' :") === 1);
check('try again waits before re-attaching', countIn(failBody, '}, 1500);') === 1);
check('try again re-opens the same kind of stream', countIn(failBody, 'this.attach(this.url, this.ext)') === 1);
check('the internals are hidden by default', countIn(failBody, 'class="pl-err-raw" hidden') === 1);
check('the internals are behind a chord', countIn(failBody, 'e.ctrlKey && e.shiftKey') === 1);
/* The cause is on the panel itself now. A generic sentence cost two round trips
   on one show, so the status, the container and the engine's own code sit under
   the sentence and the whole report is one press from the clipboard. */
check('the cause is named on the panel', countIn(failBody, 'pl-err-why') === 1 && countIn(failBody, 'this.diagBrief()') === 1);
check('the report is copyable in one press', countIn(failBody, 'id="pl-copy"') === 1 && countIn(failBody, 'this.copyDiag()') === 1);
check('the copied report never carries the account', countIn(player, 'maskUrl(') >= 2 && countIn(player, '***/***/') >= 1);
check('a container the player cannot open is named', countIn(player, 'containerOutcome(') === 1);
check('the raw block is never filled into the sentence', countIn(failBody, 'esc(o.raw') === 0);

check('the panel stops the spinner', countIn(failBody, "spin.style.display = 'none'") === 1);
check('the spinner cannot restart under a panel', /if \(!this\.panelUp\) \$\('#pl-spin', host\)\.style\.display = 'block'/.test(player));
check('a fresh stream clears the panel state', countIn(body(player, 'attach(url, ext)'), 'this.panelUp = false') === 1);
check('the panel body is not whispered', /font-size:14px/.test(read('renderer/css/app.css')));

check('the player keeps the container it opened', countIn(body(player, 'attach(url, ext)'), 'this.ext = ext') === 1);
check('a failure records which outcome it was', countIn(player, 'this.outcome = o.key') === 1);

for (const c of checks) {
  if (!c.pass) console.log('FAIL  ' + c.name + (c.detail !== undefined ? '  [' + c.detail + ']' : ''));
}
console.log((checks.length - failures) + '/' + checks.length + ' checks passed');
process.exit(failures ? 1 : 0);
