// Verifies a staged npm bundle. Run from the package dir (driver/).
// Usage: BUNDLE=<extracted package dir> UNBUNDLED="sharp ..." node verify-bundle.mjs
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);

const PUBLISHED_FILES = ['build', 'lib', 'scripts', 'LICENSE', 'README.md'];
// A single exact version (optional prerelease/build), not a range
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );

/** Names of all packages under a node_modules dir, including nested and scoped ones. */
async function listEmbeddedPackages(modules) {
  const names = new Set();
  const walk = async (dir) => {
    for (const entry of await readdir(dir, {withFileTypes: true})) {
      if (!entry.isDirectory() || entry.name === '.bin') {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.name.startsWith('@')) {
        for (const scoped of await readdir(full)) {
          await visit(path.join(full, scoped), `${entry.name}/${scoped}`);
        }
      } else {
        await visit(full, entry.name);
      }
    }
  };
  const visit = async (full, name) => {
    if (await exists(path.join(full, 'package.json'))) {
      names.add(name);
    }
    if (await exists(path.join(full, 'node_modules'))) {
      await walk(path.join(full, 'node_modules'));
    }
  };
  await walk(modules);
  return names;
}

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
      assert.match(range, EXACT_VERSION, `${name} is not pinned: ${range}`);
    }
  }
  // Unbundled packages must stay declared so the consumer's install fetches them
  for (const name of unbundled) {
    assert.ok(staged.dependencies?.[name] ?? staged.optionalDependencies?.[name], `${name} must stay declared`);
  }
  return runtime.length;
}

/** Dev dependencies, scripts and Appium itself are not part of the package. */
async function verifyExclusions({staged, modules}) {
  assert.equal(staged.devDependencies, undefined);
  assert.equal(staged.scripts, undefined);

  const prod = await productionTree();
  const extra = [...(await listEmbeddedPackages(modules))].filter((name) => !prod.has(name));
  assert.deepEqual(extra, [], `Packages outside the production tree: ${extra}`);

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
