import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

import xcuitest from 'appium-xcuitest-driver/package.json' with {type: 'json'};

const {values} = parseArgs({
  // Older versions ignored extra arguments such as --kind=sim.
  strict: false,
  options: {
    platform: {type: 'string', default: 'iOS'},
    outdir: {type: 'string'},
  },
});
if (typeof values.outdir !== 'string' || !values.outdir) {
  throw new Error('--outdir is required');
}
if (typeof values.platform !== 'string' || !values.platform) {
  throw new Error('--platform requires a value');
}

// Use the CLI registered by the bundled XCUITest driver, even when it is not installed separately in Appium.
const script = xcuitest.appium.scripts['download-wda'];
const downloader = new URL(script, import.meta.resolve('appium-xcuitest-driver/package.json'));
execFileSync(
  process.execPath,
  [fileURLToPath(downloader), '--kind=sim', `--platform=${values.platform}`, `--outdir=${values.outdir}`],
  {stdio: 'inherit'},
);
