/* What the player says when a stream will not play.

   Three engines can fail here and they all fail differently: hls.js reports a
   type, a detail and sometimes an HTTP status; mpegts reports an error type;
   a plain video element reports only a number. None of that is the viewer's
   business. They are mapped onto one short set of outcomes, and each outcome
   knows the sentence the viewer reads and whether pressing try again can
   possibly help.

   The rule the wording follows: never blame the provider for something the
   player cannot do, and never offer a retry for a failure a retry cannot fix.
   A decode failure is permanent, so it gets no try again. A connection limit
   is temporary, so it does. */
(function (root) {
  'use strict';

  const S = {
    /* The provider never answered: no route, no name, refused, or it went
       quiet. The commonest one, and the one a retry genuinely helps. */
    unreachable: {
      key: 'unreachable',
      title: 'This stream would not play',
      body: 'The provider could not be reached. Check the connection, then try again.',
      retry: true
    },
    /* It answered and said no: a live slot is taken. Worth trying again, but
       not in the same millisecond. */
    limit: {
      key: 'limit',
      title: 'This stream would not play',
      body: 'The provider is at its connection limit. Close another stream, or wait a moment.',
      retry: true
    },
    /* It answered and the title is not there any more. Nothing to retry. */
    gone: {
      key: 'gone',
      title: 'This stream would not play',
      body: 'This title is no longer available from the provider.',
      retry: false
    },
    /* The bytes arrived and the player could not use them. This is the one
       sentence that must never say the provider failed to deliver. */
    format: {
      key: 'format',
      title: 'This stream would not play',
      body: 'This file is not in a format the player can play.',
      retry: false
    },
    /* It answered with something that is neither a stream nor a plain refusal,
       or the engine did not say enough to choose. Says both possibilities,
       promises nothing, offers no retry. */
    refused: {
      key: 'refused',
      title: 'This stream would not play',
      body: 'The provider would not serve this stream. It may have been removed, or be in a format this player cannot play.',
      retry: false
    }
  };

  function get(key) { return S[key] || S.refused; }

  /* A status is the most reliable thing any engine gives us, but the provider's
     own body is what separates a full slot from a blocked account: Xtream
     servers send 401/403 for both. */
  function byStatus(code, text) {
    const n = Number(code) || 0;
    const t = String(text || '');
    if (n === 404 || n === 410) return 'gone';
    if (n === 401 || n === 403) {
      if (/blocked|expired|disabled|banned|invalid|suspend/i.test(t)) return 'refused';
      return 'limit';
    }
    return 'unreachable';
  }

  /* hls.js: data.type, data.details, data.response.code, data.response.text. */
  function fromHls(data) {
    if (!data) return 'refused';
    const type = String(data.type || '');
    const det = String(data.details || '');
    const res = data.response || null;
    const code = res && res.code ? Number(res.code) : 0;
    const text = res ? res.text : '';
    if (type === 'mediaError' || type === 'muxError') return 'format';
    if (/TimeOut|timeout/.test(det)) return 'unreachable';
    if (code) return byStatus(code, text);
    if (/Parsing/.test(det)) return 'refused';
    if (/bufferAppend|bufferStalled|bufferSeekOverHole|bufferNudge|internalException/.test(det)) return 'format';
    return 'unreachable';
  }

  /* mpegts.js: an error type, and a detail that is often an object. Only the
     type is read, because the detail stringifies to nothing useful. */
  function fromMpegts(type, detail) {
    const t = String(type || (detail && detail.type) || '');
    if (/CodecUnsupported|FormatUnsupported|MediaError|MediaMSEError/i.test(t)) return 'format';
    if (/Network/i.test(t)) return 'unreachable';
    return 'refused';
  }

  /* A video element: 1 aborted, 2 network, 3 decode, 4 source not supported.
     Four is the bucket that cannot be split without asking the server again,
     so it gets the one sentence that is true either way. */
  function fromElement(code) {
    const n = Number(code) || 0;
    if (n === 2) return 'unreachable';
    if (n === 3) return 'format';
    return 'refused';
  }

  function retryable(key) { return get(key).retry === true; }

  /* Containers a Chromium can demux. A panel happily serves a show as mkv
     while the films beside it are mp4, and a series that fails while films play
     is usually this list and nothing more. Naming the container is the whole
     value of knowing it: "not a format I can play" sent a viewer back to the
     provider for a fault the panel had already told us about. */
  const UNSUPPORTED = ['mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'divx', 'vob', 'rmvb', 'm2ts', 'mts', 'ogm', 'asf'];

  function container(ext, why) {
    const base = 'Your provider serves this one as .' + String(ext || '') + ', and this player can open .mp4, .m3u8 and .ts.';
    /* When the app cannot convert it either, it says which part is missing
       rather than repeating that the format is unsupported. */
    const tail = why ? ' ' + String(why).replace(/^./, (c) => c.toUpperCase()) + '.' : '';
    return { key: 'container', title: 'This stream would not play', body: base + tail, retry: false };
  }

  /* Only when the engine refused bytes it was given. A network failure on an
     mkv episode is still a network failure, and a 404 is still gone. */
  function containerOutcome(key, ext, status) {
    const e = String(ext || '').toLowerCase().replace(/^\.+/, '');
    if (!e || UNSUPPORTED.indexOf(e) < 0) return '';
    if (key !== 'format' && key !== 'refused') return '';
    const st = Number(status) || 0;
    if (st && st !== 200 && st !== 206) return '';
    return e;
  }

  const api = { outcomes: S, get: get, retryable: retryable, fromHls: fromHls, fromMpegts: fromMpegts, fromElement: fromElement, byStatus: byStatus, container: container, containerOutcome: containerOutcome, unsupported: UNSUPPORTED };
  root.StreamError = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
