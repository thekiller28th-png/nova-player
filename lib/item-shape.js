'use strict';
/* Nova - the shape of a catalogue item.

   One item is built in more than one place: the main process normalises rows
   as it writes a section to disk, and the renderer normalises the payload of a
   live call. When those two disagree about a field, the field disappears on
   one path and every screen that reads it sees nothing - which is exactly how
   the provider's own trailer id was lost. So the field list lives here once
   and both call in.

   What is NOT here is how artwork resolves. The main process resolves against
   the server address it was given; the renderer resolves against the session
   it may not have reported yet. Those two are different on purpose, so each
   caller resolves its own `art` and hands the finished string over.

   Nothing here touches the network or the filesystem. */

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ItemShape = api;
})(typeof self !== 'undefined' ? self : this, function () {
  function pick(obj, keys, dflt) {
    for (const k of keys) {
      const v = obj[k];
      if (v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== '0') return v;
      if (v === 0 && dflt === undefined) return v;
    }
    return dflt;
  }
  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  function str(v) { return v == null ? '' : String(v); }

  /* The provider's own trailer id, when the row carries one. Never invented:
     a row without one yields an empty string and takes the lookup chain. */
  function trailerId(row) {
    return str(pick(row, ['youtube_trailer', 'youtube'], '')).trim();
  }

  function movie(row, art) {
    return {
      kind: 'movie',
      id: str(row.stream_id),
      name: row.name || 'Untitled',
      catId: str(row.category_id),
      art: art || '',
      rating: num(row.rating, 0),
      added: num(row.added, 0),
      /* A film's own date. The panel states it as `releasedate` (that is what
         get_vod_info returns) and leaves it off some rows entirely, so it is
         read the way the series path reads its release and left empty when the
         row says nothing: an empty string, never a guessed year. */
      released: str(pick(row, ['releasedate', 'release_date', 'released'], '')),
      youtube: trailerId(row),
      ext: row.container_extension || 'mp4'
    };
  }

  function series(row, art) {
    return {
      kind: 'series',
      id: str(row.series_id),
      name: row.name || 'Untitled',
      catId: str(row.category_id),
      art: art || '',
      backdrop: str(pick(row, ['backdrop_path'], '')),
      plot: str(pick(row, ['plot'], '')),
      rating: num(pick(row, ['rating'], 0), 0),
      released: str(pick(row, ['releaseDate'], '')),
      /* A show's own dates. `added` is the field a panel sends for films and
         almost never for series; last_modified is the one it does send, and it
         is what the Recently added sort falls back to for a show. Both are
         kept, neither is invented: a row without them yields 0. */
      added: num(row.added, 0),
      lastModified: num(row.last_modified, 0),
      genre: str(pick(row, ['genre'], '')),
      youtube: trailerId(row)
    };
  }

  function live(row, art) {
    return {
      kind: 'live',
      id: str(row.stream_id),
      name: row.name || 'Channel',
      num: num(row.num, 0),
      catId: str(row.category_id),
      art: art || '',
      epgId: row.epg_channel_id ? str(row.epg_channel_id) : '',
      archive: str(row.tv_archive) === '1',
      ext: 'm3u8'
    };
  }

  function category(row) {
    return { id: str(row.category_id), name: row.category_name || 'Unnamed' };
  }

  /* A title's own record, as the detail sheet reads it. `art` and `backdrop`
     are resolved by the caller; the fallback to the movie_data copy of the
     poster is decided here so both paths fall back the same way. */
  function title(id, payload, art, backdrop) {
    const info = (payload && payload.info) || {};
    const md = (payload && payload.movie_data) || {};
    return {
      id: str(id),
      name: pick(info, ['name'], md.name) || 'Untitled',
      art: art || '',
      backdrop: backdrop || '',
      plot: str(pick(info, ['plot', 'description'], '')),
      cast: str(pick(info, ['cast', 'actors'], '')),
      director: str(pick(info, ['director'], '')),
      genre: str(pick(info, ['genre'], '')),
      released: str(pick(info, ['releasedate', 'release_date'], '')),
      duration: str(pick(info, ['duration'], '')),
      rating: num(pick(info, ['rating'], 0), 0),
      ext: md.container_extension || 'mp4',
      subs: Array.isArray(info.subtitles)
        ? info.subtitles
          .map((x) => ({ label: x.language || x.lang || 'Subtitle', lang: x.language || x.lang || '', url: x.url || x.src || '' }))
          .filter((x) => x.url)
        : [],
      tmdb: str(pick(info, ['tmdb_id'], '')),
      youtube: str(pick(info, ['youtube_trailer', 'youtube'], '')).trim()
    };
  }

  return { pick, num, movie, series, live, category, title, trailerId };
});
