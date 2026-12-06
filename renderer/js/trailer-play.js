'use strict';
/* Nova - one call for the sheet, whatever the trailer turned out to be.

   The main process resolves the chain (IMDb -> Dailymotion -> the film's own
   thirty seconds) inside one four-second deadline, and always answers with
   something playable. This file turns that answer into the app's own player,
   so the sheet does not know or care which source answered: same #player, same
   control bar, same aspect handling, same fullscreen.

   It never leaves a spinner: the promise settles inside the deadline, and the
   only false it can return is a provider stream address that could not be
   built, which the sheet already knows how to show.
*/
(function () {
  const API = window.API;

  const Play = {
    last: null,
    lastItem: null,
    lastSource: '',
    /* One attempt per launch per title. A miss is remembered, so nothing can
       spend ten chain attempts on the same title on one launch, and a title
       that missed stays missed until the viewer asks for it again: an explicit
       press passes `again`. */
    misses: new Map(),

    key(item) {
      const it = item || {};
      return String(it.kind || 'movie') + ':' + (it.id == null ? '' : it.id);
    },

    async start(item, opts) {
      const o = opts || {};
      if (!item || !window.Player || typeof window.Player.play !== 'function') return false;
      const key = this.key(item);
      if (!o.again && this.misses.has(key)) return false;
      let r = null;
      try { r = await API.trailerResolve(item); } catch (e) { r = null; }
      this.last = r;
      this.lastItem = item;
      this.lastSource = (r && r.source) || '';
      if (!r || !r.ok || !r.url) { this.misses.set(key, true); return false; }
      this.misses.delete(key);

      const base = {
        url: r.url,
        ext: r.ext || 'mp4',
        transient: true,
        source: r.source,
        /* The title that resolved this trailer travels with it. Without these
           the picker asks main for a tconst by name with no year, which lands
           on a remake's gallery, misses the page the chain already cached, and
           paints an empty strip. */
        tconst: r.tconst || item.tconst || item.imdbId || '',
        /* Raw: a provider year can be "2010-07-15", and main parses it. */
        year: item.year || item.released || 0,
        kind: item.kind || 'movie',
        id: item.id,
        name: item.name || '',
        art: item.art || item.cover || '',
        /* The caption and the player's source word come from this one branch,
           so they can never disagree. */
        subtitle: o.subtitle || (r.source === 'clip' ? 'Preview' : 'Trailer')
      };

      if (r.clip) {
        /* The film's own window: seek in, stop out, card over the first
           seconds. The card is the title, so a clip never reads as a broken
           trailer. */
        window.Player.play(Object.assign(base, {
          startAt: r.clip.startAt,
          endAt: r.clip.endAt,
          titleCard: item.name || '',
          cardSeconds: r.clip.cardSeconds || 3.5
        }));
      } else {
        window.Player.play(base);
      }
      if (window.Trailer) window.Trailer.stopAll();
      return true;
    },

    /* The player calls this once if a trailer's media answers 403 or its
       signature ran out: one re-resolve, then the same path. */
    async replay(item) {
      if (!item) return false;
      let r = null;
      try { r = await API.trailerResolveRefresh(item); } catch (e) { r = null; }
      if (!r || !r.ok || !r.url) return false;
      window.Player.play({
        url: r.url, ext: r.ext || 'mp4', transient: true, source: r.source,
        tconst: r.tconst || item.tconst || '', year: Number(item.year || item.released || 0) || 0,
        kind: item.kind || 'movie', id: item.id, name: item.name || '', art: item.art || item.cover || ''
      });
      return true;
    },

    /* What the badge should say: a real trailer, a teaser, or the preview. */
    label() {
      const r = this.last;
      if (!r) return '';
      if (r.source === 'clip') return 'Preview';
      if (r.type === 'teaser') return 'Teaser';
      return 'Trailer';
    }
  };

  window.TrailerPlay = Play;
})();
