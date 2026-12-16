import assert from 'node:assert/strict';
import {glob, readFile} from 'node:fs/promises';
import path from 'node:path';
import {describe, it} from 'node:test';

// archward cannot say "no `appium` import"; these layers must stay usable without an Appium server
const LIB = path.resolve(import.meta.dirname, '../../../lib');
const APPIUM_FREE = ['vm', 'device', 'bonjour'];
const APPIUM_IMPORT = /from\s+['"](?:appium|@appium)[/'"]/;

describe('layers without Appium', () => {
  for (const layer of APPIUM_FREE) {
    it(`lib/${layer} does not import appium`, async () => {
      for await (const file of glob('**/*.ts', {cwd: path.join(LIB, layer)})) {
        const source = await readFile(path.join(LIB, layer, file), 'utf8');
        assert.doesNotMatch(source, APPIUM_IMPORT, `${layer}/${file} imports appium`);
      }
    });
  }
});
