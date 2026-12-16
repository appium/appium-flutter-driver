# Development

```
cd plugin
npm install
npm test               # build, unit specs and integration specs
npm run test:unit
npm run test:integration
npm run lint && npm run format:check && npm run arch:check
```

- **Unit specs** (`test/unit`) use `FakeVm` (`test/unit/fake-vm.ts`), a fake Dart VM service that speaks JSON-RPC over a WebSocket: scripted replies, delays, dropped connections and restarts.
- **Integration specs** (`test/integration`) start a real Appium 4 server with the plugin and `@appium/fake-driver` installed into a throwaway `APPIUM_HOME`, and talk to it over HTTP. No devices are needed.
- **Architecture** is checked by [`@appium/archward`](https://www.npmjs.com/package/@appium/archward) against `architecture/*.c4`; see [AGENTS.md](../AGENTS.md).

## End-to-end tests

`example/nodejs/src/plugin.test.mts` drives the [test app](../../example/flutter_test_app) on an Android emulator or an iOS simulator through the plugin (CI: `.github/workflows/plugin-android.yml` and `plugin-ios.yml`). Locally, in `plugin/`: `npm install && npm run build`; then `appium driver install uiautomator2` (or `xcuitest`), `appium plugin install --source=local .`, `appium --use-plugins=flutter`, and in `example/nodejs` (`npm install` first, for `webdriverio` and `appium-flutter-finder`):

```
FLUTTER_TEST_PLATFORM=android FLUTTER_TEST_APP=<apk> node --test --test-force-exit src/plugin.test.mts
```

The test app is built from `example/flutter_test_app` or downloaded from the `flutter-test-app-v*` release. See [example/nodejs/README.md](../../example/nodejs/README.md) for the iOS variables and the prebuilt WebDriverAgent.

## Releasing

A push to `main` that touches `plugin/` starts `.github/workflows/plugin-release.yml`, which waits for the approval of the `Release` environment. [semantic-release](https://semantic-release.org) then decides the version from the conventional commits that changed `plugin/` (tags are `plugin-v<version>`), updates `package.json` and `CHANGELOG.md`, and creates the GitHub release. The package is published to npm with trusted publishing (OIDC), from a copy whose dependencies are pinned.
