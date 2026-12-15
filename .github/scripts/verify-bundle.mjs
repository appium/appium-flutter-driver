// Verifies a staged npm bundle. Run from the package dir (driver/).
// Usage: BUNDLE=<extracted package dir> UNBUNDLED="sharp ..." node verify-bundle.mjs
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);

const PUBLISHED_FILES = ['build', 'lib', 'scripts', 'LICENSE', 'README.md'];

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );

/** Names of everything in the production dependency tree (excluding dev and peer). */
async function productionTree() {
  const names = new Set();
  const walk = (node) => {
    for (const [name, child] of Object.entries(node.dependencies ?? {})) {
      names.add(name);
      walk(child);
    }
  };
  const {stdout} = await execFileAsync('npm', ['ls', '--omit=dev', '--omit=peer', '--all', '--json'], {
    maxBuffer: 1 << 28,
  });
  walk(JSON.parse(stdout));
  return names;
}

/** Runtime dependencies are bundled, present and exact-pinned. */
async function verifyDependencies({own, staged, modules, unbundled}) {
  const runtime = Object.keys(own.dependencies ?? {}).filter((n) => !unbundled.has(n));
  assert.deepEqual([...staged.bundleDependencies].sort(), [...runtime].sort());
  for (const name of runtime) {
    assert.ok(await exists(path.join(modules, name, 'package.json')), `Missing ${name}`);
  }
  for (const field of ['dependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(staged[field] ?? {})) {
      assert.match(range, /^\d+\.\d+\.\d+/, `${name} is not pinned: ${range}`);
    }
  }
  return runtime.length;
}

/** Dev dependencies, scripts and Appium itself are not part of the package. */
async function verifyExclusions({own, staged, modules}) {
  assert.equal(staged.devDependencies, undefined);
  assert.equal(staged.scripts, undefined);

  const prod = await productionTree();
  for (const name of Object.keys(own.devDependencies ?? {})) {
    assert.ok(prod.has(name) || !(await exists(path.join(modules, name))), `Dev dependency embedded: ${name}`);
  }

  assert.ok(!(await exists(path.join(modules, 'appium'))), 'Appium must remain a peer dependency');
  assert.ok(staged.peerDependencies?.appium, 'Missing appium peer dependency');
}

/** Unbundled packages must not ship the CI runner's native binaries. */
async function verifyNoEmbeddedNatives({modules}) {
  const img = path.join(modules, '@img');
  const entries = (await exists(img)) ? await readdir(img) : [];
  const natives = entries.filter((n) => n.startsWith('sharp-'));
  assert.deepEqual(natives, [], `Embedded sharp binaries: ${natives}`);
}

async function verifyPublishedFiles({bundle}) {
  for (const file of PUBLISHED_FILES) {
    assert.ok(await exists(path.join(bundle, file)), `Missing ${file}`);
  }
}

async function main() {
  const bundle = process.env.BUNDLE;
  if (!bundle) {
    throw new Error('BUNDLE must point to the extracted package directory');
  }
  const ctx = {
    bundle,
    modules: path.join(bundle, 'node_modules'),
    unbundled: new Set((process.env.UNBUNDLED ?? '').split(/\s+/).filter(Boolean)),
    own: await readJson('package.json'),
    staged: await readJson(path.join(bundle, 'package.json')),
  };

  const bundled = await verifyDependencies(ctx);
  await verifyExclusions(ctx);
  await verifyNoEmbeddedNatives(ctx);
  await verifyPublishedFiles(ctx);
  console.log(`OK: ${bundled} bundled dependencies verified`);
}

try {
  await main();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
