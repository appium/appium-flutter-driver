// Prints "<udid> <name> <version>" of an iPhone simulator on the newest installed iOS runtime.
import {execFileSync} from 'node:child_process';

const {devices} = JSON.parse(
  execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], {encoding: 'utf8'}),
);
const version = (runtime) => runtime.match(/iOS-(\d+(?:-\d+)*)$/)?.[1].split('-').map(Number) ?? [];
const compare = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  }
  return 0;
};
const runtimes = Object.keys(devices)
  .filter((runtime) => version(runtime).length)
  .sort((a, b) => compare(version(b), version(a)));
for (const runtime of runtimes) {
  const phone = devices[runtime].find((device) => device.name.startsWith('iPhone') && device.isAvailable);
  if (phone) {
    console.log(`${phone.udid} ${phone.name.replaceAll(' ', '_')} ${version(runtime).join('.')}`);
    process.exit(0);
  }
}
console.error('No available iPhone simulator found');
process.exit(1);
