'use strict';
/* A deliberately large mock provider: several thousand titles, so the probe can
   time a launch and a grid against something closer to his real catalogue than
   the twelve-title fixture. Test data only; no real provider data. */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.MOCK_PORT || 8100);
const MEDIA = path.join(__dirname, '..', 'mock', 'media');
const HLS = path.join(MEDIA, 'hls');
const USER = 'test', PASS = 'test';
const N_VOD = Number(process.env.MOCK_TITLES || 6000);
const N_SERIES = Number(process.env.MOCK_SERIES || 400);
const N_LIVE = Number(process.env.MOCK_CHANNELS || 300);
const now = () => Math.floor(Date.now() / 1000);
const art = (i) => '/art/poster' + ((i % 14) + 1) + '.png';
const chanArt = (i) => '/art/chan' + ((i % 8) + 1) + '.png';

const VOD_CATS = Array.from({ length: 8 }, (_, i) => ({ category_id: String(20 + i), category_name: 'Category ' + (i + 1), parent_id: 0 }));
const SERIES_CATS = Array.from({ length: 4 }, (_, i) => ({ category_id: String(40 + i), category_name: 'Series ' + (i + 1), parent_id: 0 }));
const LIVE_CATS = Array.from({ length: 4 }, (_, i) => ({ category_id: String(60 + i), category_name: 'Live ' + (i + 1), parent_id: 0 }));

/* Real titles first, so the TMDB credits lookup and the actor page have
   something they can actually resolve; the rest is filler. */
const REAL = ['Inception', 'The Wolf of Wall Street', 'Shutter Island', 'The Revenant', 'Django Unchained',
  'Interstellar', 'The Prestige', 'Whiplash', 'Arrival', 'Gravity', 'The Grand Budapest Hotel', 'Mad Max: Fury Road',
  'The Godfather'];
/* Real release years, so the app's TMDB lookup can match title and year the
   way it does for a real provider. */
const REAL_YEAR = ['2010', '2013', '2010', '2015', '2012', '2014', '2006', '2014', '2016', '2013', '2014', '2015',
  '1972'];

const VOD = Array.from({ length: N_VOD }, (_, i) => ({
  num: i + 1, name: i < REAL.length ? REAL[i] : 'Title ' + String(i + 1).padStart(4, '0'), stream_type: 'movie', stream_id: 1000 + i,
  /* Real titles carry a rating that clears the billboard's bar and filler does
     not, so the hero is always a title TMDB can actually resolve. Without that
     the billboard check cannot tell "the wide frame never came" from "TMDB has
     never heard of this title". */
  stream_icon: art(i), rating: (i < REAL.length ? '8.4' : String((6 + (i % 14) / 10).toFixed(1))), rating_5based: 4,
  added: String(now() - 86400 * (i % 900)), category_id: String(20 + (i % 8)),
  container_extension: 'mp4', custom_sid: '', direct_source: ''
}));
/* A real series first, for the same reason as the real films: the trailer and
   cast lookups need a title TMDB can resolve. */
const REAL_SERIES = [{ name: 'Breaking Bad', releaseDate: '2008-01-20' }];
const SERIES = Array.from({ length: N_SERIES }, (_, i) => ({
  num: i + 1, name: i < REAL_SERIES.length ? REAL_SERIES[i].name : 'Show ' + String(i + 1).padStart(3, '0'), series_id: 5000 + i, cover: art(i + 3),
  plot: 'A mock series used to time a large catalogue.',
  cast: i < REAL_SERIES.length ? '' : 'M. Okafor, L. Brandt', director: i < REAL_SERIES.length ? '' : 'Ana Vidal',
  genre: i % 2 ? 'Drama' : 'Crime', releaseDate: i < REAL_SERIES.length ? REAL_SERIES[i].releaseDate : '2021-05-01', last_modified: String(now() - 86400),
  rating: String(7 + (i % 10) / 10), rating_5based: 4, backdrop_path: [], youtube_trailer: '',
  episode_run_time: '48', category_id: String(40 + (i % 4))
}));
const LIVE = Array.from({ length: N_LIVE }, (_, i) => ({
  num: i + 1, name: 'Channel ' + String(i + 1).padStart(3, '0'), stream_type: 'live', stream_id: 9000 + i,
  stream_icon: chanArt(i), epg_channel_id: 'ch' + ((i % 8) + 1), added: String(now() - 86400 * 30),
  category_id: String(60 + (i % 4)), custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0
}));

