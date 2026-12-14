// node build.mjs <outfile> — rebuilds the vendored editor bundle from the exact versions in package-lock.json (run `npm ci --ignore-scripts` here first).
import { build } from 'esbuild';
const out = process.argv[2];
if (!out) { console.error('usage: node build.mjs <outfile>'); process.exit(2); }
await build({ entryPoints: ['entry.js'], bundle: true, format: 'esm', target: 'es2022', platform: 'browser', outfile: out, minify: false, legalComments: 'none', charset: 'ascii', logLevel: 'info' });
