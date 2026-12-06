'use strict';
/* Builds the local ratings index from IMDb's bulk files.
 *
 *   title.ratings.tsv.gz  tconst, averageRating, numVotes
 *   title.basics.tsv.gz   tconst, titleType, primaryTitle, originalTitle, ..., startYear
 *   title.akas.tsv.gz     titleId, ordering, title, region, ...   (regional titles)
 *
 * All three are sorted by tconst, so the join is a streaming merge and the
 * whole build runs in a few hundred MB no matter how large the sets are.
 *
 * Output, in the app's data directory:
 *   imdb-records.tsv  sorted by tconst: id, rating, votes, year, type, titles
 *   imdb-index.tsv    sorted by key:     normalised title variant, id,id,id
 *   imdb-index.json   meta plus a sparse offset table for each file
 *
 * Run at build time and ship the output: the raw sets are 767 MB compressed
 * and no user should wait for that on first launch.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { titleVariants, normalizeTitle } = require('./title-match.js');
/* A film catalogue, not a TV guide: series, episodes, games and shorts are out. */
const KEEP_TYPES = new Set(['movie', 'tvMovie', 'video', 'tvSpecial']);

const https = require('https');
const DATASETS = {
  ratings: 'title.ratings.tsv.gz',
  basics: 'title.basics.tsv.gz',
  akas: 'title.akas.tsv.gz'
};
const URLS = {
  ratings: 'https://datasets.imdbws.com/title.ratings.tsv.gz',
  basics: 'https://datasets.imdbws.com/title.basics.tsv.gz',
  akas: 'https://datasets.imdbws.com/title.akas.tsv.gz'
};

/* Pull a dataset once, into a .part file, so a half-downloaded set is never
   mistaken for a complete one. */
function download(url, dest, redirects) {
  const depth = redirects || 0;
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'nova-player/ratings' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 4) {
        res.resume();
        return download(res.headers.location, dest, depth + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('download ' + res.statusCode + ' ' + url)); }
      const tmp = dest + '.part';
      const out = fs.createWriteStream(tmp);
      res.pipe(out);
      out.on('error', reject);
      out.on('finish', () => { try { fs.renameSync(tmp, dest); } catch (e) { return reject(e); } resolve(dest); });
    });
    req.on('error', reject);
    if (req.setTimeout) req.setTimeout(180000, () => req.destroy(new Error('download timeout')));
  });
}
const VOTE_FLOOR = 25;
const AKA_CAP = 12;
/* The catalogue is Arabic and Turkish, so regional titles from these places
   earn a slot before the European ones that dominate the akas file. */
const PRIORITY_REGIONS = new Set(['TR', 'EG', 'SA', 'AE', 'MA', 'DZ', 'TN', 'SY', 'LB', 'IQ', 'JO', 'KW', 'QA', 'BH', 'OM', 'YE', 'IN', 'PK', 'IR']);
const BLOCK = 256;
const RUN_LIMIT = 400000;

async function* tsvRows(file) {
  const input = fs.createReadStream(file);
  const gunzip = zlib.createGunzip();
  input.on('error', (e) => gunzip.destroy(e));
  input.pipe(gunzip);
  const rl = readline.createInterface({ input: gunzip, crlfDelay: Infinity });
  let header = true;
  for await (const line of rl) {
    if (header) { header = false; continue; }
    if (line) yield line.split('\t');
  }
}

async function* fileLines(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) if (line) yield line;
}

/* Merge-join two ascending streams on their first field. */
async function mergeJoin(left, right, onPair, keyLeft, keyRight) {
  const kl = keyLeft || ((a) => a[0]);
  const kr = keyRight || ((a) => a[0]);
  let a = await left.next();
  let b = await right.next();
  while (!a.done && !b.done) {
    const ka = kl(a.value), kb = kr(b.value);
    if (ka === kb) { onPair(a.value, b.value); a = await left.next(); b = await right.next(); }
    else if (ka < kb) a = await left.next();
    else b = await right.next();
  }
}

