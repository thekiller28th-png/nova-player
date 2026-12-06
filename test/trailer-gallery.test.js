'use strict';
const assert = require('assert');
const {
  buildGallery, paginate, seasonMarker, seasonCount, galleryUrl, galleryPage, GALLERY_HEADERS,
  loadCache, saveCache, cachePath, cacheUsable, CACHE_TTL_MS, claimsWhole, isBigger
} = require('../lib/trailer-gallery.js');

let passed = 0, failed = 0;
/* async-aware: a rejected promise is a failure, not a silent pass */
async function ok(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.log('  FAIL ' + name + '\n    ' + (e && e.message)); }
}

/* Real shape from imdb.com/title/tt0944947/videogallery/ and tt0098904's. */
const n = (id, kind, name, pt, extra) => ({
  node: Object.assign({
    id, name: { value: name }, contentType: { displayName: { value: kind } },
    runtime: { value: 120 }, thumbnail: { url: 'https://img/' + id },
    primaryTitle: pt ? { id: pt.id, titleType: { id: pt.type }, titleText: { text: pt.name } } : null
  }, extra || {})
});

const GOT = 'tt0944947';
const page = (edges, total, cursor) => ({
  contentData: { data: { title: { videoStrip: { edges, total, pageInfo: cursor ? { endCursor: cursor } : null } } } }
});
const titlePage = (seasons) => ({ mainColumnData: { episodes: { seasons: seasons.map((s) => ({ number: s })) } } });

const GOT_PAGE = page([
  n('vi59490329', 'Trailer', 'Official Series Trailer', { id: GOT, type: 'tvSeries', name: 'Game of Thrones' }),
  n('vi2724248601', 'Video', 'Liam Cunningham Talks Starbucks Cups', { id: 'tt10166620', type: 'tvEpisode', name: 'IMDb at SDCC 2019' }),
  n('vi1', 'Trailer', 'Season 8, Episode 5 Preview', { id: GOT, type: 'tvSeries' }),
  n('vi2', 'Trailer', 'Season 8 Episode 4 Trailer', { id: GOT, type: 'tvSeries' }),
  n('vi3', 'Trailer', 'Game Of Thrones: Season 8', { id: GOT, type: 'tvSeries' }),
  n('vi4', 'Promo', 'Season 8, Episode 6 Preview', { id: GOT, type: 'tvSeries' }),
  n('vi5', 'Trailer', 'Seasons 1-6 Recap', { id: GOT, type: 'tvSeries' }),
  n('vi6', 'Clip', '"House of the Dragon" Season 1 in Under 3 Minutes', { id: 'tt32383738', type: 'tvEpisode' })
], 302, 'cursor-1');

