import assert from 'node:assert/strict';
import {glob, readFile} from 'node:fs/promises';
import path from 'node:path';
import {describe, it} from 'node:test';

// archward cannot say "no `appium` import"; these layers must stay usable without an Appium server
const LIB = path.resolve(import.meta.dirname, '../../../lib');
const LAYERS = ['vm', 'device', 'bonjour'];
// Libraries of the Appium organisation that work without an Appium server
const STANDALONE = ['@appium/coresim'];
// Any import, export-from, dynamic import or require of the specifier
const specifiers = (source: string): string[] =>
  [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]);

describe('layers stay independent', () => {
  for (const layer of LAYERS) {
    it(`lib/${layer} imports neither appium nor the plugin, the session or another layer`, async () => {
      const dir = path.join(LIB, layer);
      for await (const file of glob('**/*.ts', {cwd: dir})) {
        const from = path.dirname(path.join(dir, file));
        for (const specifier of specifiers(await readFile(path.join(dir, file), 'utf8'))) {
          if (!STANDALONE.includes(specifier)) {
            assert.doesNotMatch(specifier, /^(?:appium|@appium)(?:\/|$)/, `${layer}/${file} imports ${specifier}`);
          }
          if (specifier.startsWith('.')) {
            const target = path.relative(LIB, path.resolve(from, specifier));
            const [top] = target.split(path.sep);
            const ok = top === layer || ['errors.js', 'constants.js', 'types.js'].includes(top);
            assert.ok(ok, `${layer}/${file} imports ${specifier} (${top})`);
          }
        }
      }
    });
  }

  it('finds side-effect, dynamic and require imports', () => {
    const source = "import 'a'; import('b'); require('c'); export * from 'd'; import {x} from 'e';";
    assert.deepEqual(specifiers(source), ['a', 'b', 'c', 'd', 'e']);
  });
});