function writeLines(file, lines) {
  const fd = fs.openSync(file, 'w');
  const buf = [];
  for (const l of lines) {
    buf.push(l + '\n');
    if (buf.length >= 4096) { fs.writeSync(fd, buf.join('')); buf.length = 0; }
  }
  if (buf.length) fs.writeSync(fd, buf.join(''));
  fs.closeSync(fd);
}

/* Sorted output with a sparse offset table, built by external merge so the
   heap never holds every (key, id) pair at once. Adjacent duplicates collapse
   into one line with comma-joined ids. */
function sortAndCollapse(file, pairFile) {
  const runs = [];
  const flushRun = (arr) => {
    arr.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
    const rf = file + '.run' + runs.length;
    writeLines(rf, arr.map((p) => p[0] + '\t' + p[1]));
    runs.push(rf);
  };
  const readPairs = (() => {
    let arr = [];
    let done = false;
    const it = fileLines(pairFile)[Symbol.asyncIterator]();
    return async () => {
      if (done) return null;
      const n = await it.next();
      if (n.done) {
        done = true;
        if (arr.length) flushRun(arr);
        return null;
      }
      const tab = n.value.indexOf('\t');
      arr.push([n.value.slice(0, tab), n.value.slice(tab + 1)]);
      if (arr.length >= RUN_LIMIT) { const a = arr; arr = []; flushRun(a); }
      return true;
    };
  })();

  const readers = [];
  const offsets = [];
  let pos = 0, lineCount = 0;
  const fd = fs.openSync(file, 'w');
  let outBuf = [];
  let pendKey = null;
  const pendIds = [];
  const emit = (line) => {
    if (lineCount % BLOCK === 0) offsets.push(pos);
    lineCount++;
    const l = line + '\n';
    pos += Buffer.byteLength(l);
    outBuf.push(l);
    if (outBuf.length >= 4096) { fs.writeSync(fd, outBuf.join('')); outBuf = []; }
  };
  const flushKey = () => {
    if (pendKey === null) return;
    emit(pendKey + '\t' + pendIds.join(','));
    pendKey = null;
    pendIds.length = 0;
  };

  return (async () => {
    /* Fill the first run, then open a reader per run. */
    let more = await readPairs();
    for (const rf of runs) {
      const rl = readline.createInterface({ input: fs.createReadStream(rf), crlfDelay: Infinity });
      readers.push({ rl, it: rl[Symbol.asyncIterator](), line: null });
    }
    const prime = async (r) => { const n = await r.it.next(); r.line = n.done ? null : n.value; };
    for (const r of readers) await prime(r);

    /* Runs discovered after this point would break the merge, so the pair file
       is fully drained into runs before merging starts. */
    while (more) more = await readPairs();
    for (const rf of runs.slice(readers.length)) {
      const rl = readline.createInterface({ input: fs.createReadStream(rf), crlfDelay: Infinity });
      const r = { rl, it: rl[Symbol.asyncIterator](), line: null };
      await prime(r);
      readers.push(r);
    }

    while (true) {
      let best = null;
      for (const r of readers) if (r.line !== null && (!best || r.line < best.line)) best = r;
      if (!best) break;
      const tab = best.line.indexOf('\t');
      const k = best.line.slice(0, tab);
      const v = best.line.slice(tab + 1);
      if (k !== pendKey) { flushKey(); pendKey = k; }
      if (v && pendIds.indexOf(v) === -1) pendIds.push(v);
      await prime(best);
    }
    flushKey();
    if (outBuf.length) fs.writeSync(fd, outBuf.join(''));
    fs.closeSync(fd);
    for (const r of readers) { r.rl.close(); try { fs.unlinkSync(r.rf || ''); } catch (e) {} }
    for (const rf of runs) { try { fs.unlinkSync(rf); } catch (e) {} }
    return { bytes: pos, offsets, lines: lineCount };
  })();
}

