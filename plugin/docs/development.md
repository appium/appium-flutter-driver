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
