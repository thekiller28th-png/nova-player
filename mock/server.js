'use strict';
/* Local mock Xtream Codes provider for Nova's end-to-end test.
   Test-only. Uses the throwaway credentials test/test; no real provider data. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.MOCK_PORT || 8099);
const MEDIA = path.join(__dirname, 'media');
const HLS = path.join(MEDIA, 'hls');
const USER = 'test', PASS = 'test';
const now = () => Math.floor(Date.now() / 1000);

const CATS_LIVE = [
  { category_id: '10', category_name: 'Sports', parent_id: 0 },
  { category_id: '11', category_name: 'Entertainment', parent_id: 0 },
  { category_id: '12', category_name: 'Movies', parent_id: 0 }
];
const CH = [
  ['Sky Sports Main Event', 10, 'ch1', true],
  ['BBC One HD', 11, 'ch2', true],
  ['Cinema Premiere', 12, 'ch3', true],
  ['Discovery Channel', 11, 'ch4', false],
  ['Nat Geo Wild', 11, 'ch5', true],
  ['MBC 2', 12, 'ch6', false],
  ['Sky Sports Premier League', 10, 'ch7', true],
  ['BBC Two', 11, 'ch8', false]
];
const LIVE = CH.map(([name, cat, epg, hasArt], i) => ({
  num: i + 1, name, stream_type: 'live', stream_id: 201 + i,
  stream_icon: hasArt ? `/art/chan${i + 1}.png` : '',
  epg_channel_id: epg, added: String(now() - 86400 * 30), category_id: String(cat),
  custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0
}));

const MOVIE_TITLES = ['Nightfall', 'Iron Meridian', 'The Glass House', 'Hollow Ridge', 'Last Signal', 'Velvet Hour', 'Northbound', 'Paper Lanterns', 'The Silent Coast', 'Dust and Rain', 'Cold Harbour', 'Aurora Line'];
const VOD = MOVIE_TITLES.map((name, i) => ({
  num: i + 1, name, stream_type: 'movie', stream_id: 101 + i,
  stream_icon: i % 4 === 3 ? '' : `/art/poster${i + 1}.png`,
  rating: String((7 + (i % 20) / 10).toFixed(1)), rating_5based: 4, added: String(now() - 86400 * (i + 2)),
  category_id: String(20 + (i % 3)), container_extension: i % 5 === 4 ? 'm3u8' : 'mp4',
  /* The last film carries a real YouTube id so the provider-trailer path is
     measured rather than assumed; every other row carries none. */
  youtube_trailer: i === MOVIE_TITLES.length - 1 ? 'aqz-KE-bpKQ' : '',
  custom_sid: '', direct_source: ''
}));
const VOD_CATS = [
  { category_id: '20', category_name: 'New releases', parent_id: 0 },
  { category_id: '21', category_name: 'Drama', parent_id: 0 },
  { category_id: '22', category_name: 'Action', parent_id: 0 }
];
const SERIES_TITLES = ['Silent Witness', 'The Long Coast', 'Meridian', 'Under Glass', 'Night Shift', 'Harbour Lights'];
/* Recently added has three cases and each one needs a row: two shows that
   differ, two that tie, and one the panel sent no date for at all. Days back,
   with 0 meaning the row carries no last_modified. */
const SERIES_DAYS = [1, 5, 5, 9, 0, 3];
const SERIES = SERIES_TITLES.map((name, i) => ({
  num: i + 1, name, series_id: 301 + i, cover: i % 3 === 2 ? '' : `/art/poster${i + 5}.png`,
  plot: `${name} follows a small team whose work quietly reshapes the town around them.`,
  cast: 'M. Okafor, L. Brandt, S. Reyes', director: 'Ana Vidal', genre: i % 2 ? 'Drama' : 'Crime',
  releaseDate: `${2018 + i}-03-11`, last_modified: SERIES_DAYS[i] ? String(now() - 86400 * SERIES_DAYS[i]) : '', rating: String(7 + (i % 10) / 10),
  rating_5based: 4, backdrop_path: [], youtube_trailer: '', episode_run_time: '48', category_id: '30'
}));
const SERIES_CATS = [{ category_id: '30', category_name: 'Crime drama', parent_id: 0 }];

