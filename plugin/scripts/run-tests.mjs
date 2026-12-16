// Runs the compiled specs (`unit` and `integration` by default); fails when there are none,
// since `node --test` passes an empty run.
import {spawnSync} from 'node:child_process';
import {glob} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const suites = process.argv.length > 2 ? process.argv.slice(2) : ['unit', 'integration'];
const specs = [];
for (const suite of suites) {
  const found = [];
  for await (const file of glob(`build/test/${suite}/**/*.spec.js`, {cwd: root})) {
    found.push(file);
  }
  if (found.length === 0) {
    console.error(`No compiled specs in build/test/${suite}: run \`npm run build\` first`);
    process.exit(1);
  }
  specs.push(...found.toSorted((a, b) => a.localeCompare(b)));
}
const {status} = spawnSync(process.execPath, ['--enable-source-maps', '--test', '--test-timeout=120000', ...specs], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(status ?? 1);
