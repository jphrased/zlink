#!/usr/bin/env node
/**
 * Writes the release manifest the in-app updaters read (zlink-version.json on "latest",
 * studio-version.json on "studio-latest").
 *
 *   node scripts/release-manifest.mjs --out zlink-version.json --channel latest --build 57 \
 *     --commit <sha> --message "<commit subject>" phone=ZLink.apk@0.10.0 wear=ZLink-Wear.apk@0.8.0
 *
 * Every file gets build = --build (CI stamps the same number into versionCode / the Studio binary),
 * plus its SHA-256 and size so the apps can verify the download before installing.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const out = opt('out'), build = Number(opt('build'));
if (!out || !Number.isInteger(build) || build < 1) { console.error('need --out and a positive --build'); process.exit(1); }
const flagVals = new Set(['out', 'channel', 'build', 'commit', 'message'].map(opt));
const files = {};
for (const a of args) {
  const m = /^([a-z]+)=([^@]+)@(.*)$/.exec(a);
  if (!m || flagVals.has(a)) continue;
  const [, key, path, version] = m;
  const buf = readFileSync(path);
  files[key] = { asset: basename(path), build, version, sha256: createHash('sha256').update(buf).digest('hex'), size: statSync(path).size };
}
if (!Object.keys(files).length) { console.error('no files given'); process.exit(1); }
const manifest = {
  schema: 1,
  channel: opt('channel') ?? 'latest',
  build,
  commit: opt('commit') ?? '',
  message: (opt('message') ?? '').split('\n')[0].slice(0, 200),
  builtAt: new Date().toISOString(),
  files,
};
writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
