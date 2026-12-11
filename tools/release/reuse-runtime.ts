// Offline build of pinned Windows readers from a previously verified POMS release.
import fs from 'node:fs';
import path from 'node:path';
import { verifyPackage, loadTrustedKeys } from '../../server/system/package.ts';

const [source, destination] = process.argv.slice(2);
const result = await verifyPackage(fs.readFileSync(source), {
  currentVersion: '4.0.0',
  trusted: loadTrustedKeys('server/system/trusted-keys.json'),
  allowDowngrade: true,
});
if (!result.ok || !result.manifest || !result.zip) throw new Error('Source update is not verified');
const prefix = 'app/server/';
for (const name of ['package.json', 'package-lock.json']) {
  const entry = result.zip.file(prefix + name);
  if (!entry || !(await entry.async('nodebuffer')).equals(fs.readFileSync(path.join('windows/runtime', name)))) {
    throw new Error('Windows reader lock or package differs from the signed source');
  }
}
let count = 0;
for (const file of result.manifest.files) {
  if (!file.path.startsWith(prefix + 'node_modules/') &&
      !file.path.startsWith(prefix + 'vendor/') &&
      ![prefix + 'package.json', prefix + 'package-lock.json'].includes(file.path)) continue;
  const target = path.resolve(destination, file.path.slice(prefix.length));
  if (!target.startsWith(path.resolve(destination) + path.sep)) throw new Error('Invalid reader path');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, await result.zip.file(file.path)!.async('nodebuffer'));
  count++;
}
if (!fs.existsSync(path.join(destination, 'node_modules/@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node'))) {
  throw new Error('Windows x64 canvas binary missing');
}
console.log('Verified signed source, identical reader lock and extracted ' + count + ' files');
