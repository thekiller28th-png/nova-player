'use strict';
/* Nova - Internet Archive trailers, the long shot before the auto-cut.

   Why it is here at all: archive.org is the only other place a trailer can come
   from as a plain file with no key, no session and no signature, and it answers
   Access-Control-Allow-Origin: *.

   Why it rarely hits: archive.org's "movies" are mostly uploads by other
   people, and a title search returns sounds, reviews and unrelated films. The
   gate here is therefore the strictest of any source: the item's title, once
   trailer noise and the year are removed, has to be exactly the film's, and the
   year has to be the item's year or in its title. A miss costs a few
   milliseconds inside the shared deadline, which is why it can sit in the chain
   ahead of the cut without hurting anything.
*/

const https = require('https');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SEARCH = 'https://archive.org/advancedsearch.php';
const META = (id) => 'https://archive.org/metadata/' + encodeURIComponent(id);
const DOWNLOAD = (id, name) => 'https://archive.org/download/' + encodeURIComponent(id) + '/' + name.split('/').map(encodeURIComponent).join('/');

const DEFAULTS = { deadlineMs: 4000, rows: 20, attempts: 2, retryDelayMs: 200 };
const NOISE = new Set(('official trailer trailers teaser teasers hd full movie film 4k uhd hq sd ' +
  'clip featurette promo english arabic turkish subtitles subtitled').split(' '));

let deps = {
  fetchJson: async (url, t) => JSON.parse(await nodeFetchText(url, t)),
  fetchText: nodeFetchText,
  now: () => Date.now(),
  log: (l) => console.log('[archive] ' + l)
};
function __setDeps(d) { deps = Object.assign({}, deps, d || {}); }
function __reset() {}

function nodeFetchText(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': UA, 'accept': 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) { const e = new Error('http ' + res.statusCode); e.status = res.statusCode; return reject(e); }
        resolve(body);
      });
    });
    req.setTimeout(timeoutMs || 8000, () => req.destroy(new Error('socket timeout')));
    req.on('error', reject);
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function norm(s) {
  return String(s == null ? '' : s)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function titleWords(s) { return norm(s).split(' ').filter((w) => w && !NOISE.has(w)); }
function yearOf(item) {
  const m = /(\d{4})/.exec(String((item && (item.year || item.released || item.releaseDate || item.release_date)) || ''));
  return m ? Number(m[1]) : 0;
}

/* ---------------- matching ---------------- */

function pickItem(docs, item) {
  const want = titleWords(item.name).join(' ');
  const wantYear = yearOf(item);
  if (!want || !wantYear) return null;
  for (const d of docs || []) {
    const title = String((d && d.title) || '');
    if (!title) continue;
    const hasYear = new RegExp('\\b' + wantYear + '\\b').test(title);
    const words = titleWords(title.replace(new RegExp('\\b' + wantYear + '\\b', 'g'), ' ')).join(' ');
    if (words !== want) continue;
    const itemYear = Number(d.year) || 0;
    if (itemYear && itemYear !== wantYear && !hasYear) continue;
    if (!itemYear && !hasYear) continue;
    return d;
  }
  return null;
}

/* The file to play: a trailer if the item names one, otherwise the largest mp4
   the item carries. */
function pickFile(files) {
  const mp4 = (files || []).filter((f) => f && /\.(mp4|m4v)$/i.test(String(f.name || '')));
  if (!mp4.length) return null;
  const scored = mp4.map((f) => {
    const n = norm(f.name);
    let s = 0;
    if (/trailer|fragman|teaser/.test(n)) s += 5;
    s += Math.min(4, Math.log10(Math.max(1, Number(f.size) || 1)));
    return { f: f, s: s };
  }).sort((a, b) => b.s - a.s);
  return scored[0].f;
}

/* ---------------- resolution ---------------- */

async function getJson(url, attempts, delayMs) {
  let last = null;
  for (let i = 0; i < (attempts || DEFAULTS.attempts); i++) {
    try { return await deps.fetchJson(url); }
    catch (e) { last = e; if (i < (attempts || DEFAULTS.attempts) - 1) await sleep((delayMs || DEFAULTS.retryDelayMs) * (i + 1)); }
  }
  throw last || new Error('no answer');
}

async function resolve(item, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {});
  const started = deps.now();
  const it = item || {};
  const want = titleWords(it.name).join(' ');
  const wantYear = yearOf(it);
  if (!want || !wantYear) return { ok: false, reason: 'no-match' };

  const q = 'title:("' + String(it.name).replace(/["\\]/g, ' ') + '") AND mediatype:movies AND year:' + wantYear;
  const url = SEARCH + '?q=' + encodeURIComponent(q)
    + '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=year&rows=' + o.rows + '&output=json';
  let found = null;
  try { found = await getJson(url, o.attempts, o.retryDelayMs); }
  catch (e) { logLine({ status: 'fail', reason: 'search' }); return { ok: false, reason: 'error' }; }
  const docs = (found && found.response && found.response.docs) || [];
  const hit = pickItem(docs, it);
  if (!hit) { logLine({ status: 'miss', reason: 'no-match' }); return { ok: false, reason: 'no-match' }; }

  let meta = null;
  try { meta = await getJson(META(hit.identifier), o.attempts, o.retryDelayMs); }
  catch (e) { logLine({ identifier: hit.identifier, status: 'fail', reason: 'metadata' }); return { ok: false, reason: 'error' }; }
  const file = pickFile((meta && meta.files) || []);
  if (!file) { logLine({ identifier: hit.identifier, status: 'miss', reason: 'no-file' }); return { ok: false, reason: 'no-file' }; }

  logLine({ identifier: hit.identifier, status: 'ok', ms: deps.now() - started });
  return { ok: true, url: DOWNLOAD(hit.identifier, file.name), ext: 'mp4', title: String(hit.title || ''), identifier: hit.identifier };
}

function logLine(fields) {
  const parts = [];
  for (const k of ['identifier', 'status', 'reason', 'ms']) {
    if (fields[k] !== undefined && fields[k] !== null && fields[k] !== '') parts.push(k + '=' + fields[k]);
  }
  try { deps.log(parts.join(' ')); } catch (e) {}
}

module.exports = {
  resolve,
  _pickItem: pickItem,
  _pickFile: pickFile,
  _titleWords: titleWords,
  __setDeps,
  __reset
};
