# Agent guide: `plugin/`

## Architecture

`architecture/*.c4` is the source of truth for the component boundaries of this package. CI runs
`npm run arch:check` ([`@appium/archward`](https://www.npmjs.com/package/@appium/archward)).

- Before adding or moving code, find the owning component (`metadata.paths`) and respect its allowed dependencies.
  New files must be covered by a component's `paths`.
- Fix a failing check by changing the code. Add an edge to the model only when the new dependency is intended, in the
  same change, and explain why in the PR description. Never add `baseline.json` entries to silence a check.
- Remove `baseline.json` entries when you fix the violation they cover (`npm run arch:baseline`).
- `vm`, `device` and `bonjour` must not import `appium`, the plugin, sessions or each other, so they work without an Appium
  server (`test/unit/imports.spec.ts` checks it, since the model cannot; standalone libraries such as `@appium/coresim`
  are fine). Every other component may import `appium` where it needs its errors or helpers (`finders` uses
  `appium/support.js` to unwrap element references).
- The device libraries (`appium-adb`, `@appium/coresim`, `appium-ios-remotexpc`) are optional dependencies, imported dynamically where they are
  first needed.
- There are no tolerated import cycles, type-only ones included: command modules type `this` as `CommandHost`
  (`commands/host.ts`) instead of importing the plugin class. Do not set `typeOnlyCycles: "ignore"`.
- Anything that differs between Android, iOS simulators or further platforms (port pinning, device bridge, `mobile:`
  scripts that keep the pinned port, app id capability, its `appium:flutter` options) lives in `lib/platforms/`.
  `plugin.ts` and the commands know only the `Platform` interfaces (`platforms/platform.ts`). To add a platform:
  implement `Platform`, list it in `platforms/index.ts`.
- Preview the diagrams with `npx likec4 start architecture`.

## Development

- `npm test` builds and runs the unit specs (`test/unit`) and the integration specs (`test/integration`, the plugin
  in an Appium server in front of a fake host driver); `test:unit` and `test:integration` run one of them.
- Run `npm run lint`, `npm run format:check` and `npm run arch:check` before pushing.

## Code style

- Every exported declaration, and every public class member, has a JSDoc comment; functions document non-obvious `@param`s, `@returns` and `@throws`.
- In a file, exported and public code comes first; private functions, helpers and private class members follow it.
