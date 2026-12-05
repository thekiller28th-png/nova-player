/* Stamp Nova.exe with our icon and version metadata (pure JS, no wine). */
const fs = require('fs');
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');

const exePath = process.argv[2];
const icoPath = process.argv[3];
const V = [1, 0, 0, 0];

const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = NtExecutableResource.from(exe);

const strings = {
  FileDescription: 'Nova',
  ProductName: 'Nova',
  CompanyName: 'Nova',
  LegalCopyright: 'Copyright 2026 Nova',
  OriginalFilename: 'Nova.exe',
  InternalName: 'Nova'
};

const vinfos = Resource.VersionInfo.fromEntries(res.entries);
if (vinfos.length) {
  const vi = vinfos[0];
  vi.setFileVersion(V[0], V[1], V[2], V[3]);
  vi.setProductVersion(V[0], V[1], V[2], V[3]);
  const langs = vi.getAllLanguagesForStringValues();
  const lang = langs.length ? langs[0] : { lang: 1033, codepage: 1200 };
  vi.setStringValues(lang, strings);
  vi.outputToResourceEntries(res.entries);
  console.log('version info updated for', langs.length, 'languages');
} else {
  console.log('WARN: no version info resource');
}

const iconFile = Data.IconFile.from(fs.readFileSync(icoPath));
const iconDatas = iconFile.icons.map((i) => i.data);
const groups = Resource.IconGroupEntry.fromEntries(res.entries);
console.log('icon groups found:', groups.map((g) => `${g.id}/${g.lang}`).join(',') || 'none');
if (groups.length) {
  for (const g of groups) Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, iconDatas);
} else {
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, iconDatas);
}

res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));
console.log('stamped', exePath);
