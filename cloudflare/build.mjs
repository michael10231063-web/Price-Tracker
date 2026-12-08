import { execFileSync } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from '../sites/pricewise-tracker/node_modules/esbuild/lib/main.js';

const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const pages = path('./dist/pages');
const device = path('../sites/pricewise-device/');

execFileSync(process.execPath, [
  'node_modules/vite/bin/vite.js', 'build', '--outDir', pages, '--emptyOutDir', '--base', '/',
], {
  cwd: device,
  stdio: 'inherit',
  env: { ...process.env, VITE_PRICEWISE_SAME_ORIGIN: '1', VITE_PRICEWISE_GOOGLE_SIGN_IN: '1' },
});

await Promise.all([
  rm(path('./dist/pages/browser-connection.html')),
  rm(path('./dist/pages/browser-connection.js')),
  writeFile(path('./dist/pages/_routes.json'), JSON.stringify({ version: 1, include: ['/api/*'], exclude: [] }) + '\n'),
  build({ entryPoints: [path('./pages.js')], outfile: path('./dist/pages/_worker.js'), format: 'esm', bundle: true, platform: 'browser', conditions: ['browser', 'worker'] }),
  build({ entryPoints: [path('./check-prices.js')], outfile: path('./dist/check-prices.js'), format: 'esm', bundle: true, platform: 'browser', conditions: ['browser', 'worker'] }),
]);
