'use strict';
/* The last resort for a container this player cannot open.

   A panel can serve one show as mkv while the films beside it are mp4, and no
   address fixes that: Chromium will not demux Matroska, so the address was
   never the whole problem. The app therefore carries its own ffmpeg and, only
   after everything else has failed, remuxes that one stream through it into a
   fragmented mp4 served from the loopback server the app already runs. The
   renderer stays same-origin, and the engine it already has plays the result.

   The order is deliberate and it is the whole point of this file:
     1. -c copy first. An H.264/AAC mkv becomes fragmented mp4 with every byte
        kept and almost no CPU: no quality loss, no transcode, no wait.
     2. Only the audio is transcoded, to AAC, when the track is one Chromium
        cannot decode (AC3, E-AC3, DTS, TrueHD and friends). The video is still
        copied, so the picture is untouched.
     3. The video is transcoded only when its codec is one Chromium cannot
        decode at all, and only if this build actually carries an encoder for
        it. The bundled build is LGPL and has no libx264, so on the shipped
        binary that case ends in a plain sentence naming the codec rather than
        a guess. Saying "your provider sends MPEG-4 Part 2 video, which this
        player cannot decode" is an answer; another generic failure is not.

   Nothing here runs for mp4, m3u8 or ts. Those play directly and never touch
   ffmpeg.

   The binary is resolved by an explicit path inside the app and nowhere else.
   A build that lost it must say so, not quietly borrow whatever ffmpeg the
   machine happens to have on PATH: a Windows CI runner has one, and a build
   that "works" there because of it ships an app with no fallback in it. */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

/* Codecs a Chromium can decode inside mp4. Video it cannot demux at all is a
   different question from a container it cannot open, and both are named. */
const VIDEO_OK = ['h264', 'avc1', 'vp8', 'vp9', 'av1', 'av01'];
const AUDIO_OK = ['aac', 'mp3', 'opus', 'vorbis', 'flac'];
/* Tracks worth re-encoding to AAC. Anything else unknown is treated the same
   way: re-encode rather than gamble on a codec the engine has never heard of. */
const AUDIO_REENCODE = ['ac3', 'eac3', 'dts', 'truehd', 'mlp', 'wmav1', 'wmav2', 'wmapro', 'mp2', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'nellymoser', 'speex', 'cook'];

function norm(codec) { return String(codec || '').trim().toLowerCase(); }

/* Where the app's own ffmpeg lives, and nowhere else.
   Packaged: resources/ffmpeg/ffmpeg.exe, next to tmdb-key.txt.
   Development: build/ffmpeg/ffmpeg.exe inside the checkout.
   Returns '' when it is not there, and the caller must say so plainly. */
function binPath(opts) {
  const o = opts || {};
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [];
  if (o.packaged && o.resourcesPath) candidates.push(path.join(o.resourcesPath, 'ffmpeg', exe));
  if (o.dir) candidates.push(path.join(o.dir, 'build', 'ffmpeg', exe));
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c; } catch (e) {}
  }
  return '';
}

/* What the panel is actually sending. ffmpeg reads the header and then refuses
   to write anything without an output, which is the error this expects. */
