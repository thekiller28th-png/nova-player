'use strict';
/* Plain node check of the store's persistence rules, with electron stubbed:
   on win32 without encryption nothing may be written to disk. */
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-store-'));
let encAvailable = false;
const fakeElectron = {
  app: { getPath: () => dir },
  safeStorage: {
    isEncryptionAvailable: () => encAvailable,
    encryptString: (s) => Buffer.from('ENC:' + s),
    decryptString: (b) => b.toString().replace(/^ENC:/, '')
  }
};
const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return fakeElectron;
  return origLoad.apply(this, arguments);
};
Object.defineProperty(process, 'platform', { value: 'win32' });

const { Store } = require(path.join(__dirname, '..', 'lib', 'store.js'));
let fails = 0;
const ok = (cond, label) => { if (!cond) { fails++; console.log('FAIL', label); } else console.log('ok  ', label); };

encAvailable = false;
let s = new Store();
s.setCreds({ server: 'http://x', username: 'u', password: 'p' });
const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'nova-state.json'), 'utf8'));
ok(onDisk.creds === null, 'no creds written to disk without encryption');
ok(s.getCreds() && s.getCreds().username === 'u', 'creds still available in memory');
ok(s.persistence().persisted === false && s.persistence().reason === 'no-encryption', 'persistence says why');
s.setSecret('tmdbKey', 'secret123');
const disk2 = JSON.parse(fs.readFileSync(path.join(dir, 'nova-state.json'), 'utf8'));
ok(!disk2.secrets || !disk2.secrets.tmdbKey, 'no secret written to disk without encryption');
ok(s.getSecret('tmdbKey') === 'secret123', 'secret still readable in memory');

encAvailable = true;
const s2 = new Store();
s2.setCreds({ server: 'http://x', username: 'u', password: 'p' });
const disk3 = JSON.parse(fs.readFileSync(path.join(dir, 'nova-state.json'), 'utf8'));
ok(disk3.creds && disk3.creds.enc === true, 'with encryption the creds are written encrypted');
ok(s2.persistence().persisted === true, 'persistence true when encryption exists');
ok(s2.getCreds().password === 'p', 'encrypted creds read back');
Module._load = origLoad;
console.log('Store persistence');
console.log(fails === 0 ? 'all ' + 8 + ' passed' : fails + ' failed');
process.exit(fails ? 1 : 0);
