// Verifies a staged npm bundle. Run from the package dir (driver/).
// Usage: BUNDLE=<extracted package dir> UNBUNDLED="sharp ..." node verify-bundle.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const bundle = process.env.BUNDLE;
const unbundled = new Set((process.env.UNBUNDLED ?? '').split(/\s+/).filter(Boolean));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const own = readJson('package.json');
const staged = readJson(path.join(bundle, 'package.json'));
const modules = path.join(bundle, 'node_modules');

// runtime dependencies are bundled and present
const runtime = Object.keys(own.dependencies ?? {}).filter((n) => !unbundled.has(n));
assert.deepEqual([...staged.bundleDependencies].sort(), [...runtime].sort());
for (const name of runtime) {
  assert.ok(fs.existsSync(path.join(modules, name, 'package.json')), `Missing ${name}`);
}

// every dependency is exact-pinned
for (const field of ['dependencies', 'optionalDependencies']) {
  for (const [name, range] of Object.entries(staged[field] ?? {})) {
    assert.match(range, /^\d+\.\d+\.\d+/, `${name} is not pinned: ${range}`);
  }
}

// dev dependencies and scripts are dropped
assert.equal(staged.devDependencies, undefined);
assert.equal(staged.scripts, undefined);

// anything outside the production tree must not be embedded
const prod = new Set();
const walk = (node) => {
  for (const [name, child] of Object.entries(node.dependencies ?? {})) {
    prod.add(name);
    walk(child);
  }
};
walk(JSON.parse(execFileSync('npm', ['ls', '--omit=dev', '--omit=peer', '--all', '--json'], {maxBuffer: 1 << 28})));
for (const name of Object.keys(own.devDependencies ?? {})) {
  assert.ok(prod.has(name) || !fs.existsSync(path.join(modules, name)), `Dev dependency embedded: ${name}`);
}

// appium stays a peer
assert.ok(!fs.existsSync(path.join(modules, 'appium')), 'Appium must remain a peer dependency');
assert.ok(staged.peerDependencies?.appium, 'Missing appium peer dependency');

// unbundled packages ship no runner-specific native binaries
const img = path.join(modules, '@img');
const natives = fs.existsSync(img) ? fs.readdirSync(img).filter((n) => n.startsWith('sharp-')) : [];
assert.deepEqual(natives, [], `Embedded sharp binaries: ${natives}`);

// published files
for (const file of ['build', 'lib', 'scripts', 'LICENSE', 'README.md']) {
  assert.ok(fs.existsSync(path.join(bundle, file)), `Missing ${file}`);
}
console.log(`OK: ${runtime.length} bundled dependencies verified`);