/* Matlock: the shape he hit - two seasons, and the container extension differs
   per episode, which is what a real panel does. */
SERIES.push({
  num: SERIES.length + 1, name: 'Matlock', series_id: 320, cover: '/art/poster5.png',
  plot: 'A defense attorney returns to practice at a prestigious law firm.',
  cast: 'K. Bates, S. Haysbert', director: 'J. Lee', genre: 'Drama', releaseDate: '2024-09-22',
  last_modified: String(now() - 86400), rating: '7.8', rating_5based: 4, backdrop_path: [],
  youtube_trailer: '', episode_run_time: '45', category_id: '30'
});
function seriesInfo(id) {
  const s = SERIES.find(x => String(x.series_id) === String(id)) || SERIES[0];
  const episodes = {};
  for (let season = 1; season <= 2; season++) {
    episodes[String(season)] = [1, 2, 3].map(n => ({
      id: String(`${s.series_id}${season}${n}`), episode_num: n, title: `Episode ${n}`,
      container_extension: (String(s.series_id) === '320' && n === 2) ? 'm3u8' : (String(s.series_id) === '320' && n === 3) ? 'mkv' : 'mp4',
      custom_sid: '', added: String(now() - 86400 * 10),
      season,
      info: { plot: `Season ${season}, episode ${n} of ${s.name}.`, duration: '00:48:00', rating: 7.5, movie_image: '' },
      direct_source: ''
    }));
  }
  return { seasons: [{ season_number: 1, name: 'Season 1' }, { season_number: 2, name: 'Season 2' }], info: s, episodes };
}

const XMLTV_TITLES = ['Chelsea v Arsenal', 'The One Show', 'EastEnders', 'MasterChef: The Professionals', 'BBC News at Ten', 'Post-Match Analysis', 'Goals of the Season', 'Nightfall', 'The Silent Coast', 'Gold Rush', 'Deadliest Catch', 'Predators of the Delta', 'Sharkfest: Great Whites', 'Fast & Furious 9', 'Bad Boys for Life', 'How It Was Made', 'Wild Egypt'];

