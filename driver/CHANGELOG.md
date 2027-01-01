## [6.1.10](https://github.com/appium/appium-flutter-driver/compare/v6.1.9...v6.1.10) (2027-01-01)

### Bug Fixes

* **driver:** apply the implicit wait timeout to element commands ([#1055](https://github.com/appium/appium-flutter-driver/issues/1055)) ([7b46b38](https://github.com/appium/appium-flutter-driver/commit/7b46b38dd1ac9ff0eab6553d049cca8a3f41ddc3))

### Reverts

* **web:** undo the pending state reset after synchronous throws ([#1057](https://github.com/appium/appium-flutter-driver/issues/1057)) ([9527b88](https://github.com/appium/appium-flutter-driver/commit/9527b882f08572a30c1f7c47b8640f925f46e301))

## [6.1.9](https://github.com/appium/appium-flutter-driver/compare/v6.1.8...v6.1.9) (2026-12-31)

### Bug Fixes

* **web:** reset pending state when $flutterDriver throws synchronously ([#1053](https://github.com/appium/appium-flutter-driver/issues/1053)) ([e34be6a](https://github.com/appium/appium-flutter-driver/commit/e34be6a7f53c485c64bbf5bf23b4202a51e0af52))

## [6.1.8](https://github.com/appium/appium-flutter-driver/compare/v6.1.7...v6.1.8) (2026-12-22)

### Bug Fixes

* **driver:** keep WebView proxy routing when a context switch fails ([#1052](https://github.com/appium/appium-flutter-driver/issues/1052)) ([b6fa3a0](https://github.com/appium/appium-flutter-driver/commit/b6fa3a051b59cc3e9c8830dd92932815b384184b))

## [6.1.7](https://github.com/appium/appium-flutter-driver/compare/v6.1.6...v6.1.7) (2026-12-20)

### Bug Fixes

* **driver:** preserve reassigned Android port forwards ([#1047](https://github.com/appium/appium-flutter-driver/issues/1047)) ([d1391af](https://github.com/appium/appium-flutter-driver/commit/d1391afcc5ef37a6e1a0860f33816e85493ce114))
* **driver:** retain the desktop VM URL during overlapping reconnects ([#1048](https://github.com/appium/appium-flutter-driver/issues/1048)) ([88b8e91](https://github.com/appium/appium-flutter-driver/commit/88b8e91acc722cd5abba7d980e128b50bf85da36))

## [6.1.6](https://github.com/appium/appium-flutter-driver/compare/v6.1.5...v6.1.6) (2026-12-20)

### Bug Fixes

* **driver:** prevent iOS port forwarding after session shutdown ([#1049](https://github.com/appium/appium-flutter-driver/issues/1049)) ([a7a9367](https://github.com/appium/appium-flutter-driver/commit/a7a93678d7f0cf90a7d9dbb9766aaa5075f890ec))

## [6.1.5](https://github.com/appium/appium-flutter-driver/compare/v6.1.4...v6.1.5) (2026-12-20)

### Bug Fixes

* **driver:** rediscover the Flutter isolate on automatic WebSocket reconnect ([#1041](https://github.com/appium/appium-flutter-driver/issues/1041)) ([2322999](https://github.com/appium/appium-flutter-driver/commit/2322999d89a03cbaaa4f5344f41133d490a40895))

## [6.1.4](https://github.com/appium/appium-flutter-driver/compare/v6.1.3...v6.1.4) (2026-12-19)

### Bug Fixes

* **driver:** delete native sessions when Flutter startup fails ([#1040](https://github.com/appium/appium-flutter-driver/issues/1040)) ([e17ef98](https://github.com/appium/appium-flutter-driver/commit/e17ef98a4e581ac96011c004ebee392f9948d755))
* **driver:** release stale Android forwards and clear disconnected VM URLs ([#1042](https://github.com/appium/appium-flutter-driver/issues/1042)) ([c9bb121](https://github.com/appium/appium-flutter-driver/commit/c9bb12195df5e38fb97dedb3acba248e46c4a2bb))

## [6.1.3](https://github.com/appium/appium-flutter-driver/compare/v6.1.2...v6.1.3) (2026-12-19)

### Bug Fixes

* **driver:** preserve the native mobile: startActivity result ([#1043](https://github.com/appium/appium-flutter-driver/issues/1043)) ([9843f7c](https://github.com/appium/appium-flutter-driver/commit/9843f7c9bd5dc38e932d415ce79aac8a7f26a85c))

## [6.1.2](https://github.com/appium/appium-flutter-driver/compare/v6.1.1...v6.1.2) (2026-12-16)

### Miscellaneous Chores

* **driver:** enable strict TypeScript mode ([#1038](https://github.com/appium/appium-flutter-driver/issues/1038)) ([da2a8ad](https://github.com/appium/appium-flutter-driver/commit/da2a8ad25a566e8de34a924436bb42aca9f43eb7))

### Code Refactoring

* **driver:** put the way commands reach the app behind a transport interface ([#1036](https://github.com/appium/appium-flutter-driver/issues/1036)) ([dcb7f02](https://github.com/appium/appium-flutter-driver/commit/dcb7f02564276e5334c1ed4bc072e2a1161354f9))

## [6.1.1](https://github.com/appium/appium-flutter-driver/compare/v6.1.0...v6.1.1) (2026-12-16)

### Reverts

* Revert "ci: restore the driver workflow filename trusted by npm" [skip ci] ([5fa8b3c](https://github.com/appium/appium-flutter-driver/commit/5fa8b3cf952a9b3f2bd17829193fb8265dc9755a))

### Miscellaneous Chores

* **driver:** note the npm trusted publisher workflow filename ([99be07f](https://github.com/appium/appium-flutter-driver/commit/99be07f4747be38c186edb568cf3522436043735))

## [6.1.0](https://github.com/appium/appium-flutter-driver/compare/v6.0.7...v6.1.0) (2026-12-16)

### Features

* **driver:** reconnect to the Dart VM Service after mobile:startActivity ([#1034](https://github.com/appium/appium-flutter-driver/issues/1034)) ([5f35272](https://github.com/appium/appium-flutter-driver/commit/5f35272669d1b0fe03eb958c063cebb8ef8f7f7b))

### Code Refactoring

* **driver:** make native desktop and desktop Chromium platforms ([#1035](https://github.com/appium/appium-flutter-driver/issues/1035)) ([24470a2](https://github.com/appium/appium-flutter-driver/commit/24470a2a54233d2b3c0a156b8218fbed283b9635))
* **driver:** put the Android and iOS specifics behind a platform interface ([#1033](https://github.com/appium/appium-flutter-driver/issues/1033)) ([a8c8ca5](https://github.com/appium/appium-flutter-driver/commit/a8c8ca5bfd5d1e453f371da7cec07ad7cb9aca2e))

## [6.0.7](https://github.com/appium/appium-flutter-driver/compare/v6.0.6...v6.0.7) (2026-12-16)

### Miscellaneous Chores

* **driver:** check the architecture with @appium/archward ([#1032](https://github.com/appium/appium-flutter-driver/issues/1032)) ([47c337f](https://github.com/appium/appium-flutter-driver/commit/47c337f8d06f0862781fa874d80b1a5fc5eb9209))

## [6.0.6](https://github.com/appium/appium-flutter-driver/compare/v6.0.5...v6.0.6) (2026-12-16)

### Miscellaneous Chores

* **driver:** port the doctor checks to TypeScript ([#1031](https://github.com/appium/appium-flutter-driver/issues/1031)) ([62f6af3](https://github.com/appium/appium-flutter-driver/commit/62f6af38fb3a1080eaf2b1685f68a192302d820f))

## [6.0.5](https://github.com/appium/appium-flutter-driver/compare/v6.0.4...v6.0.5) (2026-12-16)

### Miscellaneous Chores

* **driver:** drop appium-flutter-finder ([#1030](https://github.com/appium/appium-flutter-driver/issues/1030)) ([1017dc1](https://github.com/appium/appium-flutter-driver/commit/1017dc1c5cdabde8b925c71a768e976d63528435))

## [6.0.4](https://github.com/appium/appium-flutter-driver/compare/v6.0.3...v6.0.4) (2026-12-16)

### Miscellaneous Chores

* **driver:** drop lodash and portscanner ([#1028](https://github.com/appium/appium-flutter-driver/issues/1028)) ([bc1b582](https://github.com/appium/appium-flutter-driver/commit/bc1b582a3293f13c79d2194aa7b44fa681ec1b01))

## [6.0.3](https://github.com/appium/appium-flutter-driver/compare/v6.0.2...v6.0.3) (2026-12-16)

### Miscellaneous Chores

* **driver:** allow newer versions of appium-ios-remotexpc ([#1029](https://github.com/appium/appium-flutter-driver/issues/1029)) ([daa684e](https://github.com/appium/appium-flutter-driver/commit/daa684ef365566d18ee78ac5435bc37cf0cf28fa))

## [6.0.2](https://github.com/appium/appium-flutter-driver/compare/v6.0.1...v6.0.2) (2026-12-16)

### Miscellaneous Chores

* **driver:** replace rpc-websockets with a client on ws and c8 with the Node coverage ([#1027](https://github.com/appium/appium-flutter-driver/issues/1027)) ([f658b3d](https://github.com/appium/appium-flutter-driver/commit/f658b3d95c5214b898b861dac32e6c844cd55209))

## [6.0.1](https://github.com/appium/appium-flutter-driver/compare/v6.0.0...v6.0.1) (2026-12-16)

### Bug Fixes

* **driver:** replace appium-ios-device with appium-ios-remotexpc and fix the release publish ([#1025](https://github.com/appium/appium-flutter-driver/issues/1025)) ([f1f3da7](https://github.com/appium/appium-flutter-driver/commit/f1f3da7a13e34e3ac8a5e9dfdebcaff3723838ad))

## [6.0.0](https://github.com/appium/appium-flutter-driver/compare/v5.0.3...v6.0.0) (2026-12-16)

### ⚠ BREAKING CHANGES

* **driver:** Apps under test must use Flutter 3.10.0 or later with Dart 3.0.0 or later. Rebuild older apps with a supported Flutter SDK. The driver no longer parses legacy Observatory announcements or calls the private _clearVMTimeline method.

* remove todo

* refactor(driver): use inherited capability validation and WebSocket types

Remove the unused FlutterDriver.device field and redundant type suppressions.

* feat(driver)!: remove legacy JSONWP touch and element handling
* **driver:** Use elementClick or flutter:clickElement for taps and flutter:longTap for long presses. The driver no longer exposes performTouch, tap, tapEl or longTap as Node.js methods. Pass encoded finder strings or W3C element references instead of JSONWP ELEMENT objects, and pass a single string to setValue.

* refactor(driver): simplify mobile session setup and orientation handling

Remove per-forward beforeExit listeners, the unused Android URL discovery reset flag and obsolete lint suppressions. Cover native orientation dispatch, security settings, stale Android logs and iOS reconnect cleanup.

* fix(driver): prevent stale VM service URLs from resurfacing after a log reset

Match log entries synchronously before the emitter returns. Cover a reset in the same turn and remove unnecessary event-loop waits from the launch tests.

* fix(driver): apply longTap defaults when options are omitted

### Features

* **driver:** require Flutter 3.10 and Dart 3.0 and remove legacy touch and element handling ([#1011](https://github.com/appium/appium-flutter-driver/issues/1011)) ([381e319](https://github.com/appium/appium-flutter-driver/commit/381e319c200ff8ee0fe4cda9503177581df64727))

## [5.0.3](https://github.com/appium/appium-flutter-driver/compare/v5.0.2...v5.0.3) (2026-12-15)

### Bug Fixes

* **driver:** take FLUTTER-context screenshots with the Flutter driver command ([#1001](https://github.com/appium/appium-flutter-driver/issues/1001)) ([5ff0c93](https://github.com/appium/appium-flutter-driver/commit/5ff0c9368785bd569a22db1e981184c6ad6b74c0))

## [5.0.2](https://github.com/appium/appium-flutter-driver/compare/v5.0.1...v5.0.2) (2026-12-15)

### Bug Fixes

* **driver:** use the pinned Dart VM service port on iOS without scanning the device log ([#1000](https://github.com/appium/appium-flutter-driver/issues/1000)) ([aeae29d](https://github.com/appium/appium-flutter-driver/commit/aeae29dd7a0a7a39f796de49a80adb9e012658bb))

## [5.0.1](https://github.com/appium/appium-flutter-driver/compare/v5.0.0...v5.0.1) (2026-12-15)

### Bug Fixes

* **driver:** declare sharp as optional; verify the npm bundle on PRs ([#995](https://github.com/appium/appium-flutter-driver/issues/995)) ([757b5dd](https://github.com/appium/appium-flutter-driver/commit/757b5ddaedb24868ebc9a33913f73861e04f9e0c))
* **driver:** throw the errors reported by the logger instead of swallowing them ([#996](https://github.com/appium/appium-flutter-driver/issues/996)) ([9e697e6](https://github.com/appium/appium-flutter-driver/commit/9e697e679f43ca0fdae8b3fcab39be47770a004b))

## [5.0.0](https://github.com/appium/appium-flutter-driver/compare/v4.7.0...v5.0.0) (2026-12-15)

### ⚠ BREAKING CHANGES

* Requires Appium 4, Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`, and npm 10 or newer. Appium 3 users should install `appium-flutter-driver@4.6.0`. Desktop sessions now reject ChromeDriver and Edge WebDriver binaries with unrecognized SHA-256 checksums. If a trusted binary specified by `CHROMEDRIVER_EXECUTABLE` or `MSEDGEDRIVER_EXECUTABLE` is rejected, start Appium with `--allow-insecure=flutter:chromedriver_allow_any_executable`.

### Features

* use appium 4 base ([#965](https://github.com/appium/appium-flutter-driver/issues/965)) ([12c3a37](https://github.com/appium/appium-flutter-driver/commit/12c3a37146d809684b71e9b9a807923d3f331a60))

### Code Refactoring

* **driver:** separate Chromium command startup from reply polling ([#990](https://github.com/appium/appium-flutter-driver/issues/990)) ([800a30a](https://github.com/appium/appium-flutter-driver/commit/800a30aac438fd07b93358d579fa3eae73001dd3))

## [4.7.0](https://github.com/appium/appium-flutter-driver/compare/v4.6.0...v4.7.0) (2026-12-15)

### Features

* add flutter:checkCondition command ([#942](https://github.com/appium/appium-flutter-driver/issues/942)) ([5147840](https://github.com/appium/appium-flutter-driver/commit/514784050632d2d0267c00c84ef323c96fbdc320)), closes [#703](https://github.com/appium/appium-flutter-driver/issues/703)

## [4.6.0](https://github.com/appium/appium-flutter-driver/compare/v4.5.1...v4.6.0) (2026-12-13)

### Features

* support native Flutter desktop automation on macOS and Windows ([#977](https://github.com/appium/appium-flutter-driver/issues/977)) ([9d22f89](https://github.com/appium/appium-flutter-driver/commit/9d22f89fe139d812cce20c3d04320117d750497a))

## [4.5.1](https://github.com/appium/appium-flutter-driver/compare/v4.5.0...v4.5.1) (2026-12-12)

### Bug Fixes

* **android:** delete the session when the port forward cannot be removed ([#986](https://github.com/appium/appium-flutter-driver/issues/986)) ([60fdd04](https://github.com/appium/appium-flutter-driver/commit/60fdd0413ddee2cb11a8bbf4eda568be71835bd4))

## [4.5.0](https://github.com/appium/appium-flutter-driver/compare/v4.4.0...v4.5.0) (2026-12-07)

### Features

* expand Flutter web commands in desktop Chrome and support Edge on Windows ([#975](https://github.com/appium/appium-flutter-driver/issues/975)) ([6de00e2](https://github.com/appium/appium-flutter-driver/commit/6de00e27d61aa9dfe8213bc862d2f61f3b8416ff)), closes [#976](https://github.com/appium/appium-flutter-driver/issues/976)

## [4.4.0](https://github.com/appium/appium-flutter-driver/compare/v4.3.1...v4.4.0) (2026-12-07)

### Features

* support app-defined Flutter command extensions ([#981](https://github.com/appium/appium-flutter-driver/issues/981)) ([c691663](https://github.com/appium/appium-flutter-driver/commit/c69166320734379b6a860876f15a44d9881854f0))

## [4.3.1](https://github.com/appium/appium-flutter-driver/compare/v4.3.0...v4.3.1) (2026-12-06)

### Bug Fixes

* enforce mobile scroll deadlines and validate clipboard operations ([#978](https://github.com/appium/appium-flutter-driver/issues/978)) ([0f503d6](https://github.com/appium/appium-flutter-driver/commit/0f503d6c02d05bb87de1f4b4e8e19f30e9902613))

## [4.3.0](https://github.com/appium/appium-flutter-driver/compare/v4.2.2...v4.3.0) (2026-12-03)

### Features

* support Flutter widget commands in desktop Chrome ([#973](https://github.com/appium/appium-flutter-driver/issues/973)) ([275d232](https://github.com/appium/appium-flutter-driver/commit/275d232fe5b8ed5c2056ac0073344cbefdb6ddcb))

## [4.2.2](https://github.com/appium/appium-flutter-driver/compare/v4.2.1...v4.2.2) (2026-12-03)

### Bug Fixes

* **android:** reconnect to a running Flutter VM without a new log line ([#970](https://github.com/appium/appium-flutter-driver/issues/970)) ([5b4a1ec](https://github.com/appium/appium-flutter-driver/commit/5b4a1ecde9978ccbf596bbfae64bbd371fcdcf18))

## [4.2.1](https://github.com/appium/appium-flutter-driver/compare/v4.2.0...v4.2.1) (2026-12-02)

### Bug Fixes

* update native drivers to the latest Appium 3 releases ([#972](https://github.com/appium/appium-flutter-driver/issues/972)) ([4ca427c](https://github.com/appium/appium-flutter-driver/commit/4ca427c1c10ec3facf76d3293de14053aececc3f))

## [4.2.0](https://github.com/appium/appium-flutter-driver/compare/v4.1.0...v4.2.0) (2026-11-30)

### Features

* **driver:** add flutter:sendTextInputAction command ([#964](https://github.com/appium/appium-flutter-driver/issues/964)) ([67f34a8](https://github.com/appium/appium-flutter-driver/commit/67f34a850268518030dda1a187c0298774ebc4d0))

### Bug Fixes

* **driver:** fail commands instead of hanging when the Dart VM connection closes ([#937](https://github.com/appium/appium-flutter-driver/issues/937)) ([1ecb45c](https://github.com/appium/appium-flutter-driver/commit/1ecb45ce03feab012b2acc084308c5ba572378d1)), closes [#733](https://github.com/appium/appium-flutter-driver/issues/733) [#948](https://github.com/appium/appium-flutter-driver/issues/948)
* **driver:** preserve and reuse observatory URL across app activation and launch ([#945](https://github.com/appium/appium-flutter-driver/issues/945)) ([2fd76f2](https://github.com/appium/appium-flutter-driver/commit/2fd76f292fd370b0884598c920a6501f31d012a4))
* **driver:** share launch and reconnect handling with flutter launchApp ([#947](https://github.com/appium/appium-flutter-driver/issues/947)) ([bec8be4](https://github.com/appium/appium-flutter-driver/commit/bec8be48658274fa8fc5d4f0870a31ffdaeb5eaf))
* select Flutter isolate with driver extension ([#946](https://github.com/appium/appium-flutter-driver/issues/946)) ([0b73a0f](https://github.com/appium/appium-flutter-driver/commit/0b73a0f3dd354c1682045e8a9228f7af4ca44628))

### Code Refactoring

* isolatesocket and observatory ([#948](https://github.com/appium/appium-flutter-driver/issues/948)) ([136a65a](https://github.com/appium/appium-flutter-driver/commit/136a65ab59a8505ee8c3e1b1e23bdca693acd1f2))

# Changelog

## 4.1.0
- Fix forwarding `appium:dartVmServicePort` launch arguments to XCUITest so the iOS app starts its Dart VM service on the configured port ([#933](https://github.com/appium/appium-flutter-driver/pull/933))
- Fix `mobile:launchApp` on iOS to work across contexts and reconnect to the Dart VM after launching the app, honoring `skipAttachObservatoryUrl` ([#936](https://github.com/appium/appium-flutter-driver/pull/936))
- Pause `newCommandTimeout` during `mobile:activateApp` and `mobile:launchApp` to prevent the session from ending while waiting for Dart VM reconnection ([#940](https://github.com/appium/appium-flutter-driver/pull/940))
- Update Appium Android driver dependency from 13.4.0 to 14.0.6 ([#920](https://github.com/appium/appium-flutter-driver/pull/920))
- Update Appium UIAutomator2 driver dependency to 8.7.0

## 4.0.0
- Convert the driver package from CommonJS to ESM

## 3.10.1
- Fix loading the ESM-only `appium-flutter-finder` dependency from the CommonJS driver ([#923](https://github.com/appium/appium-flutter-driver/issues/923))

## 3.10.0
- Update Appium XCUITest driver dependency from 10.43.1 to 11.17.7
    - WebDriverAgent is updated from 11.4.x to 15.1.x, adding Xcode 27 build support and iOS 27-related fixes.
    - XCUITest commands proxied through the Flutter driver's native and webview contexts follow the v11 API. The `mobile: startPcap`, `mobile: stopPcap`, and `mobile: listXCTestsInTestBundle` commands and the `appium:launchWithIDB` extension have been removed.
    - The `appium:appInstallStrategy`, `appium:calendarAccessAuthorized`, `appium:useSimpleBuildTest`, `appium:waitForQuiescence`, and `appium:simpleIsVisibleCheck` capabilities have been removed. Use `appium:waitForIdleTimeout` to tune idle behavior instead of `appium:waitForQuiescence`.
    - Native XCTest helpers, certificate management, and crash-report access on real iOS/tvOS 18+ devices now use RemoteXPC. Some of these features require a RemoteXPC tunnel.
    - The legacy `appium.contextUpdated` BiDi event has been removed. Use `appium:xcuitest.contextUpdated` instead.
    - The legacy XCUITest `receive_async_response` endpoint and JavaScript async-callback flow have been removed.

## 3.9.1
- Update internal lint/format

## 3.9.0
- Update Appium UIAutomator2 driver dependency to 8.1.0

## 3.8.0
- Feat add `appium:dartVmServicePort` capability for Android[#880](https://github.com/appium/appium-flutter-driver/pull/880)
- Fix retry device-log capture so VM-service discovery survives flaky simctl[#881](https://github.com/appium/appium-flutter-driver/pull/881)
- Update Appium UIAutomator2 driver dependency to 7.6.2

## 3.7.1
- Fix [TypeScript declaration issues in `IsolateSocket` class](https://github.com/appium/appium-flutter-driver/issues/872)

## 3.7.0
- Add `appium:dartVmServicePort` capability to configure the port for the Dart VM service connection
- Update Appium UIAutomator2 driver dependency to 7.5.2

## 3.6.0
- Update Appium XCUITest driver dependency to 10.43.1
- Update Appium UIAutomator2 driver dependency to 7.1.2

## 3.5.0
- Update Appium XCUITest driver dependency to 10.22.0
- Update Appium UIAutomator2 driver dependency to 6.8.2
- Apply formatter

## 3.4.0
- Update Appium XCUITest driver dependency to 10.18.2
- Update Appium UIAutomator2 driver dependency to 6.7.15
- Update asyncbox to 6.0.1

## 3.3.0
- Update Appium XCUITest driver dependency to 10.11.0
- Update Appium UIAutomator2 driver dependency to 6.7.1

## 3.2.0
- Fix log finding retry handling
- Update Appium XCUITest driver dependency to 10.4.3
- Update Appium UIAutomator2 driver dependency to 6.1.0

## 3.1.0
- Update Appium UIAutomator2 driver dependency to 6.0.2

## 3.0.1
- Fix types
- Update Appium XCUITest driver dependency to 10.0.1
- Update Appium UIAutomator2 driver dependency to 5.0.3

## 3.0.0
- Update Appium UIAutomator2 driver dependency to 5.0.0
- Update Appium XCUITest driver dependency to 10.0.0
- Follow Appium 3
    - Required Node.js version has been bumped to ^20.19.0 || ^22.12.0 || >=24.0.0
    - Required npm version has been bumped to >=10
    - Requires **Appium 3.0.0+**

## 2.19.0
- Update Appium UIAutomator2 driver dependency to 4.2.9
- Update Appium XCUITest driver dependency to 9.10.5

## 2.18.1/2.18.0
- Update Appium UIAutomator2 driver dependency to 4.2.4
- Update Appium XCUITest driver dependency to 9.9.1
    - Supports `appium driver run flutter download-wda-sim` command. It requires NodeJS 20+.

## 2.17.0
- Fix ending forwarding port with `forwardingPort` capability on iOS with `terminateApp`
- Update Appium XCUITest driver dependency to 9.6.1

## 2.16.0
- Added shortcut commands below. Please check the README about the usage.
    - `flutter:assertVisible`
    - `flutter:assertNotVisible`
    - `flutter:assertTappable`
- Update Appium XCUITest driver dependency to 9.2.5

## 2.15.2
- Fix device orientation change for iOS
- Update Appium XCUITest driver dependency to 9.2.4

## 2.15.1
- Add a retry logic to check `ext.flutter.driver` module existence

## 2.15.0
- Update Appium UIAutomator2 driver dependency to 4.2.3
- Update Appium XCUITest driver dependency to 9.2.3

## 2.14.2
- Fix package to include npm-shrinkwrap.json explicitly
- Update Appium UIAutomator2 driver dependency to 4.1.1
- Update Appium XCUITest driver dependency to 8.4.1

## 2.14.1
- Fix lint

## 2.14.0
- Update Appium UIAutomator2 driver dependency to 4.0.3
- Update Appium XCUITest driver dependency to 8.3.2

## 2.13.0
- Update Appium XCUITest driver dependency to 8.1.0

## 2.12.0
- Update Appium UIAutomator2 driver dependency to 3.10.0
- Update Appium XCUITest driver dependency to 7.35.1

## 2.11.0
- Adds `flutter:getTextWithCommandExtension` command. Please check the README about how to use the command properly.
- Update Appium UIAutomator2 driver dependency to 3.9.1
- Update Appium XCUITest driver dependency to 7.32.0

## 2.10.0
- Adds `flutter:dragAndDropWithCommandExtension` command. Please check the README about how to use the command properly.
- Update Appium UIAutomator2 driver dependency to 3.8.1
- Update Appium XCUITest driver dependency to 7.28.3

## 2.9.2
- Fix observatory url finding after an app activation
    - Bring `appium:maxRetryCount` and `appium:retryBackoffTime` back to use for the observaotry url findings.

## 2.9.0 (2.9.1)
- Tune syslog scanning to find the observatory url
    - Drop `appium:maxRetryCount` and `appium:retryBackoffTime` as no usage
- Update Appium UIAutomation2 driver dependency to 3.7.4
- Update XCUITest driver dependency to 7.24.1

## 2.8.0
- Support `getWidgetDiagnostics`

## 2.7.1
- add logs around set context

## 2.7.0
- Update Appium UIAutomation2 driver dependency to 3.5.4
- Update Appium XCUITest driver dependency to 7.17.5

## 2.6.0
- Update Appium XCUITest driver dependency to 7.11.1
- `doctor` command can skip Android or iOS with environment variables

## 2.5.1
- fix: scroll until visible + scroll until tapable [#671](https://github.com/appium/appium-flutter-driver/pull/671)

## 2.5.0
- Update Appium XCUITest driver dependency to 6.0.1

## 2.4.2
- Removed unused dependencies

## 2.4.1
- Removed unused dependencies

## 2.4.0
- Update Appium UIAutomation2 driver dependency to 2.42.1
- Update Appium XCUITest driver dependency to 5.14.0
- Add `doctor` command

## 2.3.0
- Update Appium UIAutomation2 driver dependency to 2.37.0
- Update Appium XCUITest driver dependency to 5.12.1

## 2.2.3
- fix leftover portforward

## 2.2.2
- fix: scrollUntilVisible and scrollUntilTapable https://github.com/appium/appium-flutter-driver/pull/622

## 2.2.1
- fix: typescript syntaxes

## 2.2.0
- Update Appium UIAutomation2 driver dependency to 2.34.1
- Update Appium XCUITest driver dependency to 5.7.0

## 2.1.0
- Update Appium XCUITest driver dependency to 5.6.0

## 2.0.0
- Update Appium XCUITest driver dependency to 5.2.0. It supports iOS 15+.

## 1.23.0
- try the latest observatory url every attempt in connectSocket

## 1.22.0
- `skipAttachObservatoryUrl` option for `mobile:activateApp` to prevent trying to attach to an observatory url after activating the app.

## 1.21.1
- `appium:maxRetryCount` is 10 by default as optimization

## 1.21.0

- Add `isolateId` capability to configure it

## 1.20.2 (1.20.0, 1.20.1 had broken lock file)
- Add `adbPort`, `remoteAdbHost` and `forwardingPort` support

## 1.19.1
- Use XCUITest driver: 4.31.0
   - Last iOS 14 and lower one work version

## 1.19.0
- Add `flutter:launchApp` to start an app via instrument service natively for iOS

## 1.18.1
- Keep using XCUITest driver v4.27.0 for iOS versions lower than 15.

## 1.18.0
- Add `flutter:connectObservatoryWsUrl` command to observe the url in the middle

## 1.17.1
- Make `mobile:activateApp` and `mobile:terminateApp` behavior same as `activateApp` and `terminateApp`

## 1.17.0
- Proxy device orientation api to NATIVE_APP context

## 1.16.0
- Update dependencies
    - UIA2 driver: 2.29.2
    - XCUITest driver: 4.32.19
- Added `clickElement` as execute script. It is the same as other `tap` commands
- Update `peerDependencies` as Appium 2.0

## 1.15.0
- Update dependencies such as UIA2/XCUITest drivers

## 1.14.4
- Fix element parsing for w3c element

## 1.14.2, 1.14.3 (the same)
- Add debug log when an exception occurred in the observatory url finding

## 1.14.1
- Bump the UIA2 version

## 1.14.0
- Fix proxyCommand for plugins [#425](https://github.com/appium-userland/appium-flutter-driver/pull/425)
- Fix startNewCommandTimeout call [#426](https://github.com/appium-userland/appium-flutter-driver/pull/426)

## 1.13.1
- Fix no `waitTimeoutMilliseconds` argument case for scrollUntilVisible/scrollUntilTapable

## 1.13.0
- Add arguments in scrollUntilVisible/scrollUntilTapable
    - `waitTimeoutMilliseconds`: The timeout to try scroll up to the timeout
    - `durationMilliseconds`: The duration to do a scroll action. `timeout` in [scroll](https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/scroll.html).
    - `frequency`: The frequency to for the move events in  [scroll](https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/scroll.html).


## 1.12.0
- Support `setClipboard` and `getClipboard` by always proxying the request to the NATIVE_APP context
- Support non-`app` and non-`bundleId` nor non-`appPackage` session starts as `FLUTTER` context
- Add `installApp` to install the test target after the new session request

## 1.11.0
- Add `activateApp` support to start an app

## 1.10.0
- Add `terminateApp` support to stop the running application
    - The behavior is the same as when you call the same endpoint in NATIVE_APP context

## 1.9.1
- Improved error message when no observatory url found

## 1.9.0
- **Breaking change**
    - Revert [#306](https://github.com/appium-userland/appium-flutter-driver/pull/306) (added in v1.5.0). `scrollUntilVisible` uses `waitFor` as same as before v1.5.0.
        - Please use `scrollUntilTapable` instead since this version
 - Added `scrollUntilTapable` command to scroll with `waitForTappable` [#360](https://github.com/appium-userland/appium-flutter-driver/pull/360)

## 1.8.0

Appium `2.0.0-beta.46` and higher is needed as dependencies update in dependent Appium UIA2/XCUITest drivers

- Added `timeout` argument for scrollIntoView [#358](https://github.com/appium-userland/appium-flutter-driver/pull/358)
- Added `skipPortForward` capability [#343](https://github.com/appium-userland/appium-flutter-driver/pull/343)

## 1.7.2 (1.7.1)
- Fixed `* 1000` in `scroll` [#330](https://github.com/appium-userland/appium-flutter-driver/pull/330)

## 1.7.0
- **Breaking change**
    - Do not calculate `* 1000` internally for milliseconds arguments to set them properly as same as README/examples. [#319](https://github.com/appium-userland/appium-flutter-driver/issues/319)

## 1.6.0
- Update for newer Appium 2 beta

## 1.5.0

- Use `waitForTappable` in `scrollUntilVisible` [#306](https://github.com/appium-userland/appium-flutter-driver/pull/306)

## 1.4.0

- Added `flutter:getIsolate` to get the isolate information [#298](https://github.com/appium-userland/appium-flutter-driver/pull/298)

## 1.3.0

- Added `flutter:getVMInfo` and `flutter:setIsolateId` commands to allow a session to switch the target isolate id [#292](https://github.com/appium-userland/appium-flutter-driver/pull/292)

## 1.2.0

- Added `waitForTappable` [#289](https://github.com/appium-userland/appium-flutter-driver/pull/289)

## 1.1.2 (1.1.1)

- Fixed checking observatory URL every trial [#287](https://github.com/appium-userland/appium-flutter-driver/pull/287)

## 1.1.0

- Support processLogToGetobservatory for Flutter >= 3.0.0 [#283](https://github.com/appium-userland/appium-flutter-driver/pull/283)
