'use strict';
/* Search client. The index and the matching live in search-worker.js so that
   a keystroke never blocks the frame; this side owns the catalogue version,
   the disk cache and the request sequencing.

   Cold launch builds the index once in the worker and writes it to disk keyed
   by the catalogue version. Every launch after that loads the cache and is
   ready before the first keystroke. */
(function () {
  const Search = {
    worker: null,
    ready: false,
    version: '',
    seq: 0,
    waiting: new Map(),
    lastBuildMs: 0,
    lastLoadMs: 0,
    lastQueryMs: 0,
    builtFrom: '',

    _ensureWorker() {
      if (this.worker) return this.worker;
      const w = new Worker('js/search-worker.js');
      w.onmessage = (ev) => {
        const m = ev.data || {};
        if (m.type === 'built') {
          this.ready = true;
          this.lastBuildMs = m.ms;
          this.version = m.version;
          this.builtFrom = m.version;
          /* Write the cache after the first keystroke has been served: sending
             58,000 entries over IPC is not something to do inside a keystroke. */
          const cache = () => API.indexPut({ version: m.version, at: Date.now(), entries: m.entries }).catch(() => {});
          if (window.requestIdleCallback) requestIdleCallback(cache, { timeout: 4000 }); else setTimeout(cache, 3000);
          this._drain();
        } else if (m.type === 'loaded') {
          this.ready = true;
          this.version = m.version;
          this.builtFrom = m.version;
          this._drain();
        } else if (m.type === 'results') {
          const cb = this.waiting.get(m.seq);
          if (cb) { this.waiting.delete(m.seq); this.lastQueryMs = m.ms; cb(m); }
        }
      };
      this.worker = w;
      return w;
    },

    _drain() {
      for (const [seq, cb] of Array.from(this.waiting)) {
        if (seq <= this.seq) continue;
      }
    },

    versionOf(data) {
      return [data.vod.length, data.series.length, data.live.length].join(':');
    },

    /* Resolves when the index is ready to answer. */
    async ensure(data) {
      /* Never build or cache an empty index: at boot the catalogue can still be
         empty, and caching that poisons what the next launch reads. */
      if (!data || (!data.vod.length && !data.series.length && !data.live.length)) return false;
      const v = this.versionOf(data);
      if (this.ready && this.builtFrom === v) return true;
      const w = this._ensureWorker();
      if (this.pending === v) return this.pendingP;
      this.pending = v;
      this.pendingP = (async () => {
        try {
          const cached = await API.indexGet().catch(() => null);
          if (cached && cached.version === v && Array.isArray(cached.entries) && cached.entries.length) {
            const t0 = performance.now();
            w.postMessage({ type: 'load', version: v, entries: cached.entries });
            this.lastLoadMs = +(performance.now() - t0).toFixed(1);
            this.builtFrom = v;
            this.ready = true;
            this.pending = '';
            return true;
          }
        } catch (e) {}
        w.postMessage({ type: 'build', version: v, data: { vod: data.vod, series: data.series, live: data.live } });
        this.pending = '';
        return true;
      })();
      return this.pendingP;
    },

    /* Resolves with { results:[{k,i,why,score}], total, ms }. */
    runAsync(query, opts) {
      const w = this._ensureWorker();
      const seq = ++this.seq;
      const limit = (opts && opts.limit) || 60;
      return new Promise((resolve) => {
        this.waiting.set(seq, (m) => {
          /* a newer keystroke already answered: this one is stale */
          if (seq < this.lastAnswered) return resolve({ results: [], total: 0, ms: 0, stale: true });
          this.lastAnswered = seq;
          resolve(m);
        });
        w.postMessage({ type: 'query', q: query, limit: limit, seq: seq });
      });
    }
  };
  window.Search = Search;
})();
