'use strict';
const { app, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

const EMPTY = () => ({
  creds: null,
  library: { favorites: [], recent: [], progress: {} },
  settings: { streamFormat: 'm3u8', buffer: 30, subtitleSize: 100, autoPlayNext: true, preview: true, trailerAudio: 'off', autoRefresh: '1d' }
});

class Store {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'nova-state.json');
    this.data = EMPTY();
    /* Credentials are only written to disk when the platform can encrypt them.
       Where it cannot, they live in memory for the session and the app says so
       in Settings rather than writing a password to a file in the clear. The
       unencrypted path exists for non-Windows probes, gated on the platform, so
       a build cannot ship with it switched on by a flag. */
    this.memoryCreds = null;
    this.memorySecrets = {};
    this.load();
  }

  canPersist() {
    if (process.platform !== 'win32') return true;   /* probes and CI only */
    try { return safeStorage.isEncryptionAvailable(); } catch (e) { return false; }
  }

  /* What Settings shows: whether a provider login survives a restart, and why
     not when it does not. */
  persistence() {
    const persisted = this.canPersist();
    return {
      persisted: persisted,
      reason: persisted ? null : 'no-encryption',
      detail: persisted ? null : 'This machine cannot encrypt saved data, so your provider login is kept only while the app is open.'
    };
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
    if (!this.canPersist()) {
      this.memoryCreds = creds ? Object.assign({}, creds) : null;
      this.data.creds = null;          /* nothing in the clear on disk */
      this.save();
      return;
    }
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
    if (this.memoryCreds) return this.memoryCreds;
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
  clearCreds() { this.memoryCreds = null; this.data.creds = null; this.save(); }
  getLibrary() { return this.data.library; }
  setLibrary(lib) { this.data.library = lib; this.save(); }
  getSettings() { return this.data.settings; }
  setSettings(s) { this.data.settings = Object.assign(this.data.settings, s); this.save(); }

  /* API keys live in the same encrypted blob as the provider credentials and
     are never handed back to the renderer: settings only report whether one is
     set. */
  _encrypt(obj) {
    try {
      if (safeStorage.isEncryptionAvailable()) return { enc: true, v: safeStorage.encryptString(JSON.stringify(obj)).toString('base64') };
    } catch (e) {}
    return { enc: false, v: Buffer.from(JSON.stringify(obj)).toString('base64') };
  }
  _decrypt(payload) {
    if (!payload || !payload.v) return null;
    try {
      const buf = Buffer.from(payload.v, 'base64');
      const json = payload.enc && safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
      return JSON.parse(json);
    } catch (e) { return null; }
  }
  setSecret(name, value) {
    if (!this.canPersist()) {
      if (!value) delete this.memorySecrets[name];
      else this.memorySecrets[name] = String(value);
      if (this.data.secrets) delete this.data.secrets[name];
      this.save();
      return;
    }
    if (!this.data.secrets) this.data.secrets = {};
    if (!value) delete this.data.secrets[name];
    else this.data.secrets[name] = this._encrypt({ v: String(value) });
    this.save();
  }
  getSecret(name) {
    if (Object.prototype.hasOwnProperty.call(this.memorySecrets, name)) return this.memorySecrets[name];
    const p = this.data.secrets && this.data.secrets[name];
    const o = this._decrypt(p);
    return (o && o.v) || '';
  }
  hasSecret(name) { return !!this.getSecret(name); }
}

module.exports = { Store };