function xmltv() {
  const t0 = now() - 3 * 3600;
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv generator-info-name="mock">'];
  CH.forEach(([name, , epgId], ci) => {
    out.push(`  <channel id="${epgId}"><display-name>${name.replace(/&/g, '&amp;')}</display-name></channel>`);
  });
  CH.forEach(([name, , epgId], ci) => {
    let t = t0 + (ci % 2) * 900;
    for (let i = 0; i < 12; i++) {
      const dur = 1800 + (i % 3) * 900;
      const title = XMLTV_TITLES[(ci * 3 + i) % XMLTV_TITLES.length];
      out.push(`  <programme start="${stamp(t)}" stop="${stamp(t + dur)}" channel="${epgId}">
    <title lang="en">${title.replace(/&/g, '&amp;')}</title>
    <desc lang="en">${name} - ${title}.</desc>
  </programme>`);
      t += dur;
    }
  });
  out.push('</tv>');
  return out.join('\n');
}
function stamp(ts) {
  const d = new Date(ts * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}00 +0000`;
}

function json(res, obj, code) {
  const body = JSON.stringify(obj);
  res.writeHead(code || 200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function serveFile(req, res, file, type) {
  let stat;
  try { stat = fs.statSync(file); } catch (e) { res.writeHead(404); return res.end('not found'); }
  const range = req.headers.range;
  const ctype = type || (file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : file.endsWith('.ts') ? 'video/mp2t' : file.endsWith('.srt') ? 'text/plain; charset=utf-8' : 'application/octet-stream');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Number(m[2]) : stat.size - 1;
    res.writeHead(206, {
      'Content-Type': ctype, 'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': end - start + 1
    });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': ctype, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = u.pathname;
  /* TMDB-shaped answers, so the cast path can be measured without a real key:
     one person with a photo, one without, and a name the provider spells
     differently from TMDB. */
  if (p.startsWith('/3/')) {
    const CAST = [
      { id: 1, name: 'M. Okafor', character: 'Ada', profile_path: '/face-okafor.jpg', order: 0 },
      { id: 2, name: 'L. Brandt', character: 'Rune', profile_path: null, order: 1 }
    ];
    if (p === '/3/search/movie') {
      const q = String(u.searchParams.get('query') || '').toLowerCase();
      return json(res, { results: q === 'nightfall' ? [{ id: 9001, title: 'Nightfall', release_date: '2024-05-01' }] : [] });
    }
    /* Two shows: Harbour Lights has a season-2 trailer and nothing for season
       one; Meridian has a season-1 trailer and nothing for season two. */
    if (p === '/3/search/tv') {
      const q = String(u.searchParams.get('query') || '').toLowerCase();
      const shows = { 'harbour lights': { id: 7001, name: 'Harbour Lights', first_air_date: '2023-03-11' }, meridian: { id: 7002, name: 'Meridian', first_air_date: '2019-03-11' } };
      return json(res, { results: shows[q] ? [shows[q]] : [] });
    }
    const sm = p.match(/^\/3\/tv\/(\d+)\/season\/(\d+)\/videos$/);
    if (sm) {
      const show = sm[1], season = sm[2];
      const results = (show === '7001' && season === '2')
        ? [{ site: 'YouTube', key: 'SEASON2TRAILER', type: 'Trailer', name: 'Official Season 2 Trailer', official: true }]
        : (show === '7002' && season === '1')
          ? [{ site: 'YouTube', key: 'SEASON1TRAILER', type: 'Trailer', name: 'Official Season 1 Trailer', official: true }]
          : [];
      return json(res, { results });
    }
    /* A person for the actor page: three credits, one that matches a catalogue
       title exactly, one near miss that must be refused, one that is in no
       catalogue at all. */
    if (p === '/3/search/person') {
      const q = String(u.searchParams.get('query') || '').toLowerCase();
      return json(res, { results: q === 'nadia haddad' ? [{ id: 555, name: 'Nadia Haddad', popularity: 12 }] : [] });
    }
    if (p === '/3/person/555') {
      return json(res, {
        id: 555,
        name: 'Nadia Haddad',
        profile_path: '/face-haddad.jpg',
        combined_credits: { cast: [
          { media_type: 'movie', title: 'Nightfall', release_date: '2024-05-01', character: 'Ada' },
          { media_type: 'movie', title: 'Silent', release_date: '2018-04-01', character: 'Rae' },
          { media_type: 'movie', title: 'Zzz Unknown Movie', release_date: '2001-01-01', character: 'Someone' }
        ] }
      });
    }
    if (p === '/3/movie/9001') {
      return json(res, { id: 9001, credits: { cast: CAST, crew: [{ job: 'Director', name: 'Ana Vidal' }] } });
    }
    return json(res, {});
  }
  const q = u.searchParams;

  if (p === '/player_api.php') {
    if (q.get('username') !== USER || q.get('password') !== PASS) return json(res, { user_info: { auth: 0, status: 'Disabled' } }, 401);
    const action = q.get('action');
    if (!action) return json(res, {
      user_info: {
        username: USER, password: PASS, message: 'Welcome', auth: 1, status: 'Active',
        exp_date: '1893456000', is_trial: '0', active_cons: '1', created_at: '1700000000',
        max_connections: '2', allowed_output_formats: ['m3u8', 'ts']
      },
      server_info: { url: '127.0.0.1', port: String(PORT), https_port: '', server_protocol: 'http', rtmp_port: '', timezone: 'UTC', timestamp_now: now(), time_now: new Date().toISOString().slice(0, 19) }
    });
    const cat = q.get('category_id');
    switch (action) {
      case 'get_live_categories': return json(res, CATS_LIVE);
      case 'get_live_streams': return json(res, cat ? LIVE.filter(s => s.category_id === cat) : LIVE);
      case 'get_vod_categories': return json(res, VOD_CATS);
      case 'get_vod_streams': return json(res, cat ? VOD.filter(s => s.category_id === cat) : VOD);
      case 'get_series_categories': return json(res, SERIES_CATS);
      case 'get_series': return json(res, cat ? SERIES.filter(s => s.category_id === cat) : SERIES);
      case 'get_series_info': return json(res, seriesInfo(q.get('series_id')));
      case 'get_vod_info': {
        const m = VOD.find(x => String(x.stream_id) === String(q.get('vod_id'))) || VOD[0];
        return json(res, {
          info: {
            /* Film 101 carries a real wide backdrop so the billboard's landscape
               case is measurable; every other film has only its poster. */
            movie_image: m.stream_icon, backdrop_path: [String(m.stream_id) === '101' ? '/art/backdrop1.png' : m.stream_icon], plot: `${m.name} - a mock title served by the local test provider so playback can be verified end to end.`,
            cast: 'M. Okafor, L. Brandt, S. Reyes', director: 'Ana Vidal', genre: 'Drama', releasedate: '2024-05-01',
            duration: '01:30:00', rating: m.rating, tmdb_id: '', subtitles: [{ language: 'English', url: `/subs/en.srt` }]
          },
          movie_data: { stream_id: m.stream_id, name: m.name, added: m.added, category_id: m.category_id, container_extension: m.container_extension, custom_sid: '', direct_source: '' }
        });
      }
      case 'get_short_epg': {
        const id = q.get('stream_id');
        const ch = LIVE.find(c => String(c.stream_id) === String(id));
        const t = now();
        return json(res, { epg_listings: [{ id: '1', epg_id: ch ? ch.epg_channel_id : 'ch1', title: Buffer.from(XMLTV_TITLES[0]).toString('base64'), start: new Date((t - 600) * 1000).toISOString(), end: new Date((t + 1200) * 1000).toISOString(), description: Buffer.from('Mock programme').toString('base64') }] });
      }
      default: return json(res, []);
    }
  }

  if (p === '/xmltv.php') {
    if (q.get('username') !== USER || q.get('password') !== PASS) { res.writeHead(401); return res.end(); }
    const body = xmltv();
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
    return res.end(body);
  }

  // HLS tree for live and movie (master + segments), all under the provider's usual paths
  if (p.startsWith('/live/' + USER + '/' + PASS + '/') || p.startsWith('/movie/' + USER + '/' + PASS + '/') || p.startsWith('/series/' + USER + '/' + PASS + '/')) {
    const name = p.split('/').pop();
    /* One id the panel does not serve, so the "no longer available" sentence
       has something to be measured against. */
    if (/^999/.test(name)) { res.writeHead(404); return res.end(); }
    if (name.endsWith('.ts') && p.startsWith('/live/') && /^\d+\.ts$/.test(name)) {
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' });
      const ff = spawn('ffmpeg', ['-v', 'error', '-re', '-stream_loop', '-1', '-i', path.join(MEDIA, 'movie.mp4'), '-c', 'copy', '-f', 'mpegts', 'pipe:1']);
      ff.stdout.pipe(res);
      req.on('close', () => ff.kill('SIGKILL'));
      return;
    }
    if (/\.m3u8$/.test(name)) {
      /* A named playlist wins so a test can ask for a specific one; anything
         else - an episode's own .m3u8 name, say - is the mock's one master. */
      const named = path.join(HLS, name);
      return serveFile(req, res, fs.existsSync(named) ? named : path.join(HLS, 'master.m3u8'));
    }
    if (name.endsWith('.ts')) return serveFile(req, res, path.join(HLS, name), 'video/mp2t');
    if (name.endsWith('.mp4') || name.endsWith('.mkv')) {
      /* a named file wins, so a test can ask for a specific shape (4:3, or a
         stream with non-square pixels) instead of the one default clip */
      const named = path.join(MEDIA, path.basename(name));
      if (fs.existsSync(named)) return serveFile(req, res, named, 'video/mp4');
      return serveFile(req, res, path.join(MEDIA, 'movie.mp4'), 'video/mp4');
    }
    if (name.endsWith('.srt')) return serveFile(req, res, path.join(MEDIA, 'en.srt'), 'text/plain; charset=utf-8');
    res.writeHead(404); return res.end();
  }

  if (p.startsWith('/art/')) return serveFile(req, res, path.join(MEDIA, 'art', path.basename(p)), 'image/png');
  if (p === '/subs/en.srt') return serveFile(req, res, path.join(MEDIA, 'en.srt'), 'text/plain; charset=utf-8');
  res.writeHead(404); res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => console.log('mock xtream on ' + PORT));
