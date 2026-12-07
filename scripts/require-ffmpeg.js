'use strict';
/* A build without the converter must fail here, not ship.

   The app carries its own ffmpeg for the one case no address can fix: a panel
   that serves a show as mkv. If that binary is missing when electron-builder
   packs, the installer still builds, barely grows, and looks fine in every log
   - and then the one thing it was added for is not in it. This runs before
   packing and refuses, with the reason, so that build never reaches a release.

   It also refuses a binary that is implausibly small, because a truncated
   download unpacks to a file with the right name and no chance of working. */

const fs = require('fs');
const path = require('path');

const MIN_BYTES = 50 * 1024 * 1024;

exports.default = async function requireFfmpeg() {
  const exe = path.join(__dirname, '..', 'build', 'ffmpeg', 'ffmpeg.exe');
  let st = null;
  try { st = fs.statSync(exe); } catch (e) {
    throw new Error('the converter is missing: ' + exe + ' is not in the checkout, so this build would ship without mkv support. The build workflow fetches it before packing; run that step, or copy a win64 ffmpeg.exe to build/ffmpeg/ffmpeg.exe.');
  }
  if (!st.isFile() || st.size < MIN_BYTES) {
    throw new Error('the converter at ' + exe + ' is ' + st.size + ' bytes, which is too small to be a real ffmpeg: this build would ship a broken fallback.');
  }
  const licence = path.join(__dirname, '..', 'build', 'ffmpeg', 'LICENSE.txt');
  if (!fs.existsSync(licence)) {
    throw new Error('the converter\'s licence is missing: ' + licence + ' must ship beside the binary, because the LGPL requires it.');
  }
  return true;
};