function json(res, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
function serveFile(req, res, file, type) {
  let stat;
  try { stat = fs.statSync(file); } catch (e) { res.__body = 'not found'; res.writeHead(404); return res.end('not found'); }
  res.__file = file;
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Number(m[2]) : stat.size - 1;
    res.writeHead(206, { 'Content-Type': type || 'application/octet-stream', 'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes ' + start + '-' + end + '/' + stat.size, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type || 'application/octet-stream', 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

let plotMode = 'default';
/* Which catalogue the provider serves. 'charts' is the case the featured-title
   gate needs: two titles that really are on the top-rated charts, with noise
   around them and nothing else that could be mistaken for a chart title.
   'noise' is the other case: nothing in the library is on the charts at all. */
let catalogueMode = 'default';
const CHART = [{ name: 'The Godfather', year: '1972' }, { name: 'The Dark Knight', year: '2008' }];
const CHART_VOD = CHART.map((c, i) => ({
  num: i + 1, name: c.name, stream_type: 'movie', stream_id: 1000 + i, stream_icon: art(i),
  rating: '9.0', rating_5based: 5, added: String(now() - 86400), category_id: '20',
  container_extension: 'mp4', custom_sid: '', direct_source: '', releasedate: c.year + '-01-01'
})).concat(Array.from({ length: 20 }, (_, i) => ({
  num: i + 3, name: 'Library Film ' + String(i + 1).padStart(3, '0'), stream_type: 'movie', stream_id: 2000 + i,
  stream_icon: art(i + 2), rating: String((6 + (i % 9) / 10).toFixed(1)), rating_5based: 3,
  added: String(now() - 86400), category_id: '20', container_extension: 'mp4', custom_sid: '', direct_source: '',
  releasedate: '2015-01-01'
})));
/* The series side of the same fixture. A show that is on the TV chart is a
   legitimate chart match, so the two chart cases have to empty the series too:
   with Breaking Bad in the library the featured-title gate could not tell "the
   app found a chart title" from "the app found the one I meant". */
const SERIES_NOISE = SERIES.map((s, i) => (i < REAL_SERIES.length
  ? Object.assign({}, s, { name: 'Show ' + String(i + 1).padStart(3, '0'), releaseDate: '2021-05-01', cast: 'M. Okafor, L. Brandt', director: 'Ana Vidal' })
  : s));
function SERIESROWS() { return catalogueMode === 'default' ? SERIES : SERIES_NOISE; }
function VODROWS() {
  if (catalogueMode === 'charts') return CHART_VOD;
  if (catalogueMode === 'noise') return CHART_VOD.slice(CHART.length);
  return VOD;
}
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
  const p = u.pathname, q = u.searchParams;
  /* Everything that is not the catalogue or the artwork is written to the log
     as it is answered: a player that reports "the source would not load" can
     then be told apart from a provider that never served it. The artwork is
     left out only because there are thousands of them and they say nothing
     about playback. */
  if (p !== '/player_api.php' && !p.startsWith('/art/')) {
    const t0 = Date.now();
    /* The headers are gone from the response object by the time 'finish' fires,
       so what was written is captured as it is written. A log line that says
       type=- on every request is a line no content type can be checked in. */
    const wh = res.writeHead.bind(res);
    res.writeHead = function (code, a, b) {
      try {
        const h = (a && typeof a === 'object') ? a : (b && typeof b === 'object' ? b : {});
        const ct = h['Content-Type'] || h['content-type'];
        const cl = h['Content-Length'] || h['content-length'];
        if (ct) res.__type = String(ct);
        if (cl) res.__len = String(cl);
      } catch (e) {}
      return wh(code, a, b);
    };
    res.on('finish', () => {
      try {
        /* What was actually sent, not only that something was: a 404 body
           served under a video content type is exactly what a player reports as
           "the source would not load", and the first bytes tell the two apart. */
        let head = '';
        try {
          if (res.__file) {
            const fd = fs.openSync(res.__file, 'r');
            const b = Buffer.alloc(16);
            fs.readSync(fd, b, 0, 16, 0);
            fs.closeSync(fd);
            head = ' first=' + b.toString('hex').replace(/(..)/g, '$1 ').trim() + ' "' + b.toString('latin1').replace(/[^\x20-\x7e]/g, '.') + '"';
          } else if (res.__body) {
            head = ' body="' + String(res.__body).slice(0, 24) + '"';
          }
        } catch (e) { head = ' first=unreadable'; }
        console.log('media ' + req.method + ' ' + p + (req.headers.range ? ' range=' + req.headers.range : ' no-range')
          + ' -> ' + res.statusCode + ' type=' + (res.__type || res.getHeader('Content-Type') || '-') + ' ' + (res.__len || res.getHeader('Content-Length') || '-') + ' bytes in ' + (Date.now() - t0) + ' ms' + head);
      } catch (e) {}
    });
  }

  /* A panel that carries no synopsis for a title is what his provider does, and
     the billboard draws differently for it. The probe sets the shape it wants
     next: absent, empty, or whitespace that looks present and is not. */
  if (p === '/__probe/catalogue') {
    const m = String(q.get('mode') || 'default');
    catalogueMode = (m === 'charts' || m === 'noise') ? m : 'default';
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    return res.end('catalogue=' + catalogueMode + ' rows=' + VODROWS().length);
  }
  if (p === '/__probe/plot') {
    const m = String(q.get('mode') || 'default');
    plotMode = (m === 'absent' || m === 'empty' || m === 'whitespace') ? m : 'default';
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    return res.end('plot=' + plotMode);
  }
  if (p === '/player_api.php') {
    if (q.get('username') !== USER || q.get('password') !== PASS) return json(res, { user_info: { auth: 0, status: 'Disabled' } });
    const action = q.get('action');
    if (!action) return json(res, {
      user_info: { username: USER, password: PASS, message: 'Welcome', auth: 1, status: 'Active', exp_date: '1893456000',
        is_trial: '0', active_cons: '1', created_at: '1700000000', max_connections: '2', allowed_output_formats: ['m3u8', 'ts'] },
      server_info: { url: '127.0.0.1', port: String(PORT), https_port: '', server_protocol: 'http', rtmp_port: '',
        timezone: 'UTC', timestamp_now: now(), time_now: new Date().toISOString().slice(0, 19) }
    });
    const cat = q.get('category_id');
    switch (action) {
      case 'get_live_categories': return json(res, LIVE_CATS);
      case 'get_live_streams': return json(res, cat ? LIVE.filter((s) => s.category_id === cat) : LIVE);
      case 'get_vod_categories': return json(res, VOD_CATS);
      case 'get_vod_streams': return json(res, cat ? VODROWS().filter((s) => s.category_id === cat) : VODROWS());
      case 'get_series_categories': return json(res, SERIES_CATS);
      case 'get_series': return json(res, cat ? SERIESROWS().filter((s) => s.category_id === cat) : SERIESROWS());
      case 'get_vod_info': {
        const m = VODROWS().find((x) => String(x.stream_id) === String(q.get('vod_id'))) || VODROWS()[0];
        const realIdx = REAL.indexOf(m.name);
        return json(res, {
          info: { movie_image: m.stream_icon, backdrop_path: [m.stream_icon],
            plot: plotMode === 'absent' ? undefined : plotMode === 'empty' ? '' : plotMode === 'whitespace' ? '   ' : (m.name + ' - a mock title in the large catalogue.'),
            /* A real film carries no provider cast, which is the case that has
               to fall through to TMDB: that is what the cast and actor checks
               are for. Filler titles keep a synthetic cast. */
            cast: realIdx >= 0 ? '' : 'M. Okafor, L. Brandt, S. Reyes',
            director: realIdx >= 0 ? '' : 'Ana Vidal', genre: 'Drama',
            releasedate: (m.releasedate || (realIdx >= 0 ? (REAL_YEAR[realIdx] + '-06-01') : '2024-05-01')),
            duration: '01:30:00', rating: m.rating,
            tmdb_id: '', subtitles: [{ language: 'English', url: '/subs/en.srt' }] },
          movie_data: { stream_id: m.stream_id, name: m.name, added: m.added, category_id: m.category_id,
            container_extension: 'mp4', custom_sid: '', direct_source: '' }
        });
      }
      case 'get_series_info': {
        const s = SERIESROWS().find((x) => String(x.series_id) === String(q.get('series_id'))) || SERIESROWS()[0];
        /* One episode of the first series is a real mkv, so the app's own
           converter has something to remux: a panel that never offers a
           container other than mp4 cannot exercise the fallback at all. */
        const episodes = { '1': [1, 2, 3].map((n) => ({ id: s.series_id + '1' + n, episode_num: n, title: 'Episode ' + n,
          container_extension: (String(s.series_id) === '5000' && n === 3) ? 'mkv' : ((String(s.series_id) === '5000' && n === 2) ? 'avi' : 'mp4'), custom_sid: '', added: String(now() - 86400), season: 1,
          info: { plot: 'Episode ' + n, duration: '00:48:00', rating: 7.5, movie_image: '' }, direct_source: '' })) };
        return json(res, { seasons: [{ season_number: 1, name: 'Season 1' }], info: s, episodes });
      }
      case 'get_short_epg': return json(res, { epg_listings: [] });
      default: return json(res, []);
    }
  }
  if (p === '/xmltv.php') {
    res.writeHead(200, { 'Content-Type': 'application/xml' });
    return res.end('<?xml version="1.0" encoding="UTF-8"?><tv></tv>');
  }
  if (p.startsWith('/art/')) return serveFile(req, res, path.join(MEDIA, 'art', path.basename(p)), 'image/png');
  if (p.endsWith('.mp4')) return serveFile(req, res, path.join(MEDIA, 'movie.mp4'), 'video/mp4');
  /* the one mkv the workflow generates, served under whatever id asks for it */
  if (p.endsWith('.mkv')) return serveFile(req, res, path.join(MEDIA, '32013.mkv'), 'video/x-matroska');
  /* A container Chromium refuses outright, for the converter's own gate: the
     bytes inside are H.264 and AAC, so -c copy is all the app's ffmpeg has to
     do, and a picture can only arrive through it. */
  if (p.endsWith('.avi')) return serveFile(req, res, path.join(MEDIA, 'converter.avi'), 'video/x-msvideo');
  if (p === '/subs/en.srt') return serveFile(req, res, path.join(MEDIA, 'en.srt'), 'text/plain');
  /* Live TV. The player asks for a playlist or for a raw transport stream, and
     until this existed every one of those addresses answered 404 "not found",
     which is why no live picture was ever measured: the app was handed an error
     page where a stream should have been. The playlist and its segments are
     generated by the workflow; a bare .ts falls back to the single file. */
  if (p.startsWith('/live/')) {
    const name = p.split('/').pop();
    if (/\.m3u8$/.test(name)) return serveFile(req, res, path.join(HLS, 'index.m3u8'), 'application/vnd.apple.mpegurl');
    if (/\.ts$/.test(name)) {
      const seg = path.join(HLS, path.basename(name));
      return serveFile(req, res, fs.existsSync(seg) ? seg : path.join(MEDIA, 'live.ts'), 'video/mp2t');
    }
  }
  res.writeHead(404); res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => console.log('big mock on ' + PORT + ': ' + N_VOD + ' films, ' + N_SERIES + ' series, ' + N_LIVE + ' channels'));
