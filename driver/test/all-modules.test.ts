import {readdirSync} from 'node:fs';
import {it} from 'node:test';

// Loads every module of the driver, so that the coverage report lists the ones no other test imports.
it('loads every module of the driver', async () => {
  const root = new URL('../lib/', import.meta.url);
  for (const file of readdirSync(root, {recursive: true, encoding: 'utf8'})) {
    if (file.endsWith('.js')) {
      await import(new URL(file, root).href);
    }
  }
});
