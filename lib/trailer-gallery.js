'use strict';
/* The picker's real source: imdb.com/title/<id>/videogallery/.
 *
 * The title page shows a 12-item strip. The videogallery page carries the full
 * list in pages of 50 with a pageInfo cursor, and every node adds two fields the
 * strip does not have: primaryTitle (the title the video is attached to, with
 * its own tconst and titleType) and series.
 *
 * Season attribution follows one rule and one rule only: a season is stated, or
 * it is not. Stated means either the video is attached to a season tconst whose
 * number we know, or the video is attached to the show itself and its own name
 * carries an explicit season marker. Nothing is inferred from order, upload
 * date, or the fact that a video is the only one there is.
 */
const { KIND_ORDER } = require('./trailer-picker.js');

function displayName(node) {
  return node && node.contentType && node.contentType.displayName ? node.contentType.displayName.value : '';
}

function text(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t : null;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/* A total is the one count allowed to be zero: "this title has no videos" is an
   answer the source can give, and it is the only thing that may turn an empty
   list into "none". */
function totalOf(v) {  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function kindOf(node) {
  const k = String(displayName(node) || '').toLowerCase();
  if (k.indexOf('behind the scenes') !== -1) return 'other';
  if (k.indexOf('teaser') !== -1) return 'teaser';
  if (k.indexOf('trailer') !== -1) return 'trailer';
  if (k.indexOf('featurette') !== -1) return 'featurette';
  if (k.indexOf('clip') !== -1) return 'clip';
  return 'other';
}

const SEASON_PATTERNS = [/\bseasons?\s+(\d{1,2})\b/gi, /\bseries\s+(\d{1,2})\b/gi, /\bs(\d{1,2})\b/gi];
/* "Seasons 1-6" names a range, so it names no single season. */
const SEASON_RANGE = /\bseasons?\s+\d{1,2}\s*[-\u2013\u2014]\s*\d{1,2}\b/i;
const EPISODE_PATTERNS = [/\bepisode\s+(\d{1,2})\b/gi, /\bep\s*\.?\s*(\d{1,2})\b/gi, /\be(\d{1,2})\b/gi];

function numbersFor(name, patterns) {
  const found = new Set();
  const s = String(name || '');
  for (const re of patterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s))) {
      const n = num(m[1]);
      if (n !== null && n < 100) found.add(n);
    }
  }
  return Array.from(found);
}

/* A season marker must be an explicit word or an S-number. A bare numeral, a
   year, or anything that names more than one season states nothing. */
function seasonMarker(name) {
  if (SEASON_RANGE.test(String(name || ''))) {
    return { season: null, episode: null, reason: 'multiple-seasons' };
  }
  const seasons = numbersFor(name, SEASON_PATTERNS);
  const episodes = numbersFor(name, EPISODE_PATTERNS);
  if (seasons.length !== 1) {
    return { season: null, episode: null, reason: seasons.length ? 'multiple-seasons' : 'no-marker' };
  }
  return { season: seasons[0], episode: episodes.length === 1 ? episodes[0] : null, reason: 'stated' };
}

function videoNodes(pageProps) {
  const pp = pageProps || {};
  const cd = pp.contentData && pp.contentData.data && pp.contentData.data.title;
  const gallery = cd && cd.videoStrip && cd.videoStrip.edges;
  const strip = pp.mainColumnData && pp.mainColumnData.videoStrip && pp.mainColumnData.videoStrip.edges;
  const edges = gallery || strip || [];
  return edges.map((e) => e && e.node).filter(Boolean);
}

function pageInfo(pageProps) {
  const cd = pageProps && pageProps.contentData && pageProps.contentData.data && pageProps.contentData.data.title;
  const vs = (cd && cd.videoStrip) || (pageProps && pageProps.mainColumnData && pageProps.mainColumnData.videoStrip) || {};
  return {
    endCursor: vs.pageInfo ? vs.pageInfo.endCursor || null : null,
    total: typeof vs.total === 'number' ? vs.total : null,
    types: (vs.facets && vs.facets.types ? vs.facets.types : []).map((t) => ({
      kind: kindOf({ contentType: t.type }), label: t.type.displayName.value, total: t.total
    }))
  };
}

