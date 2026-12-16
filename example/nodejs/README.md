# End-to-end tests

Node.js tests (`node --test`) that drive [`example/flutter_test_app`](../flutter_test_app) through
the driver with `webdriverio`. `src/scenarios.mts` holds the checks shared by every target.

| Test | Target | Environment |
|---|---|---|
| `src/mobile.test.mts` | Android emulator or iOS simulator | `FLUTTER_TEST_PLATFORM` (`android` or `ios`), `FLUTTER_TEST_APP` (the `.apk` or the simulator `.zip` from the `flutter-test-app-v*` release) |
| `src/plugin.test.mts` | Android emulator or iOS simulator, through the UiAutomator2 or XCUITest driver and the `plugin/` | `FLUTTER_TEST_PLATFORM` (`android` or `ios`), `FLUTTER_TEST_APP` (the `.apk` or the simulator `.zip`), `ANDROID_UDID`, `IOS_UDID`, `IOS_DEVICE_NAME`, `IOS_VERSION`, `FLUTTER_TEST_CAPS` (extra capabilities, as JSON); run `npm install && npm run build` in `plugin/`, `appium driver install uiautomator2` or `xcuitest` and `appium plugin install --source=local plugin`, then start Appium with `--use-plugins=flutter` |
| `src/desktop-chrome.test.mts` | Flutter web in Chrome or Edge | see `.github/workflows/desktop-chrome.yml` |
| `src/native-desktop.test.mts` | macOS and Windows desktop app | see `.github/workflows/native-desktop.yml` |

To run the mobile tests locally:

1. `npm install` in this directory and in `driver`.
2. Start an emulator or boot a simulator, and install the driver in Appium 4:
   `appium driver install --source=local /path/to/appium-flutter-driver/driver`.
3. On iOS, pass a prebuilt WebDriverAgent (`node driver/scripts/download-wda-sim.mjs --platform=iOS --kind=sim --outdir=<dir>`)
   with `FLUTTER_TEST_CAPS='{"appium:usePreinstalledWDA":true,"appium:prebuiltWDAPath":"<dir>/WebDriverAgentRunner-Runner.app"}'`.
   `IOS_UDID`, `IOS_DEVICE_NAME`, `IOS_VERSION` and `ANDROID_UDID` select the device.
4. Start `appium` and run `FLUTTER_TEST_PLATFORM=android FLUTTER_TEST_APP=<app> node --test --test-force-exit src/mobile.test.mts`.
