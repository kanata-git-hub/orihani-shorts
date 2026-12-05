import { readFileSync } from 'node:fs';
import { readReleaseCatalog, releaseTitle } from '../src/releases/model';

const filename = process.argv[2];
if (!filename) throw new Error('Usage: node --import tsx scripts/validate-releases.ts <catalog.json>');
const catalog = readReleaseCatalog(readFileSync(filename, 'utf8'));
console.log(JSON.stringify({
  updatedAt: catalog.updatedAt,
  episodes: catalog.episodes.map(episode => ({
    title: releaseTitle(episode), status: episode.status,
    files: episode.files.length, scenes: episode.scenes.length,
  })),
}, null, 2));