/* A page that offers nothing after it is a page that cannot prove it is whole.
   The degraded read has two shapes: it states a small total and carries that
   many, or it states no total at all; both read exactly like a title that has
   three videos. Nothing in the page tells the two apart, so the caller reads it
   once more and only a second read that agrees is allowed to call the list
   finished. */
function claimsWhole(info, nodes) {
  if (!info || info.endCursor) return false;
  const list = nodes || [];
  if (info.total == null) return true;
  return list.length >= Number(info.total);
}

/* Is the second read bigger than the first? Then the first was the thin one,
   and the bigger page is the one to believe. */
function isBigger(first, second) {
  if (!second) return false;
  const a = first && first.info && first.info.total != null ? Number(first.info.total) : null;
  const b = second.info && second.info.total != null ? Number(second.info.total) : null;
  if (a != null && b != null && b > a) return true;
  return (second.nodes || []).length > ((first && first.nodes) || []).length;
}

/* Season count from the title page payload: episodes.seasons[].number is the
   authoritative list of seasons the show has. */
function seasonCount(pageProps) {
  const ep = pageProps && pageProps.mainColumnData && pageProps.mainColumnData.episodes;
  if (!ep) return null;
  const fromSeasons = (ep.seasons || []).map((s) => num(s && s.number)).filter((n) => n !== null);
  if (fromSeasons.length) return Math.max.apply(null, fromSeasons);
  const displayable = (ep.displayableSeasons && ep.displayableSeasons.edges) || [];
  const fromDisplayable = displayable.map((e) => num(e && e.node && e.node.season)).filter((n) => n !== null);
  return fromDisplayable.length ? Math.max.apply(null, fromDisplayable) : null;
}

function compare(a, b) {
  const ka = KIND_ORDER.indexOf(a.kind);
  const kb = KIND_ORDER.indexOf(b.kind);
  if (ka !== kb) return ka - kb;
  const sa = a.season === null ? Infinity : a.season;
  const sb = b.season === null ? Infinity : b.season;
  if (sa !== sb) return sa - sb;
  const ea = a.episode === null ? Infinity : a.episode;
  const eb = b.episode === null ? Infinity : b.episode;
  if (ea !== eb) return ea - eb;
  const da = a.seconds === null ? Infinity : a.seconds;
  const db = b.seconds === null ? Infinity : b.seconds;
  if (da !== db) return da - db;
  return String(a.name || '').localeCompare(String(b.name || ''));
}

/* The pagination request the site itself makes. These header values are what
   IMDb's own page sends; a bare fetch from the same session is answered with a
   network-level failure often enough that paging cannot rely on it. */
const GALLERY_HEADERS = {
  accept: 'application/graphql+json, application/json',
  'content-type': 'application/json',
  'x-imdb-client-name': 'imdb-web-next-localized'
};
const GALLERY_OPERATION = 'TitleVideoGalleryPagination';
const GALLERY_HASH = 'e1710d91c7f00600952ca606dd8af0815f7448b173140e01bdbaf79d582b0187';

/* Build the paging URL for one page. Cursor comes from the previous page's
   pageInfo.endCursor; the first page's cursor comes from the videogallery
   page payload. */
function galleryUrl(tconst, opts) {
  const o = opts || {};
  const vars = {
    /* `after` is ID!: null is rejected as bad input and "" answers 500, because
       the site never asks for page one here - it comes from the title page
       payload. The walk therefore starts at the endCursor the page carried, and
       main.js resolves one before it calls this. */
    after: o.cursor || null,
    const: String(tconst),
    filter: { maturityLevel: 'INCLUDE_MATURE', nameConstraints: {}, titleConstraints: {} },
    first: o.first || 50,
    locale: 'en-US',
    sort: { by: 'DATE', order: 'DESC' }
  };
  return 'https://caching.graphql.imdb.com/?operationName=' + GALLERY_OPERATION +
    '&variables=' + encodeURIComponent(JSON.stringify(vars)) +
    '&extensions=' + encodeURIComponent(JSON.stringify({ persistedQuery: { sha256Hash: GALLERY_HASH, version: 1 } }));
}