async function buildIndex(opts) {
  const o = opts || {};
  const dir = o.dir || path.join(process.cwd(), 'data', 'imdb-ratings');
  const log = o.log || (() => {});
  const now = o.now || (() => Date.now());
  const rawDir = o.rawDir || dir;
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(rawDir, { recursive: true });
  const t0 = Date.now();

  /* Missing datasets are fetched here, so a refresh works from nothing. With
     download:false (tests, or an app that ships the built index) a missing set
     is an error rather than a 767 MB surprise. */
  const allowDownload = o.download !== false;
  for (const key of Object.keys(DATASETS)) {
    const p = path.join(rawDir, DATASETS[key]);
    if (fs.existsSync(p) && fs.statSync(p).size > 0) continue;
    if (!allowDownload) throw new Error('dataset missing: ' + DATASETS[key]);
    log({ scope: 'ratings', event: 'download', dataset: key });
    await download(URLS[key], p);
  }

  /* Stage files persist, so a build interrupted between stages resumes
     instead of re-reading half a gigabyte. */
  const reuse = o.reuse !== false;
  const haveStage = (f) => {
    if (!reuse || !fs.existsSync(f) || fs.statSync(f).size === 0) return false;
    /* A stage killed mid-write has no trailing newline: rebuild it. */
    const st = fs.statSync(f);
    const fd = fs.openSync(f, 'r');
    const b = Buffer.alloc(1);
    fs.readSync(fd, b, 0, 1, st.size - 1);
    fs.closeSync(fd);
    return b.toString() === '\n';
  };
  const until = o.until || 'all';

  /* 1. ratings + basics, merge-joined on tconst -> one line per film. */
  const stage1 = path.join(dir, '.stage1.tsv');
  let films = 0;
  if (haveStage(stage1)) {
    for await (const _l of fileLines(stage1)) films++;
  } else {
  const s1 = fs.createWriteStream(stage1);
  const ratingsIter = (async function* () {
    for await (const f of tsvRows(path.join(rawDir, DATASETS.ratings))) {
      const r = Number(f[1]);
      if (Number.isFinite(r) && r > 0) yield f;
    }
  })();
  const basicsIter = (async function* () {
    for await (const f of tsvRows(path.join(rawDir, DATASETS.basics))) {
      if (f.length < 6) continue;
      if (!KEEP_TYPES.has(f[1])) continue;
      if (!Number.isFinite(Number(f[5]))) continue;
      yield f;
    }
  })();
  const pending = [];
  await mergeJoin(ratingsIter, basicsIter, (r, b) => {
    const votes = Number(r[2]);
    if (votes < VOTE_FLOOR) return;
    const titles = [];
    for (const t of [b[2], b[3]]) if (t && t !== '\\N' && titles.indexOf(t) === -1) titles.push(t);
    if (!titles.length) return;
    films++;
    pending.push(b[0] + '\t' + Number(r[1]) + '\t' + votes + '\t' + Number(b[5]) + '\t' + b[1] + '\t' + titles.join('\u0001'));
    if (pending.length >= 4096) { s1.write(pending.join('\n') + '\n'); pending.length = 0; }
  });
  if (pending.length) s1.write(pending.join('\n') + '\n');
  await new Promise((res, rej) => s1.end((e) => (e ? rej(e) : res())));
  log({ scope: 'ratings', event: 'films', films, ms: Date.now() - t0 });
  }

  /* 2. akas, merge-joined on tconst -> regional titles added to each film.
     Both sides are sorted by id, so titles are gathered for the current record
     and written once when the id changes: constant memory. */
  const stage2 = path.join(dir, '.stage2.tsv');
  const akasIter = () => (async function* () {
    for await (const f of tsvRows(path.join(rawDir, DATASETS.akas))) {
      if (f.length < 3) continue;
      if (!f[2] || f[2] === '\\N') continue;
      yield [f[0], f[2], f[3] || '\\N'];
    }
  })();
  if (!haveStage(stage2)) {
    const fd = fs.openSync(stage2, 'w');
    const akasIt = akasIter()[Symbol.asyncIterator]();
    const recIt = fileLines(stage1)[Symbol.asyncIterator]();
    let a = await akasIt.next();
    let r = await recIt.next();
    let cur = null;
    let titles = [];
    let prio = [];
    let rest = [];
    const buf = [];
    const flush = () => {
      if (!cur) return;
      const all = titles.concat(prio, rest).slice(0, AKA_CAP);
      buf.push(cur + '\u0001' + all.join('\u0001'));
      if (buf.length >= 4096) { fs.writeSync(fd, buf.join('\n') + '\n'); buf.length = 0; }
      cur = null;
      titles = [];
      prio = [];
      rest = [];
    };
    while (!r.done) {
      const recId = r.value.slice(0, r.value.indexOf('\t'));
      if (cur !== recId) {
        flush();
        cur = r.value;
        titles = cur.split('\t')[5].split('\u0001');
        prio = [];
        rest = [];
      }
      while (!a.done) {
        const akaId = a.value[0];
        if (akaId === recId) {
          const n = normalizeTitle(a.value[1]);
          let seen = false;
          for (const t of titles) if (normalizeTitle(t) === n) { seen = true; break; }
          for (const t of prio) if (normalizeTitle(t) === n) { seen = true; break; }
          for (const t of rest) if (normalizeTitle(t) === n) { seen = true; break; }
          if (!seen) {
            if (PRIORITY_REGIONS.has(a.value[2])) prio.push(a.value[1]);
            else rest.push(a.value[1]);
          }
          a = await akasIt.next();
        } else if (akaId < recId) {
          a = await akasIt.next();
        } else break;
      }
      r = await recIt.next();
    }
    flush();
    if (buf.length) fs.writeSync(fd, buf.join('\n') + '\n');
    fs.closeSync(fd);
  }
  log({ scope: 'ratings', event: 'akas', ms: Date.now() - t0 });

  if (until === 'stage2') return { meta: { partial: true } };

  /* 3. records file, already in tconst order. */
  const recPath = path.join(dir, 'imdb-records.tsv');
  const recOffsets = [];
  let recPos = 0, recLines = 0;
  {
    const fd = fs.openSync(recPath, 'w');
    const buf = [];
    for await (const line of fileLines(stage2)) {
      if (recLines % BLOCK === 0) recOffsets.push(recPos);
      recLines++;
      const l = line + '\n';
      recPos += Buffer.byteLength(l);
      buf.push(l);
      if (buf.length >= 4096) { fs.writeSync(fd, buf.join('')); buf.length = 0; }
    }
    if (buf.length) fs.writeSync(fd, buf.join(''));
    fs.closeSync(fd);
  }

  /* 4. key pairs -> sorted, collapsed index. */
  const pairPath = path.join(dir, '.pairs.tsv');
  {
    const fd = fs.openSync(pairPath, 'w');
    const buf = [];
    for await (const line of fileLines(stage2)) {
      const f = line.split('\t');
      const id = f[0];
      for (const t of f[5].split('\u0001')) {
        for (const k of titleVariants(t)) {
          buf.push(k + '\t' + id);
          if (buf.length >= 4096) { fs.writeSync(fd, buf.join('\n') + '\n'); buf.length = 0; }
        }
      }
    }
    if (buf.length) fs.writeSync(fd, buf.join('\n') + '\n');
    fs.closeSync(fd);
  }
  const keyOut = await sortAndCollapse(path.join(dir, 'imdb-index.tsv'), pairPath);

  const meta = {
    builtAt: new Date(now()).toISOString(),
    source: 'imdb',
    titles: films,
    keys: keyOut.lines,
    voteFloor: VOTE_FLOOR,
    akaCap: AKA_CAP,
    block: BLOCK,
    bytes: { records: recPos, index: keyOut.bytes },
    keyOffsets: keyOut.offsets,
    recOffsets
  };
  fs.writeFileSync(path.join(dir, 'imdb-index.json'), JSON.stringify(meta));
  for (const f of [stage1, stage2, pairPath]) { try { fs.unlinkSync(f); } catch (e) {} }
  log({ scope: 'ratings', event: 'built', titles: films, keys: keyOut.lines, ms: Date.now() - t0 });
  return { meta };
}

module.exports = { buildIndex, DATASETS, URLS, VOTE_FLOOR, AKA_CAP, download };
