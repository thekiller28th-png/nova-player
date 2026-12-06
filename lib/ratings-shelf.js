'use strict';
/* Nova - one shelf, one ratings call.

   The renderer hands over a shelf of cards and gets answers back in the same
   order. Cards that already carry a tconst go straight into a single
   titles(ids: [...]) request; the ones the provider only names are resolved
   first, a few at a time, through the suggestion endpoint and the title's own
   stated titles, and then the whole shelf is fetched in one call. The
   resolution is cached for 30 days, so the second visit to a shelf costs one
   request.

   Nothing unresolved becomes a number. A card with no tconst, an unknown
   tconst or a title with no rating answers ok:false and the card draws
   nothing: blank rather than wrong. */

const gql = require('./imdb-rating-gql');

const TCONST = /^tt\d+$/;
const RESOLVE_CONCURRENCY = 4;

async function forShelf(items, opts) {
  const list = Array.isArray(items) ? items : [];
  const ids = list.map((it) => String((it && (it.tconst || it.imdbId)) || '').trim());

  /* Resolve the names the provider gave us. Bounded, because each miss is a
     suggestion call plus up to three title reads. */
  const unknown = [];
  for (let i = 0; i < list.length; i++) if (!TCONST.test(ids[i])) unknown.push(i);
  for (let k = 0; k < unknown.length; k += RESOLVE_CONCURRENCY) {
    await Promise.all(unknown.slice(k, k + RESOLVE_CONCURRENCY).map(async (i) => {
      const it = list[i] || {};
      let t = null;
      try {
        t = await gql.tconstFor({
          name: it.name || it.title || '',
          year: it.year || it.released || 0
        }, opts);
      } catch (e) { t = null; }
      if (t && t.ok && t.tconst) ids[i] = t.tconst;
    }));
  }

  /* One request for the whole shelf, in the order the shelf asked. A shelf
     longer than the endpoint's batch limit is asked in consecutive chunks
     rather than having its tail answered as "no rating" for thirty days. */
  const want = [];
  const seen = new Set();
  for (const id of ids) if (TCONST.test(id) && !seen.has(id)) { seen.add(id); want.push(id); }
  const byId = new Map();
  for (let k = 0; k < want.length; k += gql.BATCH_MAX) {
    const chunk = want.slice(k, k + gql.BATCH_MAX);
    let out = [];
    try { out = await gql.ratingForMany(chunk, opts); } catch (e) { out = []; }
    chunk.forEach((id, j) => byId.set(id, out[j] || null));
  }

  return list.map((it, i) => {
    const id = ids[i];
    if (!TCONST.test(id)) return { ok: false, reason: 'no-match', source: gql.SOURCE };
    const r = byId.get(id);
    if (!r || !r.ok || typeof r.rating !== 'number') {
      return { ok: false, reason: (r && r.reason) || 'no-rating', tconst: id, source: gql.SOURCE };
    }
    return { ok: true, rating: r.rating, votes: r.votes == null ? null : r.votes, tconst: id, source: gql.SOURCE };
  });
}

module.exports = { forShelf };
