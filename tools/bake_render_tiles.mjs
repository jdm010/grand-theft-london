// Bake every render-tile district and update westminster/render-tiles/manifest.json.
// Usage: node tools/bake_render_tiles.mjs [--only whitehall,soho,city]
// Each district runs tools/bake_facade_tiles.mjs in headless Chrome over the normal runtime fullFacades generator.
import { execFileSync } from 'child_process';
import { readFile, writeFile } from 'fs/promises';
import { gunzipSync } from 'zlib';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'westminster/render-tiles');
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
// Boxes are [xmin, zmin, xmax, zmax] of 120 m cell centres. Whitehall, Soho and the City cover the densest
// facade districts in the playable square; each cell is self-contained in the manifest.
const DISTRICT = [
  { name: 'whitehall', box: '60,-600,540,-60' },
  { name: 'soho', box: '-500,-1520,-60,-1080' },
  { name: 'city', box: '1780,-1640,2260,-1200' },
];

const manifestPath = path.join(outDir, 'manifest.json');
let manifest = { format: 'gtl-render/manifest/1', version: 1, districts: [], files: [] };
try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); } catch (e) {}
const byName = new Map((manifest.districts || []).map(d => [d.name, d]));

for (const d of DISTRICT) {
  if (only && !only.includes(d.name)) continue;
  const file = `${d.name}-facades.json.gz`;
  const t0 = Date.now();
  const log = execFileSync(process.execPath, [path.join(root, 'tools/bake_facade_tiles.mjs'), '--box', d.box, '--out', path.join(outDir, file)], { cwd: root, encoding: 'utf8' });
  const gz = await readFile(path.join(outDir, file));
  const payload = JSON.parse(gunzipSync(gz));
  byName.set(d.name, { name: d.name, file, box: payload.box, cells: payload.cellCount, items: payload.itemCount, instances: payload.instanceCount, meshes: payload.meshCount || 0, vertices: payload.vertexCount || 0, bytes: gz.length, gzipBytes: gz.length, rawBytes: Buffer.byteLength(JSON.stringify(payload)) });
  console.log(`${d.name}: ${log.trim().split('\n')[0]} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}
manifest.districts = DISTRICT.map(d => byName.get(d.name)).filter(Boolean);
manifest.files = manifest.districts.map(d => d.file);
manifest.totalGzipBytes = manifest.districts.reduce((a, d) => a + d.gzipBytes, 0);
manifest.totalCells = manifest.districts.reduce((a, d) => a + d.cells, 0);
await writeFile(manifestPath, JSON.stringify(manifest, null, 1) + '\n');
console.log(`wrote ${path.relative(root, manifestPath)}: ${manifest.districts.length} districts, ${manifest.totalCells} cells, ${(manifest.totalGzipBytes / 1e6).toFixed(2)} MB gzip`);
