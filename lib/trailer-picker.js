'use strict';
/* Turns what IMDb's title page actually exposes into the list the player's
   picker shows.
 *
 * What the page gives us, per video: id (vi...), contentType (Trailer, Teaser,
 * Clip, Featurette, ...), name, runtime in seconds, thumbnail. Nothing else.
 * No season, no episode, no language, no "official" flag, and the strip is
 * capped at 12 entries whatever the title's real total is.
 *
 * That shapes the rules below: a field is only ever filled from the source, so
 * season and language stay empty until a source states them. Nothing is parsed
 * out of the video's name, because a name is prose, not metadata.
 */

const KIND_ORDER = ['trailer', 'teaser', 'featurette', 'clip', 'other'];

function normalizeKind(displayName) {
  const k = String(displayName || '').toLowerCase();
  if (k.indexOf('behind the scenes') !== -1) return 'other';
  if (k.indexOf('teaser') !== -1) return 'teaser';
  if (k.indexOf('trailer') !== -1) return 'trailer';
  if (k.indexOf('featurette') !== -1) return 'featurette';
  if (k.indexOf('clip') !== -1 || k.indexOf('scene') !== -1) return 'clip';
  return 'other';
}

/* Only a stated value counts. Anything else is absent rather than guessed. */
function statedNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function statedText(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t : null;
}

function nodesFromPageProps(pageProps) {
  const mcd = (pageProps && pageProps.mainColumnData) || {};
  const strip = mcd.videoStrip && mcd.videoStrip.edges ? mcd.videoStrip.edges : [];
  return strip.map((e) => e && e.node).filter(Boolean);
}

function itemFromNode(node, opts) {
  const o = opts || {};
  const display = node.contentType && node.contentType.displayName ? node.contentType.displayName.value : '';
  const name = node.name && node.name.value ? node.name.value : '';
  return {
    videoId: statedText(node.id),
    kind: normalizeKind(display),
    kindLabel: statedText(display),
    name: statedText(name),
    seconds: statedNumber(node.runtime && node.runtime.value),
    /* Stated by the source or null. Never derived from the name. */
    season: statedNumber(node.seasonNumber),
    episode: statedNumber(node.episodeNumber),
    language: statedText(node.language),
    official: node.isOfficial === true ? true : node.isOfficial === false ? false : null,
    thumbnail: node.thumbnail && node.thumbnail.url ? node.thumbnail.url : null,
    url: null,
    source: o.source || 'imdb',
    primary: false
  };
}

function compareItems(a, b) {
  const ka = KIND_ORDER.indexOf(a.kind);
  const kb = KIND_ORDER.indexOf(b.kind);
  if (ka !== kb) return ka - kb;
  const sa = a.season === null ? Infinity : a.season;
  const sb = b.season === null ? Infinity : b.season;
  if (sa !== sb) return sa - sb;
  const ea = a.episode === null ? Infinity : a.episode;
  const eb = b.episode === null ? Infinity : b.episode;
  if (ea !== eb) return ea - eb;
  const la = a.language === null ? '\uffff' : a.language.toLowerCase();
  const lb = b.language === null ? '\uffff' : b.language.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  const oa = a.official === true ? 0 : a.official === false ? 2 : 1;
  const ob = b.official === true ? 0 : b.official === false ? 2 : 1;
  if (oa !== ob) return oa - ob;
  const da = a.seconds === null ? Infinity : a.seconds;
  const db = b.seconds === null ? Infinity : b.seconds;
  if (da !== db) return da - db;
  return String(a.name || '').localeCompare(String(b.name || ''));
}

function buildTrailerList(input) {
  const o = input || {};
  const items = [];
  const seen = new Set();

  for (const node of nodesFromPageProps(o.pageProps)) {
    const item = itemFromNode(node, { source: 'imdb' });
    if (!item.videoId || seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    items.push(item);
  }

  const primaryId = statedText(o.primaryVideoId);
  if (primaryId && !seen.has(primaryId)) {
    items.push({
      videoId: primaryId, kind: 'trailer', kindLabel: 'Trailer', name: statedText(o.primaryName),
      seconds: null, season: null, episode: null, language: null, official: null,
      thumbnail: null, url: null, source: 'imdb', primary: true
    });
  }

  let source = 'imdb';
  if (!items.length && o.fallback && o.fallback.url) {
    /* No IMDb video at all: the chain's answer is the only item, so there is
       nothing to pick between. */
    items.push({
      videoId: null, kind: 'trailer', kindLabel: null, name: statedText(o.fallback.label) || 'Trailer',
      seconds: null, season: null, episode: null, language: null, official: null,
      thumbnail: null, url: o.fallback.url, source: o.fallback.source || 'chain', primary: true
    });
    source = o.fallback.source || 'chain';
  }

  items.sort(compareItems);

  let primary = primaryId ? items.find((i) => i.videoId === primaryId) : null;
  if (!primary) primary = items.find((i) => i.kind === 'trailer') || items[0] || null;
  for (const i of items) i.primary = primary ? i === primary : false;
  if (primary) primary.primary = true;

  const seasons = {};
  const ungrouped = [];
  for (const i of items) {
    if (i.season === null) ungrouped.push(i);
    else (seasons[i.season] = seasons[i.season] || []).push(i);
  }

  return {
    source,
    items,
    primary,
    groups: {
      seasons: Object.keys(seasons).map(Number).sort((a, b) => a - b).map((n) => ({ season: n, items: seasons[n] })),
      ungrouped
    },
    /* A menu with one item is worse than no menu. */
    picker: { show: items.length > 1, defaultVideoId: primary ? primary.videoId : null, count: items.length },
    totals: {
      videos: (o.pageProps && o.pageProps.mainColumnData && o.pageProps.mainColumnData.videos && o.pageProps.mainColumnData.videos.total) || null,
      listed: items.length
    }
  };
}

module.exports = { buildTrailerList, normalizeKind, compareItems, KIND_ORDER };
