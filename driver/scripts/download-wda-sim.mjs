import {parseArgs} from 'node:util';

const {values} = parseArgs({
  options: {
    platform: {type: 'string', default: 'iOS'},
    outdir: {type: 'string'},
  },
});
if (!values.outdir) {
  throw new Error('--outdir is required');
}

// XCUITest selects the archive for its installed WDA version and host architecture.
const downloader = new URL('./scripts/download-wda.mjs', import.meta.resolve('appium-xcuitest-driver/package.json'));
const {getWDAPrebuiltPackage} = await import(downloader.href);
await getWDAPrebuiltPackage({...values, kind: 'sim'});