/* Parse one pagination response into the shape paginate() wants. */
function galleryPage(json) {
  const vs = json && json.data && json.data.title && json.data.title.videoStrip;
  if (!vs) throw new Error('unexpected gallery payload');
  return {
    edges: (vs.edges || []).map((e) => ({ node: e.node })),
    nextCursor: vs.pageInfo ? vs.pageInfo.endCursor || null : null,
    total: typeof vs.total === 'number' ? vs.total : null
  };
}

/* Bounded paging. fetchPage(cursor) resolves {edges, nextCursor, total} or
   throws. One attempt plus up to three retries spaced 2s, 4s, 8s; pages are
   spaced minSpacingMs apart because back-to-back paging is what the site
   answers with a network error. Stops on the page cap, the time budget, an
   empty page, or exhausted retries, and reports which happened so the caller
   never mistakes a partial fetch for a complete one.

   Measured cost, GoT (302 videos): 7 pages, ~9s at 1200ms spacing. A 4s budget
   therefore returns 3-4 pages, not the whole gallery; the play chain's 4s
   deadline is a separate thing from this prefetch. */
async function paginate(opts) {
  const o = opts || {};
  const maxPages = o.maxPages || 8;
  const budgetMs = o.budgetMs || 12000;
  const minSpacingMs = o.minSpacingMs == null ? 1200 : o.minSpacingMs;
  const backoffMs = o.backoffMs || [2000, 4000, 8000];
  const maxAttempts = o.maxAttempts || 1 + backoffMs.length;
  const now = o.now || Date.now;
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const started = now();
  const nodes = [];
  const failures = [];
  let cursor = o.startCursor || null;
  let pages = 0;
  let attempts = 0;
  let total = null;
  let stop = 'complete';
  let lastCallAt = null;

  while (pages < maxPages) {
    if (now() - started > budgetMs) { stop = 'budget'; break; }
    if (lastCallAt !== null && minSpacingMs > 0) {
      const wait = minSpacingMs - (now() - lastCallAt);
      if (wait > 0) await sleep(wait);
    }
    /* Checked again after the wait: waiting past the deadline and then firing
       the request is how a budget turns into a slow picker. */
    if (now() - started > budgetMs) { stop = 'budget'; break; }
    let page = null;
    let attempt = 0;
    while (attempt < maxAttempts && !page) {
      attempt++;
      attempts++;
      try {
        page = await o.fetchPage(cursor);
        lastCallAt = now();
      } catch (e) {
        lastCallAt = now();
        failures.push({ page: pages + 1, attempt, error: String((e && e.message) || e).slice(0, 80) });
        if (attempt >= maxAttempts) { stop = 'error'; break; }
        if (now() - started > budgetMs) { stop = 'budget'; break; }
        await sleep(backoffMs[Math.min(attempt - 1, backoffMs.length - 1)]);
        if (now() - started > budgetMs) { stop = 'budget'; break; }
      }
    }
    if (!page) break;
    pages++;
    if (typeof page.total === 'number') total = page.total;
    const edges = page.edges || [];
    /* An empty page ends the list even though the payload still carries a
       cursor. Treating that trailing cursor as "more" is what makes a finished
       gallery look capped. It only proves the list is empty, though, when the
       walk has already listed something or the source itself stated there are
       none: an empty first page is a read that answered nothing, and reporting
       it as a complete walk is how a failed read becomes "No trailers". */
    if (!edges.length) { stop = (nodes.length || total === 0) ? 'complete' : 'empty'; cursor = null; break; }
    for (const e of edges) if (e && e.node) nodes.push(e.node);
    cursor = page.nextCursor || null;
    if (!cursor) {
      /* Nothing after this page ends the walk, but it only proves the list is
         finished when it also reached the total the source itself stated. A page
         that stops short of its own total is a walk that stopped, not a list
         that ended: twenty-four of seventy-four is not a finished gallery. */
      stop = (total != null && nodes.length < total) ? 'short' : 'complete';
      break;
    }
  }
  if (stop === 'complete' && pages >= maxPages && cursor) stop = 'capped';
  return {
    nodes, pages, attempts, total, failures,
    complete: stop === 'complete',
    stop, cursor, elapsedMs: now() - started
  };
}

