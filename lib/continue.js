/* What a Continue watching tile does when it is clicked.

   The row is called Continue watching, so a tile resumes: an episode goes
   straight back to the player at the position the library saved, not to a page
   about it. The recent entry is what makes that possible, because it carries
   the series the episode belongs to, its name, and the container the provider
   served it in.

   An episode with nothing in the entry to resume from cannot be resolved at
   all, and there is no series to open either: the tile opens nothing and the
   row is left alone. A sheet with no title in it is never the answer. */
(function (root) {
  'use strict';

  /* mode 'open'   - a film or a series tile, which has a sheet of its own
     mode 'resume' - an episode, played from its saved position
     mode 'none'   - nothing to resolve, so nothing happens */
  function tileTarget(kind, rec) {
    if (kind !== 'episode') return { mode: 'open' };
    const r = rec || null;
    if (!r || !(r.ext || r.seriesId)) return { mode: 'none' };
    return {
      mode: 'resume',
      opts: {
        seriesId: r.seriesId || '',
        ext: r.ext || 'mp4',
        name: r.name || 'Episode',
        subtitle: r.subtitle || '',
        seriesName: r.series || '',
        art: r.art || ''
      }
    };
  }

  root.Continue = { tileTarget: tileTarget };
})(typeof window !== 'undefined' ? window : globalThis);