(async () => {
  console.log('Trailer gallery');

  await ok('the season marker needs an explicit word or an S-number', () => {
    assert.strictEqual(seasonMarker('Season 2').season, 2);
    assert.strictEqual(seasonMarker('S2').season, 2);
    assert.strictEqual(seasonMarker('Series 2').season, 2);
    assert.strictEqual(seasonMarker('Game of Thrones 2').season, null);
    assert.strictEqual(seasonMarker('2019 Trailer').season, null);
    assert.strictEqual(seasonMarker('Seinfeld: Clip 4').season, null);
  });

  await ok('a name naming two seasons states neither', () => {
    const m = seasonMarker('Seasons 1-6 Recap');
    assert.strictEqual(m.season, null);
    assert.strictEqual(m.reason, 'multiple-seasons');
  });

  await ok('a season and an episode can both be stated', () => {
    const m = seasonMarker('Season 8, Episode 6 Preview');
    assert.strictEqual(m.season, 8);
    assert.strictEqual(m.episode, 6);
  });

  await ok('the season count comes from the title page payload', () => {
    assert.strictEqual(seasonCount(titlePage([1, 2, 3, 4, 5, 6, 7, 8])), 8);
    assert.strictEqual(seasonCount({}), null);
  });

  const g = buildGallery({ pages: [GOT_PAGE], showTconst: GOT, seasonCount: 8 });

  await ok('every season the show has appears, empty ones included', () => {
    const c = buildGallery({ pages: [GOT_PAGE], showTconst: GOT, seasonCount: 8, complete: true });
    assert.strictEqual(c.groups.seasons.length, 8);
    assert.deepStrictEqual(c.groups.seasons.map((s) => s.season), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepStrictEqual(c.groups.seasons.filter((s) => s.empty).map((s) => s.season), [1, 2, 3, 4, 5, 6, 7]);
    assert.strictEqual(c.totals.statedSeasons, 1);
  });

  await ok('a show-attributed video with a season marker lands in that season', () => {
    const s8 = g.groups.seasons.find((s) => s.season === 8);
    /* vi4 is a Promo, so it is in extras rather than the default list. */
    assert.deepStrictEqual(s8.items.map((i) => i.videoId).sort(), ['vi1', 'vi2', 'vi3']);
    assert.deepStrictEqual(s8.extras.map((i) => i.videoId), ['vi4']);
    for (const i of s8.items.concat(s8.extras)) assert.strictEqual(i.basis, 'name-marker');
  });

  await ok('the episode number is carried when the name states it', () => {
    const ep6 = g.items.find((i) => i.videoId === 'vi4');
    assert.strictEqual(ep6.season, 8);
    assert.strictEqual(ep6.episode, 6);
    assert.strictEqual(ep6.kind, 'other');
  });

  await ok('a video about another title never enters a season', () => {
    const other = g.items.find((i) => i.videoId === 'vi2724248601');
    assert.strictEqual(other.season, null);
    assert.strictEqual(other.basis, 'other-title');
    /* It is a Video, so it belongs to the series-level extras, never a season. */
    assert.strictEqual(g.groups.seriesExtras.some((i) => i.videoId === 'vi2724248601'), true);
    for (const s of g.groups.seasons) {
      assert.strictEqual(s.items.concat(s.extras).some((i) => i.videoId === 'vi2724248601'), false);
    }
  });

  await ok('a multi-season recap stays at series level', () => {
    const recap = g.items.find((i) => i.videoId === 'vi5');
    assert.strictEqual(recap.season, null);
    assert.strictEqual(recap.basis, 'multiple-seasons');
  });

  await ok('a season tconst attribution states the season directly', () => {
    const p = page([n('vi9', 'Trailer', 'Official Trailer', { id: 'tt9000001', type: 'tvSeason' })], 1);
    const r = buildGallery({ pages: [p], showTconst: GOT, seasonCount: 3, seasonTconsts: { tt9000001: 3 } });
    assert.strictEqual(r.groups.seasons.find((s) => s.season === 3).items.length, 1);
    assert.strictEqual(r.items[0].basis, 'season-tconst');
  });

  await ok('the player order puts the show first, then seasons ascending', () => {
    assert.strictEqual(g.order[0].group, 'series');
    assert.deepStrictEqual(g.order.slice(1).map((x) => x.group), [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  await ok('source order is kept inside a group', () => {
    const s8 = g.groups.seasons.find((s) => s.season === 8);
    assert.deepStrictEqual(s8.items.map((i) => i.videoId), ['vi1', 'vi2', 'vi3']);
  });

  await ok('clips and interviews sit behind the toggle, not in the default list', () => {
    assert.strictEqual(g.items.some((i) => i.kind === 'clip'), true);
    assert.strictEqual(g.extras.some((i) => i.kind === 'clip'), true);
    assert.strictEqual(g.groups.seriesLevel.some((i) => i.kind === 'clip'), false);
    assert.strictEqual(g.picker.count, g.items.filter((i) => i.kind === 'trailer' || i.kind === 'teaser').length);
    assert(g.picker.extrasCount > 0, JSON.stringify(g.picker));
  });

  await ok('an incomplete fetch marks empty seasons unknown, never none', () => {
    const r = buildGallery({ pages: [GOT_PAGE], showTconst: GOT, seasonCount: 8, complete: false });
    const states = r.groups.seasons.map((s) => s.state);
    assert.strictEqual(states[7], 'has');
    assert.deepStrictEqual(states.slice(0, 7), ['unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
    assert.strictEqual(r.groups.seasons.filter((s) => s.empty).length, 0);
    assert.strictEqual(r.totals.complete, false);
  });

  await ok('a complete fetch marks an empty season none', () => {
    const r = buildGallery({ pages: [GOT_PAGE], showTconst: GOT, seasonCount: 8, complete: true });
    assert.deepStrictEqual(r.groups.seasons.map((s) => s.state), ['none', 'none', 'none', 'none', 'none', 'none', 'none', 'has']);
  });

  await ok('a season group caps what it shows and says how many are hidden', () => {
    const many = page(Array.from({ length: 15 }, (_, i) =>
      n('vi' + (100 + i), 'Trailer', 'Season 4 Trailer ' + i, { id: GOT, type: 'tvSeries' })), 15);
    const r = buildGallery({ pages: [many], showTconst: GOT, seasonCount: 4, perGroupCap: 12 });
    const s4 = r.groups.seasons.find((s) => s.season === 4);
    assert.strictEqual(s4.items.length, 12);
    assert.strictEqual(s4.hidden, 3);
  });

  /* Paging: real behaviour measured against IMDb, GoT's 302 videos over 7 pages. */
  const clock = () => { let t = 0; const sleeps = []; return {
    now: () => t,
    sleep: async (ms) => { sleeps.push(ms); t += ms; },
    sleeps
  }; };

  await ok('paging stops at the page cap and says so', async () => {
    let calls = 0;
    const res = await paginate({ maxPages: 3, budgetMs: 60000, startCursor: 'c0', minSpacingMs: 0, sleep: async () => {},
      fetchPage: async () => { calls++; return { edges: [n('vi' + calls, 'Trailer', 'T', null)], nextCursor: 'c' + calls, total: 999 }; } });
    assert.strictEqual(res.pages, 3);
    assert.strictEqual(res.stop, 'capped');
    assert.strictEqual(res.complete, false);
    assert.strictEqual(res.nodes.length, 3);
  });

  await ok('pages are spaced at least 1200ms apart', async () => {
    const c = clock();
    const stamps = [];
    await paginate({ maxPages: 4, budgetMs: 600000, minSpacingMs: 1200, now: c.now, sleep: c.sleep,
      fetchPage: async () => { stamps.push(c.now()); return { edges: [n('vi' + stamps.length, 'Trailer', 'T', null)], nextCursor: 'c' + stamps.length, total: 9 }; } });
    for (let i = 1; i < stamps.length; i++) assert(stamps[i] - stamps[i - 1] >= 1200, 'gap ' + (stamps[i] - stamps[i - 1]));
  });

  await ok('a page that fails once is retried, not cached as a miss', async () => {
    let calls = 0;
    const res = await paginate({ maxPages: 4, budgetMs: 600000, minSpacingMs: 0, sleep: async () => {},
      fetchPage: async () => {
        calls++;
        if (calls === 2) throw new Error('Failed to fetch');
        return { edges: [n('vi' + calls, 'Trailer', 'T', null)], nextCursor: calls < 3 ? 'c' + calls : null, total: 2 };
      } });
    assert.strictEqual(res.stop, 'complete');
    assert.strictEqual(res.pages, 2);
    assert.strictEqual(res.failures.length, 1);
    assert.strictEqual(res.failures[0].attempt, 1);
    assert.strictEqual(res.attempts, 3);
  });

  await ok('the retries back off 2s, then 4s, then 8s', async () => {
    const c = clock();
    let calls = 0;
    await paginate({ maxPages: 2, budgetMs: 600000, minSpacingMs: 0, now: c.now, sleep: c.sleep,
      fetchPage: async () => { calls++; throw new Error('nope'); } });
    assert.deepStrictEqual(c.sleeps, [2000, 4000, 8000]);
    assert.strictEqual(calls, 4);
  });

  await ok('a page that never answers stops the walk and keeps what it has', async () => {
    let calls = 0;
    const res = await paginate({ maxPages: 8, budgetMs: 600000, minSpacingMs: 0, sleep: async () => {},
      fetchPage: async () => { calls++; if (calls > 1) throw new Error('Failed to fetch'); return { edges: [n('vi1', 'Trailer', 'T', null)], nextCursor: 'x', total: 10 }; } });
    assert.strictEqual(res.pages, 1);
    assert.strictEqual(res.stop, 'error');
    assert.strictEqual(res.complete, false);
    assert.strictEqual(res.nodes.length, 1);
    assert.strictEqual(res.failures.length, 4);
  });

  await ok('an empty page ends the list even though the payload still carries a cursor', async () => {
    const res = await paginate({ maxPages: 8, budgetMs: 600000, minSpacingMs: 0, sleep: async () => {},
      fetchPage: async (cur) => cur ? { edges: [], nextCursor: 'trailing', total: 1 } : { edges: [n('vi1', 'Trailer', 'T', null)], nextCursor: 'c1', total: 1 } });
    assert.strictEqual(res.stop, 'complete');
    assert.strictEqual(res.complete, true);
    assert.strictEqual(res.cursor, null);
    assert.strictEqual(res.pages, 2);
  });

  await ok('the budget stops the walk and marks the fetch partial', async () => {
    const c = clock();
    const res = await paginate({ maxPages: 8, budgetMs: 4000, minSpacingMs: 1200, now: c.now, sleep: c.sleep,
      fetchPage: async () => ({ edges: [n('vi' + Math.random(), 'Trailer', 'T', null)], nextCursor: 'c', total: 302 }) });
    assert.strictEqual(res.stop, 'budget');
    assert.strictEqual(res.complete, false);
    assert(res.pages >= 2 && res.pages <= 4, 'pages ' + res.pages);
    assert(res.elapsedMs <= 4000 + 1200, 'elapsed ' + res.elapsedMs);
  });

  await ok('the paging url is the one the site itself sends', () => {
    const u = galleryUrl('tt0944947', { cursor: 'abc', first: 50 });
    assert(u.indexOf('operationName=TitleVideoGalleryPagination') !== -1);
    assert(u.indexOf('e1710d91c7f00600952ca606dd8af0815f7448b173140e01bdbaf79d582b0187') !== -1);
    const vars = decodeURIComponent(u.split('variables=')[1].split('&extensions=')[0]);
    assert.strictEqual(JSON.parse(vars).first, 50);
    assert.strictEqual(JSON.parse(vars).after, 'abc');
    assert.strictEqual(JSON.parse(decodeURIComponent(galleryUrl('tt1').split('variables=')[1].split('&extensions=')[0])).first, 50);
    assert.strictEqual(GALLERY_HEADERS['x-imdb-client-name'], 'imdb-web-next-localized');
  });

  await ok('a pagination payload parses into edges, cursor and total', () => {
    const p = galleryPage({ data: { title: { videoStrip: { edges: [n('vi1', 'Trailer', 'T', null)], total: 302, pageInfo: { endCursor: 'c9' } } } } });
    assert.strictEqual(p.edges.length, 1);
    assert.strictEqual(p.nextCursor, 'c9');
    assert.strictEqual(p.total, 302);
    assert.throws(() => galleryPage({}), /unexpected gallery payload/);
  });

  await ok('a cached gallery is reused while fresh and refetched once stale', () => {
    const dir = require('fs').mkdtempSync(require('os').tmpdir() + '/gallery-');
    const saved = saveCache({ dir, tconst: GOT, entry: { pages: [GOT_PAGE], cursor: 'c2', total: 302, complete: false, fetchedAt: 1000 } });
    assert.strictEqual(saved.entry.tconst, GOT);
    const hit = loadCache({ dir, tconst: GOT, now: 1000 + 3600 * 1000 });
    assert.strictEqual(hit.usable, true);
    assert.strictEqual(hit.reason, 'fresh-partial');
    assert.strictEqual(hit.cursor, 'c2');
    const stale = loadCache({ dir, tconst: GOT, now: 1000 + CACHE_TTL_MS + 1 });
    assert.strictEqual(stale.usable, false);
    assert.strictEqual(stale.reason, 'stale');
    assert.strictEqual(loadCache({ dir, tconst: 'tt0000001', now: 2000 }).reason, 'missing');
    require('fs').writeFileSync(cachePath(dir, 'tt0000002'), '{not json');
    assert.strictEqual(loadCache({ dir, tconst: 'tt0000002', now: 2000 }).reason, 'corrupt');
    require('fs').rmSync(dir, { recursive: true, force: true });
  });

  await ok('an entry for another title is never used', () => {
    const r = cacheUsable({ tconst: 'tt1', pages: [1], fetchedAt: 1000 }, { tconst: 'tt2', now: 2000 });
    assert.strictEqual(r.usable, false);
    assert.strictEqual(r.reason, 'other-title');
  });

  await ok('the default is the series trailer, not a season preview', () => {
    assert.strictEqual(g.primary.videoId, 'vi59490329');
    assert.strictEqual(g.picker.show, true);
    assert.strictEqual(g.picker.defaultVideoId, 'vi59490329');
  });

  await ok('pages merge without duplicates and keep the cursor', () => {
    const p2 = page([n('vi1', 'Trailer', 'Season 8, Episode 5 Preview', { id: GOT, type: 'tvSeries' }),
      n('vi7', 'Trailer', 'Season 3 Trailer', { id: GOT, type: 'tvSeries' })], 302, 'cursor-2');
    const r = buildGallery({ pages: [GOT_PAGE, p2], showTconst: GOT, seasonCount: 8 });
    assert.strictEqual(r.items.filter((i) => i.videoId === 'vi1').length, 1);
    assert.strictEqual(r.groups.seasons.find((s) => s.season === 3).items.length, 1);
    assert.strictEqual(r.totals.nextCursor, 'cursor-2');
    assert.strictEqual(r.totals.imdbTotal, 302);
  });

  await ok('a film with one video gets no picker', () => {
    const one = page([n('vi11', 'Trailer', 'Official Trailer', null)], 1);
    const r = buildGallery({ pages: [one], showTconst: null });
    assert.strictEqual(r.items.length, 1);
    assert.strictEqual(r.picker.show, false);
    assert.strictEqual(r.groups.seasons.length, 0);
  });

  await ok('nothing at all falls back to the chain as one item', () => {
    const r = buildGallery({ pages: [], fallback: { url: 'https://cdn/x.mp4', source: 'archive', label: 'Trailer' } });
    assert.strictEqual(r.items.length, 1);
    assert.strictEqual(r.source, 'archive');
    assert.strictEqual(r.picker.show, false);
  });

  /* The whole real gallery, harvested page by page from
     imdb.com/title/tt0944947/videogallery/: 302 videos over 7 pages. This is
     the case the 12-item title strip could never answer. */
  const gotAll = JSON.parse(require('fs').readFileSync(__dirname + '/fixtures/got-gallery.json', 'utf8'));
  const full = buildGallery({ pages: gotAll.pages, showTconst: gotAll.showTconst, seasonCount: gotAll.seasonCount, complete: gotAll.complete });

  await ok('the full gallery reaches all 302 videos', () => {
    assert.strictEqual(full.items.length, 302);
    assert.strictEqual(full.totals.imdbTotal, 302);
    assert.strictEqual(full.totals.complete, true);
    assert.strictEqual(full.totals.kindCounts.trailer, 116);
    assert.strictEqual(full.totals.kindCounts.clip, 83);
  });

  await ok('all eight Game of Thrones seasons fill with trailers', () => {
    assert.strictEqual(full.groups.seasons.length, 8);
    assert.deepStrictEqual(full.groups.seasons.map((s) => s.state), ['has', 'has', 'has', 'has', 'has', 'has', 'has', 'has']);
    assert.strictEqual(full.totals.statedSeasons, 8);
    for (const s of full.groups.seasons) {
      assert(s.items.length > 0, 'season ' + s.season + ' empty');
      for (const i of s.items) assert.strictEqual(i.kind === 'trailer' || i.kind === 'teaser', true);
    }
    /* The seasons the 50-item first page left blank. */
    assert.strictEqual(full.groups.seasons.find((s) => s.season === 2).items.length, 1);
    assert.strictEqual(full.groups.seasons.find((s) => s.season === 5).items.length, 1);
  });

  await ok('a season only ever holds videos attributed to the show itself', () => {
    for (const s of full.groups.seasons) {
      for (const i of s.items.concat(s.extras)) {
        assert.strictEqual(i.attachedToShow, true, i.videoId);
        assert(i.basis === 'name-marker' || i.basis === 'season-tconst', i.videoId + ' ' + i.basis);
      }
    }
  });

  await ok('the picker offers 116 trailers, not 302 videos', () => {
    assert.strictEqual(full.picker.show, true);
    assert.strictEqual(full.picker.count, 116);
    assert.strictEqual(full.picker.extrasCount, 186);
    assert.strictEqual(full.extras.length, 186);
  });

  await ok('the same gallery cut short at 4s leaves seasons unknown, not empty', () => {
    const all = gotAll.pages[0].contentData.data.title.videoStrip.edges;
    const firstPage = { contentData: { data: { title: { videoStrip: { edges: all.slice(0, 50), total: 302, pageInfo: { endCursor: 'more' } } } } } };
    const partial = buildGallery({ pages: [firstPage], showTconst: gotAll.showTconst, seasonCount: 8, complete: false });
    assert.strictEqual(partial.items.length, 50);
    assert.strictEqual(partial.groups.seasons.filter((s) => s.state === 'unknown').length, 7);
    assert.strictEqual(partial.totals.complete, false);
    assert.strictEqual(partial.groups.seasons.filter((s) => s.state === 'none').length, 0);
  });

  /* The three-state rule where it was broken: an empty read is not an empty
     title. */
  await ok('an empty first page is a read that answered nothing, not a finished walk', async () => {
    const res = await paginate({ maxPages: 4, budgetMs: 60000, minSpacingMs: 0, sleep: async () => {},
      fetchPage: async () => ({ edges: [], nextCursor: null, total: null }) });
    assert.strictEqual(res.stop, 'empty');
    assert.strictEqual(res.complete, false);
    assert.strictEqual(res.nodes.length, 0);
  });

  await ok('an empty page the source states as zero is a finished walk', async () => {
    const res = await paginate({ maxPages: 4, budgetMs: 60000, minSpacingMs: 0, sleep: async () => {},
      fetchPage: async () => ({ edges: [], nextCursor: null, total: 0 }) });
    assert.strictEqual(res.stop, 'complete');
    assert.strictEqual(res.complete, true);
  });

  await ok('a gallery with no stated total is never complete', () => {
    const empty = page([], null, null);
    const r = buildGallery({ pages: [empty], showTconst: GOT, complete: false });
    assert.strictEqual(r.totals.complete, false);
    assert.strictEqual(r.order[0].state || 'unknown', 'unknown');
    const unstated = buildGallery({ pages: [empty], showTconst: GOT });
    assert.strictEqual(unstated.totals.complete, false);
  });

  await ok('a source that states zero videos is complete, and only then says none', () => {
    const r = buildGallery({ pages: [page([], 0, null)], showTconst: GOT, complete: false });
    assert.strictEqual(r.totals.complete, true);
    assert.strictEqual(r.items.length, 0);
  });

  await ok('a cached gallery with no videos in it is a miss, even when it says complete', () => {
    const r = cacheUsable({ tconst: 'tt1', pages: [page([], 0, null)], complete: true, fetchedAt: 1000 }, { tconst: 'tt1', now: 2000 });
    assert.strictEqual(r.usable, false);
    assert.strictEqual(r.reason, 'no-videos');
  });

  await ok('a page that claims to be the whole list is flagged for a second read', () => {
    assert.strictEqual(claimsWhole({ total: 3, endCursor: null }, [1, 2, 3]), true);
    assert.strictEqual(claimsWhole({ total: 3, endCursor: null }, [1, 2]), false);
    assert.strictEqual(claimsWhole({ total: 74, endCursor: 'cursor' }, [1, 2, 3]), false);
    assert.strictEqual(claimsWhole({ total: null, endCursor: null }, [1, 2, 3]), true);
    assert.strictEqual(claimsWhole({ total: null, endCursor: 'cursor' }, [1, 2, 3]), false);
  });

  await ok('a bigger second read is the page to believe', () => {
    assert.strictEqual(isBigger({ info: { total: 3 }, nodes: [1, 2, 3] }, { info: { total: 74 }, nodes: [1, 2, 3] }), true);
    assert.strictEqual(isBigger({ info: { total: 3 }, nodes: [1, 2, 3] }, { info: { total: 3 }, nodes: [1, 2, 3] }), false);
    assert.strictEqual(isBigger({ info: { total: 3 }, nodes: [1, 2, 3] }, null), false);
  });

  await ok('a show with no per-video season data drops the season rows and says so once', () => {
    /* The shape Breaking Bad came back in: a stated season count, and a list
       whose names carry no season number at all, so every video sits at the
       show level. That is not five empty seasons, it is a source that gave no
       per-season data. */
    const p = page([
      n('vi1', 'Trailer', 'Breaking Bad Season Four', { id: 'tt0903747', type: 'tvSeries', name: 'Breaking Bad' }),
      n('vi2', 'Trailer', 'Breaking Bad Season Four Teaser', { id: 'tt0903747', type: 'tvSeries' }),
      n('vi3', 'Trailer', 'Breaking Bad: Season Four Trailer', { id: 'tt0903747', type: 'tvSeries' })
    ], 3, null);
    const r = buildGallery({ pages: [p], showTconst: 'tt0903747', complete: true, seasonCount: 5 });
    assert.strictEqual(r.seasonsUnavailable, true);
    assert.strictEqual(r.order.length, 1);
    assert.strictEqual(r.order[0].group, 'series');
    assert.strictEqual(r.order[0].items.length, 3);
  });

  await ok('a show with one season populated keeps its season rows', () => {
    const p = page([
      n('vi1', 'Trailer', 'Official Series Trailer', { id: 'tt0903747', type: 'tvSeries', name: 'Breaking Bad' }),
      n('vi2', 'Trailer', 'Season 1 Trailer', { id: 'tt0903747', type: 'tvSeries' })
    ], 2, null);
    const r = buildGallery({ pages: [p], showTconst: 'tt0903747', complete: true, seasonCount: 5 });
    assert.strictEqual(r.seasonsUnavailable, false);
    assert.strictEqual(r.order.length, 6);
  });

  await ok('a show with a video under a season is finished when the read finished', () => {
    const p = page([
      n('vi1', 'Trailer', 'Official Series Trailer', { id: GOT, type: 'tvSeries', name: 'Game of Thrones' }),
      n('vi2', 'Trailer', 'Season 1 Trailer', { id: GOT, type: 'tvSeries' })
    ], 2, null);
    const r = buildGallery({ pages: [p], showTconst: GOT, complete: true, seasonCount: 1 });
    assert.strictEqual(r.totals.complete, true);
  });

  await ok('a film with no seasons is unaffected by the season rule', () => {
    const p = page([n('vi1', 'Trailer', 'Official Trailer', { id: 'tt1375666', type: 'movie', name: 'Inception' })], 1, null);
    const r = buildGallery({ pages: [p], showTconst: 'tt1375666', complete: true });
    assert.strictEqual(r.totals.complete, true);
    assert.strictEqual(r.order[0].state || 'has', 'has');
  });

  await ok('a page with nothing after it that stops short of its own total is not complete', async () => {
    const res = await paginate({ maxPages: 4, budgetMs: 5000, minSpacingMs: 0, sleep: async () => {},
      fetchPage: async () => ({ edges: Array.from({ length: 24 }, (_, i) => ({ node: { id: 'vi' + i } })), nextCursor: null, total: 74 }) });
    assert.strictEqual(res.stop, 'short');
    assert.strictEqual(res.complete, false);
  });

  await ok('a page with nothing after it that reached its own total is complete', async () => {
    const res = await paginate({ maxPages: 4, budgetMs: 5000, minSpacingMs: 0, sleep: async () => {},
      fetchPage: async () => ({ edges: [1, 2, 3].map((i) => ({ node: { id: 'vi' + i } })), nextCursor: null, total: 3 }) });
    assert.strictEqual(res.stop, 'complete');
    assert.strictEqual(res.complete, true);
  });

  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
