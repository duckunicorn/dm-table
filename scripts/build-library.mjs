// Scans sounds/ and writes sounds/library.json, which the DM screen reads.
// Runs automatically on GitHub when you push. Run it yourself with: node scripts/build-library.mjs
import { readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, basename, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'sounds');
const AUDIO = /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i;
const walk = (dir, rel = '') => {
  let out = [];
  let entries = [];
  try { entries = readdirSync(join(dir, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out = out.concat(walk(dir, r));
    else if (AUDIO.test(e.name)) out.push(r);
  }
  return out;
};
const lib = {};
for (const cat of ['music', 'ambience', 'sfx']) {
  mkdirSync(join(root, cat), { recursive: true });
  lib[cat] = walk(join(root, cat))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map(rel => {
      const id = `sounds/${cat}/${rel}`;
      const dir = posix.dirname(rel);
      return {
        id,
        url: id.split('/').map(encodeURIComponent).join('/'),
        name: basename(rel).replace(AUDIO, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim(),
        group: dir === '.' ? '' : dir,
      };
    });
}
writeFileSync(join(root, 'library.json'), JSON.stringify(lib, null, 1));
console.log(`library.json: ${lib.music.length} music, ${lib.ambience.length} ambience, ${lib.sfx.length} sfx`);
