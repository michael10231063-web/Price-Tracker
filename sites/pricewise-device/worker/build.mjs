import { readdir, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { extname, join } from 'node:path';

execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', 'dist/client', '--base', './'], { stdio: 'inherit' });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const assets = {};
async function collect(folder, prefix = '') {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    const route = prefix + '/' + entry.name;
    if (entry.isDirectory()) await collect(path, route);
    else assets[route] = { type: types[extname(entry.name)] || 'application/octet-stream', bytes: (await readFile(path)).toString('base64url') };
  }
}
await collect('dist/client');
await writeFile('worker/assets.generated.js', 'export const assets = ' + JSON.stringify(assets));
await mkdir('dist/server', { recursive: true });
try {
  await build({ entryPoints: ['worker/index.js'], outfile: 'dist/server/index.js', format: 'esm', bundle: true, minify: true, platform: 'browser', conditions: ['browser', 'worker'] });
} finally {
  await rm('worker/assets.generated.js');
}
