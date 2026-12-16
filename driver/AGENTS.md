# Agent guide

## Architecture

`architecture/*.c4` is the source of truth for the component boundaries of `lib/`. CI runs
`npm run arch:check` ([`@appium/archward`](https://www.npmjs.com/package/@appium/archward)).

- Before adding or moving code, find the owning component (`metadata.paths`) and respect its
  allowed dependencies. New files must be covered by a component's `paths`.
- Fix a failing check by changing the code. Do not add edges to the model or entries to
  `baseline.json` to make it pass, unless the new dependency is intended; then update the `.c4`
  files in the same change and explain why in the PR description.
- The baseline is empty and there are no import cycles, not even type-only ones. A helper that the
  driver imports must not import the driver: type `this` or a parameter as `FlutterDriverHost`
  (`lib/driver-host.ts`), which `FlutterDriver` implements. Add the members the helper needs to it.
- Platform specifics (native driver, VM service port pinning, port forwarding, app launch, the desktop
  browser) live in `lib/platforms/`. The driver and the commands use `PlatformSession`; to add a platform, implement `Platform`
  and register it in `lib/platforms/index.ts`.
- Commands reach the app through `FlutterTransport` (`lib/transport.ts`): the Dart VM Service code lives in
  `lib/vm/`, the browser one in `lib/platforms/`. A command that differs per transport becomes a transport
  method, not a check of the platform.
- Keep component descriptions and the paths they own in sync with the code.
- Preview the diagrams with `npx likec4 start architecture`.