function probe(bin, input, timeoutMs) {
  return new Promise((resolve) => {
    const out = { video: [], audio: [], duration: 0, error: '' };
    if (!bin) { out.error = 'no converter'; return resolve(out); }
    let text = '';
    let done = false;
    let child;
    const finish = () => {
      if (done) return;
      done = true;
      try { if (child) child.kill(); } catch (e) {}
      const v = text.match(/Stream #\d+:\d+[^:]*: Video: ([a-z0-9_]+)/i);
      const a = text.match(/Stream #\d+:\d+[^:]*: Audio: ([a-z0-9_]+)/i);
      if (v) out.video.push(norm(v[1]));
      if (a) out.audio.push(norm(a[1]));
      const d = text.match(/Duration: (\d+):(\d+):(\d+\.\d+)/);
      if (d) out.duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
      if (!v && !a && !out.error) out.error = 'no streams could be read';
      resolve(out);
    };
    try {
      child = spawn(bin, ['-hide_banner', '-nostdin', '-i', String(input)], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) { out.error = e.message; return resolve(out); }
    child.stderr.on('data', (b) => { text += b.toString(); if (text.length > 65536) text = text.slice(-65536); });
    child.on('error', (e) => { out.error = e.message; finish(); });
    child.on('close', finish);
    setTimeout(finish, timeoutMs || 15000);
  });
}

/* The decision, kept pure so it can be tested without a process. */
function plan(info, encoders) {
  const i = info || {};
  const enc = encoders || [];
  const video = norm((i.video || [])[0]);
  const audio = norm((i.audio || [])[0]);
  if (!video && !audio) return { mode: 'none', reason: 'nothing could be read from this stream' };
  if (video && VIDEO_OK.indexOf(video) < 0) {
    const has = enc.indexOf('libx264') >= 0 || enc.indexOf('libopenh264') >= 0;
    if (!has) return { mode: 'none', reason: 'the video is ' + video + ', which this player cannot decode and this build cannot convert' };
    return { mode: 'video', video: 'libx264', audio: audioNeedsAac(audio) ? 'aac' : 'copy', reason: 'the video is ' + video + ', so it is converted to h264' };
  }
  if (audio && audioNeedsAac(audio)) {
    return { mode: 'audio', video: 'copy', audio: 'aac', reason: 'the audio is ' + audio + ', so it is converted to aac and the picture is copied' };
  }
  return { mode: 'copy', video: 'copy', audio: audio ? 'copy' : 'none', reason: 'the picture and the sound are both kept as they are' };
}

function audioNeedsAac(codec) {
  const a = norm(codec);
  if (!a) return false;
  if (AUDIO_OK.indexOf(a) >= 0) return false;
  if (AUDIO_REENCODE.indexOf(a) >= 0) return true;
  return true;
}

/* The argument list, in one place, so a test can read it without spawning. */
function ffmpegArgs(opts) {
  const o = opts || {};
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error'];
  args.push('-i', String(o.input));
  /* Seeking is an output option here on purpose: with -c copy it still skips
     without decoding, and the cut lands on a keyframe instead of at a
     timestamp the container never had. */
  if (o.at > 0) args.push('-ss', String(o.at));
  args.push('-map', '0:v:0?', '-map', '0:a:0?');
  args.push('-c:v', o.video === 'libx264' ? 'libx264' : 'copy');
  if (o.video === 'libx264') args.push('-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
  if (o.audio === 'aac') args.push('-c:a', 'aac', '-b:a', '160k');
  else if (o.audio === 'none') args.push('-an');
  else args.push('-c:a', 'copy');
  /* Fragmented so the bytes are playable as they arrive, which is the only
     way a pipe can work: the index cannot be written first. */
  args.push('-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  return args;
}

/* One process per attempt, keyed by what is being played. A second attempt at
   the same key replaces the first, so a seek cannot leave two encoders running
   for the same title. */
class Remuxer {
  constructor(opts) {
    const o = opts || {};
    this.bin = o.bin || '';
    this.procs = new Map();
    this.encoders = null;
  }

  available() { return !!this.bin; }

  /* Read once: which encoders this build actually carries. The bundled LGPL
     build has no libx264, and that changes the answer for a video codec the
     engine cannot decode. */
  listEncoders(timeoutMs) {
    if (this.encoders) return Promise.resolve(this.encoders);
    return new Promise((resolve) => {
      const list = [];
      if (!this.bin) { this.encoders = list; return resolve(list); }
      let text = '';
      let done = false;
      let child;
      const finish = () => {
        if (done) return;
        done = true;
        try { if (child) child.kill(); } catch (e) {}
        this.encoders = list;
        resolve(list);
      };
      try {
        child = spawn(this.bin, ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'ignore'] });
      } catch (e) { this.encoders = list; return resolve(list); }
      child.stdout.on('data', (b) => { text += b.toString(); });
      child.on('error', finish);
      child.on('close', () => {
        for (const name of ['libx264', 'libopenh264', 'aac', 'mpeg4']) {
          if (new RegExp('\\s' + name + '\\s').test(text)) list.push(name);
        }
        finish();
      });
      setTimeout(finish, timeoutMs || 8000);
    });
  }

  /* Start one. Resolves with what it decided, and the stream the loopback
     server will pipe to the player. Nothing here waits for the first frame:
     ffmpeg buffers into the pipe and the player starts as soon as bytes move. */
  start(key, opts) {
    const o = opts || {};
    if (!this.bin) return Promise.resolve({ ok: false, reason: 'the converter is not present in this build', bin: '' });
    this.stop(key);
    return probe(this.bin, o.input).then((info) => this.listEncoders().then((enc) => {
      const p = o.plan || plan(info, enc);
      if (p.mode === 'none') return { ok: false, reason: p.reason, info: info, bin: this.bin };
      let child;
      try {
        child = spawn(this.bin, ffmpegArgs({ input: o.input, at: o.at || 0, video: p.video, audio: p.audio }), { stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) {
        return { ok: false, reason: 'the converter could not start: ' + e.message, bin: this.bin };
      }
      const entry = { child: child, key: key, started: Date.now(), mode: p.mode, reason: p.reason, info: info, stderr: '', exited: false };
      child.stderr.on('data', (b) => { entry.stderr = (entry.stderr + b.toString()).slice(-2000); });
      child.on('error', (e) => { entry.stderr = (entry.stderr + ' ' + e.message).slice(-2000); entry.exited = true; });
      child.on('close', (code) => { entry.exited = true; entry.code = code; if (this.procs.get(key) === entry) this.procs.delete(key); });
      this.procs.set(key, entry);
      return { ok: true, mode: p.mode, reason: p.reason, bin: this.bin, info: info, stream: child.stdout, entry: entry };
    }));
  }

  get(key) { return this.procs.get(key) || null; }

  /* Kill one, and make sure the process is gone rather than politely asked. */
  stop(key) {
    const e = this.procs.get(key);
    if (!e) return false;
    this.procs.delete(key);
    try { e.child.kill(); } catch (err) {}
    /* ffmpeg closes on SIGTERM. If it is wedged mid-write the pipe is what
       holds it, so the stream is destroyed as well. */
    try { if (e.child.stdout) e.child.stdout.destroy(); } catch (err) {}
    return true;
  }

  stopAll() {
    const keys = [...this.procs.keys()];
    for (const k of keys) this.stop(k);
    return keys.length;
  }

  active() { return [...this.procs.keys()]; }

  /* Diagnostics: what the app used, so a failure report can say it. */
  info() {
    return { bin: this.bin, present: !!this.bin, encoders: this.encoders || [], active: this.active() };
  }
}

module.exports = { Remuxer, binPath, probe, plan, ffmpegArgs, audioNeedsAac, VIDEO_OK, AUDIO_OK };
