# The converter the app carries

Cinema ships one extra binary: `ffmpeg.exe`, unpacked to `resources/ffmpeg/ffmpeg.exe`
next to `tmdb-key.txt`. It exists for exactly one job, and the app only reaches
for it after everything else has failed: a provider that serves a title in a
container Chromium will not open (mkv and its relatives). Nothing plays through
it that could play without it.

## What it is

- Upstream: FFmpeg, `n8.1.4-4-g49be4137df`, the win64 **LGPL** build.
- Source of the binary: the FFmpeg-Builds project's release
  `autobuild-2026-12-06-12-40`, asset
  `ffmpeg-n8.1.4-4-g49be4137df-win64-lgpl-8.1.zip`,
  SHA-256 `8d8012d85e54646f165500f2dd3553e916a9200fa37bdbdce6cf6f35ea1f4dc1`.
- The build workflow fetches that exact archive, verifies the hash, and copies
  `ffmpeg.exe` and its `LICENSE.txt` into `build/ffmpeg/` before packing.
  `scripts/require-ffmpeg.js` runs before packing and fails the build if either
  is missing, so an installer without the fallback in it cannot be produced.

## Why it is not in this repository

The win64 binary is 128 MB. GitHub refuses a file over 100 MB, so committing it
would fail the push. It is fetched at build time from the pinned URL above
instead. The pinned tag and hash are what make that safe: the same bytes every
run, and a moved or replaced archive fails the build rather than shipping.

## Licence

The build is **LGPL v2.1 or later**. It carries no GPL-only components: no
libx264, no libx265, no libfdk-aac. That is deliberate, and it has one
consequence the app states plainly rather than hiding: a video codec Chromium
cannot decode (MPEG-4 Part 2, MPEG-2, VC-1 and similar) cannot be converted by
this binary, because encoding H.264 would need a GPL component. In that case the
player names the codec and says it cannot be played, instead of failing
generically.

The LGPL requires the licence text and the source to be available. `LICENSE.txt`
from the same archive ships beside the binary in `resources/ffmpeg/`, and the
corresponding source is the upstream FFmpeg release named above
(https://ffmpeg.org/download.html, tag `n8.1.4`).

## What it does in the app

1. Copy first: `-c copy` into fragmented mp4. An H.264/AAC mkv keeps every byte
   and costs almost no CPU.
2. Audio only, when the track is AC3, E-AC3, DTS, TrueHD or another codec
   Chromium cannot decode: that track becomes AAC and the picture is still
   copied.
3. Video only when the build actually has an encoder for it. On the shipped
   LGPL binary that is never, which is why step 3 ends in a sentence rather
   than an attempt.
