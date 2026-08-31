import { build } from 'esbuild';
import { writeFileSync } from 'fs';
import { join } from 'path';

const src = new URL('../src/services/datasets.ts', import.meta.url).pathname;
const out = await build({
  entryPoints: [src], bundle: true, write: false, format: 'esm',
  platform: 'browser', logLevel: 'silent',
});
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const staticIds = ['indonesia-regions','world-megacities','renewable-energy','protected-reserves','maritime-routes'];
const outDir = join(process.cwd(), 'dataset');
for (const entry of mod.DATASET_CATALOG) {
  if (!staticIds.includes(entry.id)) continue;
  const geojson = entry.fetchData();
  const file = join(outDir, entry.id + '.geojson');
  writeFileSync(file, JSON.stringify(geojson, null, 2));
  console.log('wrote', file, geojson.features.length, 'features');
}
