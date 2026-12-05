'use strict';
const { app, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

const EMPTY = () => ({
  creds: null,
  library: { favorites: [], recent: [], progress: {} },
  settings: { streamFormat: 'm3u8', buffer: 30, subtitleSize: 100, autoPlayNext: true }
});

class Store {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'nova-state.json');
    this.data = EMPTY();
    this.load();
  }
  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = Object.assign(EMPTY(), parsed);
      this.data.library = Object.assign(EMPTY().library, parsed.library || {});
      this.data.settings = Object.assign(EMPTY().settings, parsed.settings || {});
    } catch (e) { /* first run */ }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('save failed', e.message); }
  }
  setCreds(creds) {
    let payload;
    try {
      if (safeStorage.isEncryptionAvailable()) {
        payload = { enc: true, v: safeStorage.encryptString(JSON.stringify(creds)).toString('base64') };
      } else payload = { enc: false, v: Buffer.from(JSON.stringify(creds)).toString('base64') };
    } catch (e) {
      payload = { enc: false, v: Buffer.from(JSON.stringify(creds)).toString('base64') };
    }
    this.data.creds = payload;
    this.save();
  }
  getCreds() {
    const c = this.data.creds;
    if (!c || !c.v) return null;
    try {
      const buf = Buffer.from(c.v, 'base64');
      const json = c.enc && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
      const o = JSON.parse(json);
      if (!o.server || !o.username) return null;
      return o;
    } catch (e) { return null; }
  }
  clearCreds() { this.data.creds = null; this.save(); }
  getLibrary() { return this.data.library; }
  setLibrary(lib) { this.data.library = lib; this.save(); }
  getSettings() { return this.data.settings; }
  setSettings(s) { this.data.settings = Object.assign(this.data.settings, s); this.save(); }
}

module.exports = { Store };
