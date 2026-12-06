'use strict';
/* Nova - Xtream data layer. Normalises provider payloads and caches lists in memory. */
(function () {
  const nova = window.nova;
  const cache = new Map();
  const TTL = 10 * 60 * 1000;

  function pick(obj, keys, dflt) {
    for (const k of keys) {
      const v = obj[k];
      if (v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== '0' || (v === 0 && dflt === undefined)) return v;
    }
    return dflt;
  }
  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  let SERVER = '';
  function setServer(url) { SERVER = String(url || '').replace(/\/+$/, ''); }
  /* Providers are inconsistent about artwork paths: absolute URLs, a path
     with a leading slash, a bare relative path, a protocol-relative URL, or a
     Windows-style backslash path. All of them have to resolve, because a path
     that does not is a blank card, and a blank card reads as "no library". */
  function absArt(v) {
    let s = String(v == null ? '' : v).trim().replace(/^["']+|["']+$/g, '').replace(/\\/g, '/');
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    /* The catalogue can hydrate before the session reports its address, so the
       base comes from either the API session or the app's own server field. */
    const base = SERVER || (window.UI && UI.App && UI.App.server) || '';
    if (!base) return '';
    return joinArt(base, s);
  }

  function joinArt(base, s) {
    const b = String(base).replace(/\/+$/, '');
    if (/^\/\//.test(s)) return b.split('://')[0] + ':' + s;
    if (/^\//.test(s)) return b + s;
    return b + '/' + s.replace(/^(\.\/)+/, '');
  }

  async function cached(key, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.ts < TTL) return hit.val;
    const val = await fn();
    cache.set(key, { ts: Date.now(), val });
    return val;
  }
  function clearCache(prefix) {
    for (const k of [...cache.keys()]) if (!prefix || k.startsWith(prefix)) cache.delete(k);
  }

  function epgNorm(p) {
    if (!p) return null;
    const raw = { start: p.s != null ? p.s : p.start, stop: p.e != null ? p.e : p.stop };
    const toS = v => (v != null && v > 1e11 ? Math.round(v / 1000) : v);
    return { start: toS(raw.start), stop: toS(raw.stop), title: p.t || p.title || '', desc: p.d || p.desc || '' };
  }

  const API = {
    clearCache,
    // ---- auth
    /* Catalogue rows come off disk raw, with the provider's own field names.
       This is where they become what the screens draw, artwork included. */
    /* The catalogue store has usually finished a row before it gets here: it
       resolves art against the server address and stamps the kind. So this
       fills gaps and never blanks a field that is already set. Blanking was
       the bug that left every card on the home screen without a poster: the
       store rows carry `art` and no raw provider field names, so a rebuild
       from those names wrote an empty string over a good URL. */
    decorate: (section, it) => {
      if (!it) return it;
      const raw = it.kind || section || 'movie';
      const kind = raw === 'vod' ? 'movie' : raw;
      if (!it.kind) it.kind = kind;
      const chains = kind === 'series'
        ? [['art', 'cover', 'stream_icon', 'movie_image', 'cover_big', 'backdrop_path'], ['backdrop', 'backdrop_path', 'cover']]
        : kind === 'live'
          ? [['art', 'stream_icon', 'icon']]
          : [['art', 'stream_icon', 'movie_image', 'cover', 'cover_big', 'backdrop_path'], ['backdrop', 'backdrop_path', 'movie_image']];
      for (const chain of chains) {
        const field = chain[0];
        const found = (it[field] ? absArt(it[field]) : '') || absArt(pick(it, chain.slice(1), ''));
        if (found) it[field] = found;
        else if (it[field] === undefined) it[field] = '';
      }
      return it;
    },
    /* Cast, provider first, TMDB when the provider sends none. Cached in the
       main process per title; the renderer keeps its own copy per title too. */
    actor: (name) => cached('actor:' + String(name || '').toLowerCase(), () => nova.actor(name)),
    credits: (item) => cached('cast:' + (item && item.kind) + ':' + (item && item.id), () => nova.credits(item)),
    connect: async (p) => { const r = await nova.connect(p); if (r && r.server_url) setServer(r.server_url); return r; },
    autoConnect: async () => { const r = await nova.autoConnect(); if (r && r.server_url) setServer(r.server_url); return r; },
    logout: () => nova.logout(),
    user: () => nova.user(),

    // ---- live
    liveCategories: () => cached('liveCats', async () => {
      const r = await nova.call('get_live_categories');
      return (Array.isArray(r) ? r : []).map(c => ({ id: String(c.category_id), name: c.category_name || 'Unnamed' }));
    }),
    liveStreams: (catId) => cached('live:' + (catId || 'all'), async () => {
      const r = await nova.call('get_live_streams', catId ? { category_id: catId } : undefined);
      return (Array.isArray(r) ? r : []).map(s => ({
        kind: 'live',
        id: String(s.stream_id),
        name: s.name || 'Channel',
        num: num(s.num, 0),
        catId: String(s.category_id || ''),
        art: absArt(pick(s, ['stream_icon', 'movie_image', 'cover', 'cover_big', 'backdrop_path'], '')),
        epgId: s.epg_channel_id ? String(s.epg_channel_id) : '',
        archive: String(s.tv_archive) === '1',
        ext: 'm3u8'
      }));
    }),

    // ---- movies
    /* A YouTube id straight off the provider's row, when it carries one. The
       detail sheet and the trailer request read this field; nothing is invented
       when the row has none. */
    vodCategories: () => cached('vodCats', async () => {
      const r = await nova.call('get_vod_categories');
      return (Array.isArray(r) ? r : []).map(c => ({ id: String(c.category_id), name: c.category_name || 'Unnamed' }));
    }),
    vodStreams: (catId) => cached('vod:' + (catId || 'all'), async () => {
      const r = await nova.call('get_vod_streams', catId ? { category_id: catId } : undefined);
      return (Array.isArray(r) ? r : []).map(s => ({
        kind: 'movie',
        id: String(s.stream_id),
        name: s.name || 'Untitled',
        catId: String(s.category_id || ''),
        art: absArt(pick(s, ['stream_icon', 'movie_image', 'cover', 'cover_big', 'backdrop_path'], '')),
        rating: num(s.rating, 0),
        added: num(s.added, 0),
        youtube: String(s.youtube_trailer || s.youtube || '').trim(),
        ext: s.container_extension || 'mp4'
      }));
    }),
    vodInfo: (id) => cached('vodinfo:' + id, async () => {
      const r = await nova.vodInfo(id);
      const info = (r && r.info) || {};
      const md = (r && r.movie_data) || {};
      return {
        id: String(id),
        name: pick(info, ['name'], md.name) || 'Untitled',
        art: absArt(pick(info, ['movie_image', 'cover_big'], md.stream_icon)),
        backdrop: absArt(pick(info, ['backdrop_path', 'movie_image'], '')),
        plot: pick(info, ['plot', 'description'], ''),
        cast: pick(info, ['cast', 'actors'], ''),
        director: pick(info, ['director'], ''),
        genre: pick(info, ['genre'], ''),
        released: pick(info, ['releasedate', 'release_date'], ''),
        duration: pick(info, ['duration'], ''),
        rating: num(pick(info, ['rating'], 0), 0),
        ext: md.container_extension || 'mp4',
        subs: Array.isArray(info.subtitles) ? info.subtitles.map(x => ({ label: x.language || x.lang || 'Subtitle', lang: x.language || x.lang || '', url: x.url || x.src || '' })).filter(x => x.url) : [],
        tmdb: pick(info, ['tmdb_id'], ''),
        youtube: String(pick(info, ['youtube_trailer', 'youtube'], '') || '').trim()
      };
    }),

    // ---- series
    seriesCategories: () => cached('seriesCats', async () => {
      const r = await nova.call('get_series_categories');
      return (Array.isArray(r) ? r : []).map(c => ({ id: String(c.category_id), name: c.category_name || 'Unnamed' }));
    }),
    seriesList: (catId) => cached('series:' + (catId || 'all'), async () => {
      const r = await nova.call('get_series', catId ? { category_id: catId } : undefined);
      return (Array.isArray(r) ? r : []).map(s => ({
        kind: 'series',
        id: String(s.series_id),
        name: s.name || 'Untitled',
        catId: String(s.category_id || ''),
        art: absArt(pick(s, ['cover', 'stream_icon', 'movie_image', 'cover_big', 'backdrop_path'], '')),
        backdrop: absArt(pick(s, ['backdrop_path'], '')),
        plot: pick(s, ['plot'], ''),
        rating: num(pick(s, ['rating'], 0), 0),
        released: pick(s, ['releaseDate'], ''),
        genre: pick(s, ['genre'], ''),
        youtube: String(s.youtube_trailer || s.youtube || '').trim()
      }));
    }),
    seriesInfo: (id) => cached('seriesinfo:' + id, async () => {
      const r = await nova.seriesInfo(id);
      const info = (r && r.info) || {};
      const epsRaw = (r && r.episodes) || {};
      const seasons = [];
      const keys = Object.keys(epsRaw).sort((a, b) => num(a, 0) - num(b, 0));
      for (const k of keys) {
        const list = Array.isArray(epsRaw[k]) ? epsRaw[k] : [];
        seasons.push({
          number: num(k, seasons.length + 1),
          episodes: list.map(e => ({
            kind: 'episode',
            id: String(e.id),
            name: e.title || ('Episode ' + (e.episode_num || '')),
            num: num(e.episode_num, 0),
            season: num(e.season, num(k, 1)),
            ext: e.container_extension || 'mp4',
            art: absArt((e.info && (e.info.movie_image || e.info.cover_big)) || ''),
            plot: (e.info && (e.info.plot || e.info.overview)) || '',
            duration: (e.info && (e.info.duration || e.info.episode_run_time)) || '',
            rating: num(e.info && e.info.rating, 0)
          }))
        });
      }
      return {
        id: String(id),
        name: pick(info, ['name'], 'Untitled'),
        art: absArt(pick(info, ['cover', 'movie_image'], '')),
        backdrop: absArt(pick(info, ['backdrop_path'], '')),
        plot: pick(info, ['plot'], ''),
        cast: pick(info, ['cast'], ''),
        director: pick(info, ['director'], ''),
        genre: pick(info, ['genre'], ''),
        released: pick(info, ['releaseDate', 'releasedate'], ''),
        rating: num(pick(info, ['rating'], 0), 0),
        seasons
      };
    }),

    // ---- epg helpers (the parser emits compact keys: s/e/t/d)
    shortEpg: (channelId) => nova.call('get_short_epg', { stream_id: channelId, limit: 6 }).catch(() => null),
    nowNext: async (epgId) => {
      const r = await nova.epgNowNext(epgId).catch(() => null);
      return r ? { now: epgNorm(r.now), next: epgNorm(r.next) } : { now: null, next: null };
    },
    epgWindow: async (ids, from, to) => {
      const r = await nova.epgWindow(ids, from, to).catch(() => ({}));
      const out = {};
      for (const k of Object.keys(r || {})) out[k] = (r[k] || []).map(epgNorm);
      return out;
    },
    shortEpg: (ids) => nova.epgShort(ids),
    epgStatus: () => nova.epgStatus(),
    epgRefresh: () => nova.epgRefresh(),

    // ---- streams
    streamUrl: (kind, id, ext) => nova.streamUrl(kind, id, ext),
    trailerFind: (item) => cached('trailer:' + (item.kind || 'movie') + ':' + item.id, () => nova.trailerFind(item)),
    trailerTest: () => nova.trailerTest(),
    /* Not cached in the renderer: a signed URL is short-lived and the main
       process owns its own cache and its own Expires. */
    trailerResolve: (item) => nova.trailerResolve(item),
    /* The picker's data. The main process owns the paging, the cache and the
       budget; the renderer only paints what comes back and asks again as the
       walk continues. */
    trailerGallery: (req) => nova.trailerGallery(req),
    trailerGalleryPrefetch: (req) => nova.trailerGalleryPrefetch(req),
    trailerSeasons: (req) => nova.trailerSeasons(req),
    trailerVideo: (req) => nova.trailerVideo(req),
    trailerYoutube: (item) => nova.trailerYoutube(item),
    openExternal: (u) => nova.open(u),
    trailerResolveRefresh: (item) => nova.trailerResolveRefresh(item),
    /* IMDb ratings, asked of the main process and not cached here: it owns the
       30-day cache and answers a whole shelf in one call. */
    ratingsStatus: () => nova.ratings.status(),
    ratingsLookup: (item) => nova.ratings.lookup(item),
    ratingsLookupMany: (items) => nova.ratings.lookupMany(items),
    ratingsFeatured: (item) => nova.ratings.featured(item),
    subtitles: (url) => nova.subs(url),

    // ---- library
    getLibrary: () => nova.getLibrary(),
    setLibrary: (l) => nova.setLibrary(l),
    getSettings: () => nova.getSettings(),
    setSettings: (s) => nova.setSettings(s),
    info: () => nova.info(),
    clearCache: (prefix) => clearCache(prefix),

    // ---- catalogue store (disk, written by the main process)
    catalogOpen: (arg) => nova.catalogOpen(arg || {}),
    catalogAll: (section) => nova.catalogAll(section),
    catalogCats: () => nova.catalogCats(),
    catalogStatus: () => nova.catalogStatus(),
    diag: () => nova.diagRun(),
    diagLast: () => nova.diagLast(),
    copy: (text) => nova.clipboardWrite(text),
    catalogSync: () => nova.catalogSync(),
    indexGet: () => nova.indexGet(),
    indexPut: (d) => nova.indexPut(d),
    bootMark: (n) => nova.bootMark(n),
    popularGet: () => nova.popularGet(),
    tmdbBackdrop: (item) => cached('wide:' + (item.kind || 'movie') + ':' + (item.name || '') + ':' + (item.released || ''), () => nova.tmdbBackdrop(item)),
    logo: (item) => cached('logo:' + (item.kind || 'movie') + ':' + (item.name || '') + ':' + (item.released || ''), () => nova.tmdbLogo(item)),
    related: (item) => cached('related:' + (item.kind || 'movie') + ':' + item.id, () => nova.related(item)),
    popularRefresh: () => nova.popularRefresh(),
    onWinState: (cb) => nova.onWinState(cb),
    winRestoreAt: (relX) => nova.winRestoreAt(relX),
    onPopularUpdated: (cb) => nova.onPopularUpdated(cb),
    onCatalogProgress: (cb) => nova.onCatalogProgress(cb),
    onAuthReady: (cb) => nova.onAuthReady(cb)
  };

  window.API = API;
})();