/* What the picker offers by default. A viewer pressing Trailer wants a trailer;
   clips and interviews sit behind the toggle. */
const DEFAULT_KINDS = ['trailer', 'teaser'];

function buildGallery(input) {
  const o = input || {};
  const pages = o.pages || (o.pageProps ? [o.pageProps] : []);
  const showTconst = text(o.showTconst);
  const seasonTconsts = o.seasonTconsts || {};
  const items = [];
  const seen = new Set();

  for (const page of pages) {
    for (const node of videoNodes(page)) {
      const id = text(node.id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const pt = node.primaryTitle || null;
      const ptId = pt ? text(pt.id) : null;
      const ptType = pt && pt.titleType ? text(pt.titleType.id) : null;
      const attachedToShow = !!(showTconst && ptId === showTconst);
      const name = text(node.name && node.name.value);
      let season = null;
      let episode = null;
      let basis = 'none';

      if (ptId && seasonTconsts[ptId] != null) {
        season = num(seasonTconsts[ptId]);
        basis = 'season-tconst';
      } else if (attachedToShow) {
        const m = seasonMarker(name);
        if (m.season !== null) { season = m.season; episode = m.episode; basis = 'name-marker'; }
        else basis = m.reason;
      } else if (ptId) {
        basis = 'other-title';
      }

      items.push({
        videoId: id,
        kind: kindOf(node),
        kindLabel: text(displayName(node)),
        name,
        seconds: num(node.runtime && node.runtime.value),
        season, episode, basis,
        attachedTo: ptId ? { tconst: ptId, type: ptType, name: pt ? text(pt.titleText && pt.titleText.text) : null } : null,
        attachedToShow,
        language: text(node.language),
        official: node.isOfficial === true ? true : node.isOfficial === false ? false : null,
        thumbnail: node.thumbnail && node.thumbnail.url ? node.thumbnail.url : null,
        url: null,
        source: 'imdb',
        primary: false
      });
    }
  }

  if (!items.length && o.fallback && o.fallback.url) {
    items.push({
      videoId: null, kind: 'trailer', kindLabel: null, name: text(o.fallback.label) || 'Trailer',
      seconds: null, season: null, episode: null, basis: 'fallback', attachedTo: null, attachedToShow: false,
      language: null, official: null, thumbnail: null, url: o.fallback.url,
      source: o.fallback.source || 'chain', primary: true
    });
  }

  /* Source order is preserved inside every group: IMDb returns newest first,
     and re-sorting a season's own list would be our opinion, not the source's. */
  items.forEach((i, idx) => { i.order = idx; });

  const primaryId = text(o.primaryVideoId);
  let primary = primaryId ? items.find((i) => i.videoId === primaryId) : null;
  if (!primary) primary = items.find((i) => i.kind === 'trailer' && i.season === null) || items.find((i) => i.kind === 'trailer') || items[0] || null;
  for (const i of items) i.primary = primary ? i === primary : false;

  const kinds = o.kinds || DEFAULT_KINDS;
  const isDefault = (i) => kinds.indexOf(i.kind) !== -1;
  const perGroupCap = o.perGroupCap || 12;

  /* Complete means every video IMDb says exists has been fetched, or the caller
     says the fetch finished. A page with a cursor but a full count is complete. */
  const knownTotal = o.imdbTotal != null ? totalOf(o.imdbTotal) : (pages.length ? totalOf(pageInfo(pages[pages.length - 1]).total) : null);
  /* Never inferred from a total we do not have: "complete" is the only thing
     allowed to turn an empty group into "none", so a read that never said how
     many videos exist cannot make that claim. */
  let complete = o.complete === true || (knownTotal != null && items.length >= knownTotal);  const count = o.seasonCount != null ? num(o.seasonCount) : null;
  const bySeason = new Map();
  const seriesLevel = [];
  for (const i of items) {
    if (i.season === null) seriesLevel.push(i);
    else {
      if (!bySeason.has(i.season)) bySeason.set(i.season, []);
      bySeason.get(i.season).push(i);
    }
  }
  const maxSeason = count || (bySeason.size ? Math.max.apply(null, Array.from(bySeason.keys())) : 0);

  const makeGroup = (list) => {
    const shown = list.filter(isDefault);
    const extras = list.filter((i) => !isDefault(i));
    const capped = shown.length > perGroupCap;
    return {
      items: capped ? shown.slice(0, perGroupCap) : shown,
      extras,
      hidden: capped ? shown.length - perGroupCap : 0
    };
  };

  const seasons = [];
  for (let n = 1; n <= maxSeason; n++) {
    const list = bySeason.get(n) || [];
    const g = makeGroup(list);
    /* Three states, never two: a season with nothing is only "none" when the
       fetch finished. Until then it is "unknown" and the UI must say so. */
    const state = g.items.length ? 'has' : (complete ? 'none' : 'unknown');
    seasons.push({ season: n, items: g.items, extras: g.extras, hidden: g.hidden, state, empty: state === 'none' });
  }
  for (const n of Array.from(bySeason.keys()).sort((a, b) => a - b)) {
    if (n > maxSeason) {
      const g = makeGroup(bySeason.get(n));
      seasons.push({ season: n, items: g.items, extras: g.extras, hidden: g.hidden, state: 'has', empty: false });
    }
  }

  /* A show whose season count is known and whose list holds nothing under any
     season was not given per-video season data by the source. That is not a
     list of empty seasons and it is not five broken things: the season rows are
     dropped and the panel says once that per-season lists were not available
     for this title. */
  const seasonsUnavailable = count > 0 && items.length > 0 && seasons.length > 0 && seasons.every((s) => !s.items.length);

  const kindCounts = {};
  for (const i of items) kindCounts[i.kind] = (kindCounts[i.kind] || 0) + 1;
  const seriesGroup = makeGroup(seriesLevel);
  const info = pages.length ? pageInfo(pages[pages.length - 1]) : { total: null, endCursor: null, types: [] };
  const defaultCount = items.filter(isDefault).length;

  return {
    source: items.length ? items[0].source : null,
    /* Order the player shows: the show itself first, then each season. */
    order: [{ group: 'series', items: seriesGroup.items, extras: seriesGroup.extras, hidden: seriesGroup.hidden }]
      .concat(seasonsUnavailable ? [] : seasons.map((s) => ({ group: s.season, state: s.state, items: s.items, extras: s.extras, hidden: s.hidden }))),
    seasonsUnavailable: seasonsUnavailable,
    items,
    extras: items.filter((i) => !isDefault(i)),
    primary,
    groups: { seasons, seriesLevel: seriesGroup.items, seriesExtras: seriesGroup.extras },
    picker: {
      show: defaultCount > 1,
      defaultVideoId: primary ? primary.videoId : null,
      count: defaultCount,
      extrasCount: items.length - defaultCount
    },
    totals: {
      listed: items.length,
      defaultKinds: defaultCount,
      imdbTotal: o.imdbTotal != null ? o.imdbTotal : info.total,
      nextCursor: o.nextCursor != null ? o.nextCursor : info.endCursor,
      complete: complete,
      pagesFetched: o.pagesFetched != null ? o.pagesFetched : null,
      byKind: info.types,
      kindCounts,
      statedSeasons: seasons.filter((s) => s.items.length > 0).length,
      seasonCount: maxSeason
    }
  };
}


/* ---------------------------------------------------------------------------
 * Cached pages, per title, so opening the picker a second time does not refetch
 * a 302-item gallery. The entry keeps the pages it already has and the cursor
 * to continue from, so a capped or errored fetch resumes where it stopped.
 * One week old is the expiry: season lists change slowly, and a stale entry
 * costs one refetch, not a wrong answer.
 * ------------------------------------------------------------------------- */
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function cachePath(dir, tconst) {
  return require('path').join(String(dir), 'gallery-' + String(tconst) + '.json');
}

function cacheEntry(input) {
  const o = input || {};
  return {
    tconst: text(o.tconst),
    fetchedAt: typeof o.fetchedAt === 'number' ? o.fetchedAt : Date.now(),
    complete: o.complete === true,
    stop: o.stop || null,
    total: o.total == null ? null : o.total,
    cursor: o.cursor || null,
    pagesFetched: o.pagesFetched || (Array.isArray(o.pages) ? o.pages.length : 0),
    pages: Array.isArray(o.pages) ? o.pages : []
  };
}

/* Usable means: same title, at least one page, inside the ttl. A partial entry
   is usable and says so, because partial pages still beat an empty picker. */
function cacheUsable(entry, opts) {
  const o = opts || {};
  const now = o.now == null ? Date.now() : o.now;
  const ttlMs = o.ttlMs == null ? CACHE_TTL_MS : o.ttlMs;
  if (!entry || !entry.tconst) return { usable: false, reason: 'empty' };
  if (o.tconst && entry.tconst !== o.tconst) return { usable: false, reason: 'other-title' };
  if (!Array.isArray(entry.pages) || !entry.pages.length) return { usable: false, reason: 'no-pages' };
  /* An entry with no videos in it is a miss even when it says complete. A
     remembered empty gallery can only make a later open answer "No trailers"
     without reading anything, so it is never worth keeping and must never be
     allowed to speak. */
  if (!entry.pages.some((p) => videoNodes(p).length)) return { usable: false, reason: 'no-videos' };
  const age = now - Number(entry.fetchedAt || 0);
  if (!(age >= 0) || age > ttlMs) return { usable: false, reason: 'stale' };
  return {
    usable: true,
    reason: entry.complete ? 'fresh-complete' : 'fresh-partial',
    ageMs: age,
    cursor: entry.cursor || null,
    resumeAt: entry.pagesFetched || entry.pages.length
  };
}

/* A missing file is a miss. A corrupt file is a miss too: never let a bad cache
   become a broken picker. */
function loadCache(opts) {
  const o = opts || {};
  const fs = o.fs || require('fs');
  let entry = null;
  try {
    entry = JSON.parse(fs.readFileSync(cachePath(o.dir, o.tconst), 'utf8'));
  } catch (e) {
    return { entry: null, usable: false, reason: e && e.code === 'ENOENT' ? 'missing' : 'corrupt' };
  }
  return Object.assign({ entry }, cacheUsable(entry, { now: o.now, ttlMs: o.ttlMs, tconst: o.tconst }));
}

function saveCache(opts) {
  const o = opts || {};
  const fs = o.fs || require('fs');
  const entry = cacheEntry(Object.assign({}, o.entry, { tconst: o.tconst }));
  const file = cachePath(o.dir, o.tconst);
  fs.mkdirSync(String(o.dir), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(entry));
  fs.renameSync(tmp, file);
  return { path: file, entry };
}

module.exports = {
  buildGallery, paginate, galleryUrl, galleryPage, GALLERY_HEADERS,
  seasonMarker, seasonCount, pageInfo, videoNodes, kindOf, DEFAULT_KINDS,
  claimsWhole, isBigger,
  cacheEntry, cacheUsable, cachePath, loadCache, saveCache, CACHE_TTL_MS
};
