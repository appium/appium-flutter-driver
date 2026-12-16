# Appium Flutter Driver

[![NPM version](https://img.shields.io/npm/v/appium-flutter-driver.svg)](https://npmjs.org/package/appium-flutter-driver)
[![Downloads](https://img.shields.io/npm/dm/appium-flutter-driver.svg)](https://npmjs.org/package/appium-flutter-driver)

Appium Flutter Driver is a test automation tool for [Flutter](https://flutter.dev) apps on multiple platforms/OSes. Appium Flutter Driver is part of the [Appium](https://github.com/appium/appium) mobile test automation tool maintained by the community. Feel free to create PRs to fix issues/improve this driver.

## Flutter Driver vs Appium Flutter Driver
Even though Flutter comes with superb integration test support, [Flutter Driver](https://flutter.dev/docs/cookbook/testing/integration/introduction), it does not fit some specific use cases, such as
- Writing tests in other languages than Dart
- Running integration test for Flutter app with embedded webview or native view, or existing native app with embedded Flutter view
- Running tests on multiple devices simultaneously
- Running integration tests on device farms that offer Appium support (Please contact the availability for each vendor)

Under the hood, Appium Flutter Driver uses the [Dart VM Service Protocol](https://github.com/dart-lang/sdk/blob/master/runtime/vm/service/service.md) with extension `ext.flutter.driver`, similar to Flutter Driver, to control the Flutter app-under-test (AUT).

## Appium drivers for Flutter

Appium community currently has two drivers for Flutter environment:

- Appium Flutter driver (this driver)
    - Run Flutter commands over websocket connection against the observaory URL (calls Flutter APIs directly)
    - Base APIs are [`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html)
- [`Appium Flutter Integration Driver`](https://github.com/AppiumTestDistribution/appium-flutter-integration-driver)
    - Run a server on DartVM as part of the application under test in order to call Flutter APIs via the server
    - Base APIs are [`integration_test`](https://github.com/flutter/flutter/tree/main/packages/integration_test#integration_test)

## Appium Flutter Driver or Appium UiAutomator2/XCUITest driver

As a baseline, we recommend using [official testing tools and strategy](https://docs.flutter.dev/testing/overview) to test Flutter apps as possible in Dart.

If you'd like to test a release app, which can be released from app store as-is, Appium [UIAutomator2](https://github.com/appium/appium-uiautomator2-driver)/[XCUITest](https://github.com/appium/appium-xcuitest-driver) driver is a good choice. Since Flutter 3.19, Flutter apps can expose [`identifier` for `SemanticsProperties`](https://api.flutter.dev/flutter/semantics/SemanticsProperties/identifier.html) as `resource-id` in Android and `accessibilityIdentifier` in iOS. They should help to achieve automation against release apps with Appium [UIAutomator2](https://github.com/appium/appium-uiautomator2-driver)/[XCUITest](https://github.com/appium/appium-xcuitest-driver) as blackbox testing.

- Appium Flutter driver has three contexts to manage the application under test and the device under test. To achieve the `FLUTTER` context, the test package requires testing tools to import. The application under test cannot release as-is.
    - `FLUTTER` context sends commands to the Dart VM directly over the observatory URL. This allows you to interact with Flutter elements directly.
    - `NATIVE_APP` context is the same as the regular Appium [UIAutomator2](https://github.com/appium/appium-uiautomator2-driver)/[XCUITest](https://github.com/appium/appium-xcuitest-driver) driver
    - `WEBVIEW` context manages the WebView contents over Appium UiAutomator2/XCUITest driver
- (**Recommended** if possible) Appium [UIAutomator2](https://github.com/appium/appium-uiautomator2-driver)/[XCUITest](https://github.com/appium/appium-xcuitest-driver) driver directly must be sufficient to achieve automation if the application under test had `semanticLabel` properly. Then, the accessibility mechanism in each OS can expose elements for Appium through OS's accessibility features.
    - In addition to `semanticLabel`, Flutter 3.19+ may have [`identifier` for `SemanticsProperties`](https://api.flutter.dev/flutter/semantics/SemanticsProperties/identifier.html) (introduced by https://github.com/flutter/flutter/pull/138331). It sets `resource-id` and `accessibilityIdentifier` for Android and iOS, then UiAutomator2/XCUITest drivers might also be able to interact with these elements without Appium Flutter Driver.
        - `"appium:settings[disableIdLocatorAutocompletion]": true` or configuring `disableIdLocatorAutocompletion` via [Settings API](https://appium.io/docs/en/latest/guides/settings/) would be necessary to make `resource-id` idea work without any package name prefix like Android compose.
        - e.g. https://github.com/flutter/flutter/issues/17988#issuecomment-1867097631

## Supported platforms and versions

The minimum versions come from the dependencies listed below. The last column shows the versions that passed this project's CI on December 15, 2026.

| Target | Minimum version | Tested in CI |
| --- | --- | --- |
| Flutter SDK | No explicit minimum | 3.41.6 |
| Android | 8.0 (API 26) with [UiAutomator2](https://appium.github.io/appium-uiautomator2-driver/latest/getting-started/#system-requirements) | [Android 14 (API 34) emulator](https://github.com/appium/appium-flutter-driver/actions/runs/49674796501/job/153008441810) |
| iOS | 26.0 for full [XCUITest 13.x support](https://appium.github.io/appium-xcuitest-driver/latest/getting-started/system-requirements/#device-os-to-driver) | [iOS 26.2 simulator](https://github.com/appium/appium-flutter-driver/actions/runs/49674796501/job/153008441700) |
| Chrome on macOS, Windows, and Linux | Previous stable release (rolling) | [158.0.8127.88 on Ubuntu](https://github.com/appium/appium-flutter-driver/actions/runs/49674796756/job/153008211438) |
| ChromeDriver | 2.32.0 for W3C sessions in [`appium-chromedriver` 11.2.7](https://github.com/appium/appium-android/blob/0c18332758239a17476798125db57e74aaceb374/packages/chromedriver/lib/commands/session.ts#L9-L11) | [158.0.8127.88 on Ubuntu](https://github.com/appium/appium-flutter-driver/actions/runs/49674796756/job/153008211438) |
| Microsoft Edge on Windows | Previous stable release (rolling) | [159.0.4402.55 on Windows Server 2025](https://github.com/appium/appium-flutter-driver/actions/runs/49674796756/job/153008210843) |
| Native macOS apps | macOS 12 (Flutter 3.50) | [macOS 15.8.3](https://github.com/appium/appium-flutter-driver/actions/runs/49674796440/job/153008213282) |
| Native Windows apps | Windows 10 (Flutter 3.50) | [Windows Server 2025](https://github.com/appium/appium-flutter-driver/actions/runs/49674796440/job/153008213835) |

- **Flutter SDK** — Appium Flutter Driver has historically worked with Flutter [1.x](https://github.com/appium/appium-flutter-driver/issues/14#issuecomment-525193418), [2.x](https://github.com/appium/appium-flutter-driver/issues/687), and 3.x. For the `FLUTTER` context, [enable the Flutter driver extension](#usage-and-requirement) in a debug or profile build on mobile or a debug build on native desktop. Release builds do not support this context.
- **iOS** — XCUITest 13.x fully supports iOS 26.x and 27.x. iOS 15–18 may work but are untested with this driver version. The sample app's deployment target is iOS 15.0.
- **Web and desktop** — [Flutter 3.50](https://docs.flutter.dev/reference/supported-platforms) supports the latest two releases of Chrome and Edge, macOS 12 through 27, and Windows 10 and 11. Check the deployment requirements for your Flutter SDK version. Appium Flutter Driver does not support Firefox, Safari, or native Linux apps.
- **ChromeDriver** — The W3C minimum alone does not guarantee Flutter web compatibility. For [desktop browser sessions](#desktop-chromium-flutter-web), use a WebDriver that matches your browser version.

## Installation

This driver requires Appium 4, Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`, and npm 10 or newer. For Appium 3, use Appium Flutter Driver 4.7.0, the last release that supports it (`appium driver install --source=npm appium-flutter-driver@4.7.0`).

The driver package is ESM-only. Appium loads it as an extension automatically; programmatic Node.js consumers must use `import` or dynamic `import()` instead of `require()`.

```
appium driver install --source=npm appium-flutter-driver
```

As a local:

```
appium driver install --source local /path/to/appium-flutter-driver/driver
```

## Usage and requirement
If you are unfamiliar with running Appium tests, start with [Quickstart Intro](https://appium.io/docs/en/latest/quickstart/) first.

Your Flutter application must be compiled in `debug` or `profile` mode. The dependency must have **[`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html)** package like the below `pubspec.yaml` example with [`enableFlutterDriverExtension`](https://api.flutter.dev/flutter/flutter_driver_extension/flutter_driver_extension-library.html) configuration in the `main.dart`.

```yaml
# pubspec.yaml
dev_dependencies:
  flutter_driver:
    sdk: flutter
```

This snippet is a script written as an appium client with `webdriverio` (see the [end-to-end tests](example/nodejs) for complete examples), and assumes you have `appium` server (with `appium-flutter-driver` installed) running on the same host and default port (`4723`). For more info, see example's [README.md](https://github.com/appium/appium-flutter-driver/tree/main/example/nodejs/README.md)

> **Note**
>
> This means this driver depends on [`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html).
> In the past, the Flutter team announced replacing `flutter_driver` with `integration_test`, but according to [this ticket](https://github.com/flutter/flutter/issues/148028), this discussion is still ongoing.
> So flutter_driver would continue to be maintained for now.

Each client needs [each finder](finder) module to handle [Finders](#Finders). Appium Flutter Driver communicates with the Dart VM directory in the `FLUTTER` context.

### Native desktop apps (macOS and Windows)

To attach to a running Flutter desktop app, call `enableFlutterDriverExtension()` before `runApp()` in the test entry point and launch a debug build. Pass its Dart VM Service WebSocket URL (including the authentication token and trailing `/ws`) to Appium. Omit `browserName` and use `Mac` or `Windows` for the app's platform.

```js
const capabilities = {
  platformName: 'Mac',
  'appium:automationName': 'Flutter',
  'appium:observatoryWsUri': process.env.FLUTTER_VM_SERVICE_WS_URI,
};
```

By default, Appium connects to IPv4 or IPv6 loopback addresses (`localhost` uses `127.0.0.1`). To allow remote VM Service URLs, start Appium with `--allow-insecure=flutter:remote_vm_service`. With `--relaxed-security`, Appium also permits remote endpoints. Use `--deny-insecure=flutter:remote_vm_service` to keep a shared server restricted to loopback. Attach and reconnect each have a 30-second setup deadline.

Use the existing Flutter finders in the `FLUTTER` context. Ending the Appium session detaches from the VM and leaves the app running. App-side frame synchronization, text-entry emulation, and semantics settings persist after detach. Restore any settings your next session depends on. The test harness owns application startup and shutdown. The [command table](#commands) and [assertion table](#-supported-shortcut-commands) identify native desktop coverage. The screenshot captures the Flutter view. Diagnostics and semantics require a suitable instrumented build, and custom commands require registration in the app. OS clipboard, device orientation, browser navigation, native context switching, and mobile application lifecycle commands are outside the scope of a VM-only session.

### Desktop Chromium (Flutter web)

Windows also supports Microsoft Edge. Install Edge and a matching Microsoft Edge WebDriver on the Appium host, set `MSEDGEDRIVER_EXECUTABLE` to the absolute path of `msedgedriver.exe`, and request `platformName: 'Windows'` with `browserName: 'MicrosoftEdge'`.

For Chrome, install Chrome on the Appium host and set `CHROMEDRIVER_EXECUTABLE` to the absolute path of a [matching ChromeDriver](https://developer.chrome.com/docs/chromedriver/downloads/version-selection) before starting Appium. Serve a Flutter web test build that calls `enableFlutterDriverExtension()` before `runApp()`.

In the Flutter web test entry point, import `driverLog` from `package:flutter_driver/flutter_driver.dart` and set `driverLog = (source, message) => debugPrint('$source: $message');` before enabling the extension. Flutter 3.41’s default driver logger writes to stderr, which can prevent failed commands from publishing their reply in a browser. See the [counter entry point](example/flutter_test_app/lib/main.dart).

Appium checks the SHA-256 of ChromeDriver and Edge WebDriver before launching them. If a trusted host binary is missing from the checksum list, the server operator can opt in with `--allow-insecure=flutter:chromedriver_allow_any_executable`.

The example uses WebdriverIO and two widgets with the value keys `increment` and `count`. Use the host platform name (`Mac`, `Windows`, or `Linux`). Set `appium:headless` to `true` for headless Chrome. For parallel sessions, give each session a distinct `appium:chromedriverPort` (default 9515).

```js
import { remote } from 'webdriverio';
import { byValueKey } from 'appium-flutter-finder';

const driver = await remote({
  port: 4723,
  capabilities: {
    platformName: 'Mac',
    browserName: 'chrome',
    'wdio:enforceWebDriverClassic': true,
    'appium:automationName': 'Flutter',
  },
});
try {
  await driver.url('http://localhost:8080');
  const button = byValueKey('increment');
  await driver.execute('flutter:waitFor', button, 5000);
  await driver.elementClick(button);
  console.log(await driver.getElementText(byValueKey('count')));
} finally {
  await driver.deleteSession();
}
```

Desktop Chromium uses the same Flutter finders, command arguments, and result shapes as the mobile `FLUTTER` context. See the [command table](#commands) for platform support and the [shortcut commands](#-supported-shortcut-commands) for assertions. Browser navigation and back use Chrome history, screenshots capture the viewport, and orientation lookup reports the screen orientation. Clipboard commands use base64-encoded plaintext on a secure origin. The system clipboard can normalize line endings (for example, to CRLF on Windows). Set `appium:clipboardOrigin` to the app’s exact origin (for example, `http://127.0.0.1:8080` or `https://example.com`) to grant clipboard access to that origin in this browser session, including in headless mode. When omitted, the commands require an existing browser permission. Use `driver.execute('flutter:setClipboard', base64Text)` and `driver.execute('flutter:getClipboard')` in desktop Chromium sessions.

Use a debug build for detailed diagnostics, enable semantics in the app for `getSemanticsId`, and register a data handler for `requestData`. Chrome runs `forceGC` on the page's JavaScript heap through DevTools. For `scrollUntilVisible` and `scrollUntilTapable`, omitting `waitTimeoutMilliseconds` waits indefinitely on mobile and Chromium. The default timeout for other Chromium Flutter commands is also 10 seconds. If Flutter still has a reply pending after a timeout, reload the page before retrying.

A compiled web app has no Dart VM Service connection. `getVMServiceUrl` returns `null`. `connectObservatoryWsUrl`, `getVMInfo`, `getIsolate`, `setIsolateId`, and `clearTimeline` require the VM Service. Native app launch, installation, activation and termination, physical device rotation, and native contexts require a mobile session.

### Doctor
Since driver version 2.4.0 you can automate the validation for the most of the above requirements as well as various optional ones needed by driver extensions by running the `appium driver doctor flutter` server command.
The check runs for Android for UIAutomator2 driver and iOS for XCUITest driver.

`SKIP_ANDROID` or `SKIP_IOS` environment variable helps to skip these checks.

```
# skip Android check
SKIP_ANDROID=1 appium driver doctor flutter
# skip iOS check
SKIP_IOS=1 appium driver doctor flutter
```

### Note
- Flutter context does not support page source
    - Please use `getRenderTree` command instead
- You can send appium-xcuitest-driver/appium-uiautomator2-driver commands in `NATIVE_APP` context
- `scrollUntilVisible` command : An expectation for checking that an element, known to be present on the widget tree, is visible. Using waitFor to wait element
- `scrollUntilTapable` command : An expectation for checking an element is visible and enabled such that you can click it. Using waitTapable to wait element
- `driver.activateApp(appId)` starts the given app and attaches to the observatory URL in the `FLUTTER` context. The method may raise an exception if no observaotry URL was found. The typical case is the `appId` is already running. Then, the driver will fail to find the observatory URL.
- On iOS, Android, and native desktop, `waitTimeoutMilliseconds` covers the finder wait, scrolling gestures, and final alignment for `scrollUntilVisible` and `scrollUntilTapable`. The supported range is 0 to 2,147,483,647 ms. Omit it to keep scrolling until the item is found.
- On iOS and Android, `mobile: getClipboard` returns clipboard content as a base64 string. `mobile: setClipboard` accepts base64 content (UTF-8 for plaintext); an empty string clears the clipboard. Supported content types and device permissions depend on the native driver.
- Launch via `flutter:launchApp` or 3rd party tool (via instrument service) and attach to the Dart VM for an iOS real device (profile build)
    1. Do not set `app` nor `bundleId` to start a session without launching apps
    2. Start the app process via 3rd party tools such as [go-ios](https://github.com/danielpaulus/go-ios) to start the app process with debug mode in the middle of the new session process in 1) the above.
          - Then, the appium flutter session establish the WebSocket and proceed the session
- keyboard interaction may not work in Android because of https://github.com/flutter/flutter/issues/15415 that is caused by [`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html)

## Capabilities

### For the Appium Flutter Driver only

| Capability | Description | Example Values |
| - | - | -|
| appium:retryBackoffTime | The interval to find the observetory url from logs. (default 3000ms)|500|
| appium:maxRetryCount    | The count to find the observatory url. (default 10)          | 20|
| appium:observatoryWsUri | The URL to attach to the Dart VM. The Appium Flutter Driver finds the WebSocket URL from the device log by default. You can skip the finding the URL process by specifying this capability. Then, this driver attempt to establish a WebSocket connection against the given WebSocket URL. Note that this capability expects the URL is ready for access by outside an appium session. This flutter driver does not do port-forwarding with this capability. You may need to coordinate the port-forwarding as well. | 'ws://127.0.0.1:60992/aaaaaaaaaaa=/ws' |
| appium:isolateId | The isolate id to attach to as the initial attempt. A session can change the isolate with `flutter:setIsolateId` command. Automatic discovery selects an isolate exposing `ext.flutter.driver`. On iOS and native desktop, reconnect prefers the selected isolate and discovers another if it is gone. | `isolates/2978358234363215`, `2978358234363215` |
| appium:skipPortForward | Whether skip port forwarding from the flutter driver local to the device under test with `observatoryWsUri` capability. It helps you to manage the application under test, the observatory URL and the port forwarding configuration. The default is `true`. | true, false |
| appium:remoteAdbHost | The IP/hostname of the remote host ADB is running on. This capability only makes sense for Android platform. Providing it will implicitly override the host for the Observatory URL if the latter is determined from device logs. localhost be default | 192.168.1.20
| appium:adbPort | The port number ADB server is running on. This capability only makes sense for Android platform. 5037 by default | 9999
| appium:forwardingPort | The port number that will be used to forward the traffic from the device under test to localhost. Only applicable if `skipPortForward` is falsy. Not applicable if the test is executed on iOS Simulator. By default, it is the same as in the provided or autodetected Observatory URL. | 9999
| appium:dartVmServicePort | **Requires Flutter ≥3.10.** Pin the Dart VM service to a known port at app launch so the driver doesn't have to scrape the "Dart VM service is listening on …" line from the device log. On **iOS** the driver injects `--vm-service-port=<port>` and `--disable-service-auth-codes` into `processArguments.args`; on **Android** it appends `--ei vm-service-port <port> --ez disable-service-auth-codes true` to `optionalIntentArguments` (Flutter's Android embedding reads these as launch-intent extras). Either way the engine deterministically binds to this port with no auth-code path component. On iOS the value is also used as the fallback URL when the syslog scan exhausts without finding the Dart VM service URL (e.g. when unified-logging privacy filters drop the discovery line). Any pre-existing port flags/extras are stripped and replaced; other entries are left untouched. Does not apply when `observatoryWsUri` is also set (the latter takes precedence for connection). | 8283

### UIA2/XCUITest driver

Please check each driver's documentation
- https://github.com/appium/appium-uiautomator2-driver
- https://appium.github.io/appium-xcuitest-driver/latest/capabilities/

## Context Management

Appium Flutter Driver allows you to send [`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html) commands to the Dart VM in the `FLUTTER` context, but it does not support native Android/iOS since the Dart VM can handle in the Dart VM contents. `NATIVE_APP` context provides you to use the UIA2 driver for Android and the XCUITest driver for iOS automation. `WEBVIEW_XXXX` context helps WebView testing over the UIA2/XCUITest driver that is not available via the flutter_driver.

Thus, you need to switch proper contexts, `FLUTTER`, `NATIVE_APP` or `WEBVIEW_XXXX`, to automate a proper application target.

### Example

```js
# webdriverio
const wdio = require('webdriverio');
const assert = require('assert');
const { byValueKey } = require('appium-flutter-finder');

const osSpecificOps = process.env.APPIUM_OS === 'android' ? {
  'platformName': 'Android',
  'appium:deviceName': 'Pixel 2',
  'appium:app': __dirname +  '/../apps/app-free-debug.apk',
}: process.env.APPIUM_OS === 'ios' ? {
  'platformName': 'iOS',
  'appium:platformVersion': '12.2',
  'appium:deviceName': 'iPhone X',
  'appium:noReset': true,
  'appium:app': __dirname +  '/../apps/Runner.zip',
} : {};

const opts = {
  port: 4723,
  capabilities: {
    ...osSpecificOps,
    'appium:automationName': 'Flutter',
    'appium:retryBackoffTime': 500
  }
};

(async () => {
  const counterTextFinder = byValueKey('counter');
  const buttonFinder = byValueKey('increment');

  const driver = await wdio.remote(opts);

  if (process.env.APPIUM_OS === 'android') {
    await driver.switchContext('NATIVE_APP');
    await (await driver.$('~fab')).click();
    await driver.switchContext('FLUTTER');
  } else {
    console.log('Switching context to `NATIVE_APP` is currently only applicable to Android demo app.')
  }

  assert.strictEqual(await driver.getElementText(counterTextFinder), '0');

  await driver.elementClick(buttonFinder);
  await driver.touchAction({
    action: 'tap',
    element: { elementId: buttonFinder }
  });

  assert.strictEqual(await driver.getElementText(counterTextFinder), '2');

  driver.deleteSession();
})();
```

Please check [example](example) in this repository for more languages.

## Several ways to start an application

You have a couple of methods to start the application under test by establishing the Dart VM connection as below:

1. Start with `app` in the capabilities
    1. The most standard method. You may need to start a new session with `app` capability. Then, appium-flutter-driver will start the app, and establish a connection with the Dart VM immediately.
2. Start with `activate_app`: for users who want to start the application under test in the middle of a session
    1. Start a session without `app` capability
    2. Install the application under test via `driver.install_app` or `mobile:installApp` command
    3. Activate the app via `driver.activate_app` or `mobile:activateApp` command
        - Then, appium-flutter-driver establish a connection with the Dart VM
3. Launch the app outside the driver: for users who want to manage the application under test by yourselves
    1. Start a session without `app` capability
    2. Install the application under test via `driver.install_app` or `mobile:installApp` command etc
    3. Calls `flutter:connectObservatoryWsUrl` command to keep finding an observatory URL to the Dart VM
    4. (at the same time) Launch the application under test via outside the appium-flutter-driver
        - e.g. Launch an iOS process via [ios-go](https://github.com/danielpaulus/go-ios), [iproxy](https://github.com/libimobiledevice/libusbmuxd#iproxy) or [tidevice](https://github.com/alibaba/taobao-iphone-device)
    5. Once `flutter:connectObservatoryWsUrl` identify the observatory URL, the command will establish a connection to the Dart VM
4. Launch the app with `flutter:launchApp` for iOS and attach to the Dart VM: for users whom application under test do not print the observatory url via regular launch/activate app method
    1. Start a session without `app` capability
    2. Install the application under test via `driver.install_app` or `mobile:installApp` command etc
    3. Calls `flutter:launchApp` command to start an iOS app via instrument service
        - `driver.execute_script 'flutter:launchApp', 'com.example.bundleId', {arguments: ['arg1'], environment: {ENV1: 'env'}}` is example usage
        - This launching method is the same as the above 3rd party method, but does the same thing only via the appium flutter driver.

Please make sure the target app process stops before starting the target app with the above.

## Changelog

- [appium-flutter-driver](driver/CHANGELOG.md)
- [each finder](finder)


## Commands for NATIVE_APP/WEBVIEW context

Please check each driver's documentation
- https://github.com/appium/appium-uiautomator2-driver
- https://appium.github.io/appium-xcuitest-driver/latest

## Commands for FLUTTER context

Legend:

| Icon | Description |
| - | - |
| :white_check_mark: | integrated to CI |
| :ok: | manual tested without CI |
| :warning: | available without manual tested |
| :x: | unavailable |

### Finders

These finders are available on Android, iOS, Desktop Chromium, and native macOS and Windows.

| Flutter Driver API | Status | WebDriver example |
| - | - | - |
| [ancestor](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/ancestor.html) | :ok: |  |
| [bySemanticsLabel](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/bySemanticsLabel.html) | :ok: |  |
| [byTooltip](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/byTooltip.html) | :ok: | `byTooltip('Increment')` |
| [byType](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/byType.html) | :ok: | `byType('TextField')` |
| [byValueKey](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/byValueKey.html) | :ok: | [`byValueKey('counter')`](https://github.com/appium/appium-flutter-driver/blob/5df7386b59bb99008cb4cff262552c7259bb2af2/example/src/index.js#L30) |
| [descendant](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/descendant.html) | :ok: |  |
| [pageBack](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/pageBack.html) | :ok: | `pageBack()` |
| [text](https://api.flutter.dev/flutter/flutter_driver/CommonFinders/text.html) | :ok: | `byText('foo')` |

### Commands

✅ = supported. ❌ = unsupported. **Desktop Chromium** means Google Chrome on macOS, Windows, and Linux, and Microsoft Edge on Windows.

The below _WebDriver example_ is by webdriverio.
`flutter:` prefix commands are [`mobile:` command in appium for Android and iOS](https://appium.io/docs/en/latest/guides/execute-methods/).
Please replace them properly with your client.

<table>
  <thead>
    <tr><th rowspan="2">Flutter API / command</th><th colspan="5">Platform</th><th rowspan="2">WebDriver example (JavaScript, WebdriverIO)</th><th rowspan="2">Scope</th></tr>
    <tr><th>Android</th><th>iOS</th><th>Desktop Chromium (web)</th><th>macOS (native)</th><th>Windows (native)</th></tr>
  </thead>
  <tbody>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/FlutterDriver.connectedTo.html">FlutterDriver.connectedTo</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><a href="https://github.com/appium/appium-flutter-driver/blob/5df7386b59bb99008cb4cff262552c7259bb2af2/example/src/index.js#L33"><code>wdio.remote(opts)</code></a></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/checkHealth.html">checkHealth</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:checkHealth')</code></td><td>Session</td></tr>
    <tr><td>clearTextbox</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.elementClear(find.byType('TextField'))</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/clearTimeline.html">clearTimeline</a></td><td>✅</td><td>✅</td><td>❌</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:clearTimeline')</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/enterText.html">enterText</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.elementSendKeys(find.byType('TextField'), 'I can enter text')</code> (no focus required) <br> <code>driver.elementClick(find.byType('TextField')); driver.execute('flutter:enterText', 'I can enter text')</code> (focus required by tap/click first)</td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/forceGC.html">forceGC</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:forceGC')</code>. On native desktop the VM attempts garbage collection and may skip it.</td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getBottomLeft.html">getBottomLeft</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getBottomLeft', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getBottomRight.html">getBottomRight</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getBottomRight', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getCenter.html">getCenter</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getCenter', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getRenderObjectDiagnostics.html">getRenderObjectDiagnostics</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getRenderObjectDiagnostics', counterTextFinder, { includeProperties: true, subtreeDepth: 2 })</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getWidgetDiagnostics.html">getWidgetDiagnostics</a> (v2.8.0+)</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getWidgetDiagnostics', counterTextFinder, { includeProperties: true, subtreeDepth: 2 })</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getLayerTree.html">getLayerTree</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getLayerTree')</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getRenderTree.html">getRenderTree</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getRenderTree')</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getSemanticsId.html">getSemanticsId</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getSemanticsId', counterTextFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getText.html">getText</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><a href="https://github.com/appium/appium-flutter-driver/blob/5df7386b59bb99008cb4cff262552c7259bb2af2/example/src/index.js#L44"><code>driver.getElementText(counterTextFinder)</code></a></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getTopLeft.html">getTopLeft</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getTopLeft', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getTopRight.html">getTopRight</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getTopRight', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/getVmFlags.html">getVmFlags</a></td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/requestData.html">requestData</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:requestData', json.dumps({"deepLink": "myapp://item/id1"}))</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/runUnsynchronized.html">runUnsynchronized</a></td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/SetFrameSync-class.html">setFrameSync</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:setFrameSync', bool , durationMilliseconds)</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/screenshot.html">screenshot</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.takeScreenshot()</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/screenshot.html">screenshot</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.saveScreenshot('a.png')</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/scroll.html">scroll</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:scroll', find.byType('ListView'), {dx: 50, dy: -100, durationMilliseconds: 200, frequency: 30})</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/scrollIntoView.html">scrollIntoView</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:scrollIntoView', find.byType('TextField'), {alignment: 0.1})</code> <br> <code>driver.execute('flutter:scrollIntoView', find.byType('TextField'), {alignment: 0.1, timeout: 30000})</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/scrollUntilVisible.html">scrollUntilVisible</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:scrollUntilVisible', find.byType('ListView'), {item:find.byType('TextField'), dxScroll: 90, dyScroll: -400});</code>, <code>driver.execute('flutter:scrollUntilVisible', find.byType('ListView'), {item:find.byType('TextField'), dxScroll: 90, dyScroll: -400, waitTimeoutMilliseconds: 20000});</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/scrollUntilVisible.html">scrollUntilTapable</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:scrollUntilTapable', find.byType('ListView'), {item:find.byType('TextField'), dxScroll: 90, dyScroll: -400});</code>, <code>driver.execute('flutter:scrollUntilTapable', find.byType('ListView'), {item:find.byType('TextField'), dxScroll: 90, dyScroll: -400, waitTimeoutMilliseconds: 20000});</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/sendTextInputAction.html">sendTextInputAction</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:sendTextInputAction', 'done')</code> (requires Flutter ≥3.19; see <a href="https://api.flutter.dev/flutter/flutter_driver/TextInputAction.html"><code>TextInputAction</code></a> for valid values)</td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/setSemantics.html">setSemantics</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:setSemantics', true)</code> returns whether the semantics state changed</td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/setTextEntryEmulation.html">setTextEntryEmulation</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:setTextEntryEmulation', false)</code></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/startTracing.html">startTracing</a></td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/stopTracingAndDownloadTimeline.html">stopTracingAndDownloadTimeline</a></td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/tap.html">tap</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><a href="https://github.com/appium/appium-flutter-driver/blob/5df7386b59bb99008cb4cff262552c7259bb2af2/example/src/index.js#L46"><code>driver.elementClick(buttonFinder)</code></a></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/tap.html">tap</a></td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td><a href="https://github.com/appium/appium-flutter-driver/blob/5df7386b59bb99008cb4cff262552c7259bb2af2/example/src/index.js#L47"><code>driver.touchAction({action: 'tap', element: {elementId: buttonFinder}})</code></a> (legacy API; use <code>elementClick</code> with Appium 3 or newer)</td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/tap.html">tap</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><a href="https://github.com/appium/appium-flutter-driver/blob/5df7386b59bb99008cb4cff262552c7259bb2af2/example/src/index.js#L47"><code>driver.execute('flutter:clickElement', buttonFinder, {timeout:5000})</code></a></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/traceAction.html">traceAction</a></td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitFor.html">waitFor</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitFor', buttonFinder, 100)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitForAbsent.html">waitForAbsent</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitForAbsent', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitForTappable.html">waitForTappable</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitForTappable', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><code>checkCondition</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:checkCondition', 'waitFor', buttonFinder, 5000)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitUntilNoTransientCallbacks.html">waitUntilNoTransientCallbacks</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitUntilNoTransientCallbacks', 5000)</code></td><td>Session</td></tr>
    <tr><td><code>getVMInfo</code></td><td>✅</td><td>✅</td><td>❌</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getVMInfo')</code></td><td>System</td></tr>
    <tr><td><code>getVMServiceUrl</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getVMServiceUrl')</code> — the connected Dart VM Service URL (<code>ws://host:port/[auth-code]/ws</code>) or <code>null</code> (returns <code>null</code> on Chromium)</td><td>System</td></tr>
    <tr><td><code>setIsolateId</code></td><td>✅</td><td>✅</td><td>❌</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:setIsolateId', 'isolates/2978358234363215')</code></td><td>System</td></tr>
    <tr><td><code>getIsolate</code></td><td>✅</td><td>✅</td><td>❌</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getIsolate', 'isolates/2978358234363215')</code> or <code>driver.execute('flutter:getIsolate')</code></td><td>System</td></tr>
    <tr><td><code>longTap</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:longTap', find.byValueKey('increment'), {durationMilliseconds: 10000, frequency: 30})</code></td><td>Widget</td></tr>
    <tr><td><code>waitForFirstFrame</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitForFirstFrame')</code></td><td>Widget</td></tr>
    <tr><td><code>connectObservatoryWsUrl</code></td><td>✅</td><td>✅</td><td>❌</td><td>✅</td><td>✅</td><td>(Ruby) <code>driver.execute_script 'flutter:connectObservatoryWsUrl'</code></td><td>Flutter Driver</td></tr>
    <tr><td><code>launchApp</code></td><td>❌</td><td>✅</td><td>❌</td><td>❌</td><td>❌</td><td>(Ruby) <code>driver.execute_script 'flutter:launchApp', 'bundleId', {arguments: ['arg1'], environment: {ENV1: 'env'}}</code> (physical iOS devices)</td><td>Flutter Driver</td></tr>
    <tr><td>customCommandExtension</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:customCommandExtension', {command: 'getTextWithCommandExtension', args: {findBy: counterTextFinder}})</code></td><td>Command Extension</td></tr>
    <tr><td>dragAndDropWithCommandExtension</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>(Python) <code>driver.execute_script('flutter:dragAndDropWithCommandExtension', payload)</code></td><td>Command Extension</td></tr>
    <tr><td>getOffset</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getOffset', buttonFinder, {offsetType: 'center'})</code></td><td>Widget</td></tr>
    <tr><td>waitForCondition</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitForCondition', 'NoTransientCallbacksCondition')</code></td><td>Session</td></tr>
    <tr><td>getTextWithCommandExtension</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getTextWithCommandExtension', {findBy: counterTextFinder})</code></td><td>Command Extension</td></tr>
    <tr><td><code>flutter:getClipboard</code></td><td>❌</td><td>❌</td><td>✅</td><td>❌</td><td>❌</td><td><code>driver.execute('flutter:getClipboard')</code> returns base64-encoded plaintext</td><td>Session</td></tr>
    <tr><td><code>flutter:setClipboard</code></td><td>❌</td><td>❌</td><td>✅</td><td>❌</td><td>❌</td><td><code>driver.execute('flutter:setClipboard', base64Text)</code></td><td>Session</td></tr>
  </tbody>
</table>

# Flutter Visibility Assertions for Appium

This module extends the `appium-flutter-driver` with custom visibility-related commands using `driver.execute()`.

## ✅ Supported Shortcut Commands

<table>
  <thead>
    <tr><th rowspan="2">Command</th><th colspan="5">Platform</th><th rowspan="2">Example usage</th><th rowspan="2">Scope</th></tr>
    <tr><th>Android</th><th>iOS</th><th>Desktop Chromium (web)</th><th>macOS (native)</th><th>Windows (native)</th></tr>
  </thead>
  <tbody>
    <tr><td><code>assertVisible</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:assertVisible', { key: 'myKey' })</code><br><code>driver.execute('flutter:assertVisible', { text: 'Login' })</code></td><td>Widget</td></tr>
    <tr><td><code>assertNotVisible</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:assertNotVisible', { key: 'hiddenWidget' })</code></td><td>Widget</td></tr>
    <tr><td><code>assertTappable</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:assertTappable', { label: 'Submit' })</code></td><td>Widget</td></tr>
  </tbody>
</table>

## 🔍 Input Formats

Each assertion supports the following input formats:

- `{ key: 'valueKey' }`
- `{ text: 'Text on widget' }`
- `{ label: 'Tooltip text' }`

These map to Flutter finders:
- `byValueKey`
- `byText`
- `byTooltip`

## 📦 Integration

These commands are typically invoked using a client helper method like:

```ts
// TypeScript
await assertVisible(driver, { key: 'submit_button' });
```

Or as a flutter command.

```ruby
# ruby
driver.execute_script 'flutter:assertVisible', {text: 'Tap me!'}, 10000

# This is equivalent to
text_finder = by_text 'Tap me!'
driver.execute_script 'flutter:assertVisible', text_finder, 10000
# or
driver.execute_script 'flutter:waitFor', text_finder, 10000
```

**NOTE**
>`flutter:launchApp` launches an app via instrument service. `mobile:activateApp` and `driver.activate_app` are via XCTest API. They are a bit different.

## Boolean Checks (`flutter:checkCondition`)

Use `flutter:checkCondition` to check `waitFor`, `waitForAbsent`, or `waitForTappable` and get a boolean result (`true` on success, `false` on condition timeout) while letting other errors propagate. The timeout argument is optional and defaults to `5000` ms:

```js
// JavaScript (WebdriverIO)
const visible = await driver.execute('flutter:checkCondition', 'waitFor', buttonFinder, 5000);
const absent = await driver.execute('flutter:checkCondition', 'waitForAbsent', loadingFinder, 5000);
const tappable = await driver.execute('flutter:checkCondition', 'waitForTappable', buttonFinder, 5000);
```


### `isolate` handling
#### Change the flutter engine attach to

1. Get available isolate ids
    - `id` key in the value of `isolates` by `flutter:getVMInfo`
2. Set the id via `setIsolateId`

```ruby
# ruby
info = driver.execute_script 'flutter:getVMInfo'
# Change the target engine to "info['isolates'][0]['id']"
driver.execute_script 'flutter:setIsolateId', info['isolates'][0]['id']
```

#### Check current isolate, or a particular isolate

1. Get available isolates
    - `driver.execute('flutter:getVMInfo').isolates` (JS)
2. Get a particular isolate or current isolate
    - Current isolate: `driver.execute('flutter:getIsolate')` (JS)
    - Particular isolate: `driver.execute('flutter:getIsolate', 'isolates/2978358234363215')` (JS)

## Commands across contexts

These Appium commands can work across context

- `deleteSession`
- `setContext`
- `getCurrentContext`
- `getContexts`
- `activateApp('appId')`/`mobile:activateApp`
    - `mobile:activateApp` has `skipAttachObservatoryUrl` key to not try to attach to an observatory url. e.g. `driver.execute_script 'mobile:activateApp', {skipAttachObservatoryUrl: true, appId: 'com.android.chrome'}`
- `mobile:launchApp` (iOS)
    - Relaunches the app with `arguments`/`environment` via XCUITest, then attaches to the observatory url (`skipAttachObservatoryUrl` is honored as well). Use it instead of `activateApp` when the app needs launch arguments again, e.g. with `appium:dartVmServicePort`: `driver.execute_script 'mobile:launchApp', {bundleId: 'com.example.bundleId', arguments: ['--vm-service-port=8283', '--disable-service-auth-codes']}`
- `terminateApp('appId')`/`mobile:terminateApp`
- `installApp(appPath, options)`
- `getClipboard`
- `setClipboard`

## Command Extension (Flutter Driver)

This is a command extension for Flutter Driver, utilizing the [CommandExtension-class](https://api.flutter.dev/flutter/flutter_driver_extension/CommandExtension-class.html) within `ext.flutter.driver`

Available commands:

- `dragAndDropWithCommandExtension` – performs a drag-and-drop action on the screen by specifying the start and end coordinates and the action duration.
- `getTextWithCommandExtension` - get text data from Text widget that contains TextSpan widgets.

### How to use

Copy the sample dart files to the `lib` folder of your project. Please note that you don't need to copy all files, just copy the file matched with the command you need.
- dragAndDropWithCommandExtension: [drag_commands.dart](./example/dart/drag_commands.dart)
- getTextWithCommandExtension: [get_text_command.dart](./example/dart/get_text_command.dart)

The entry point must include the `List<CommandExtension>?` commands argument in either `main.dart` or `test_main.dart` to properly handle the command extension.


```dart
import 'drag_commands.dart';
import 'get_text_command.dart';

void main() {
  enableFlutterDriverExtension(
      commands: [DragCommandExtension(), GetTextCommandExtension()]);
  runApp(const MyApp());
}
```

On Android, iOS, desktop Chromium, and native macOS and Windows apps, use `flutter:customCommandExtension` to call any command registered by the app.
Pass the extension's `commandKind` as `command` and its serialized parameters in the optional `args` object.
The top-level `command` selects the extension even if `args` contains a `command` field.
The call returns the extension's response and raises a WebDriver error if Flutter reports a command failure.

```python
result = driver.execute_script("flutter:customCommandExtension", {
    "command": "getTextWithCommandExtension",
    "args": {"findBy": finder.by_value_key("amount")},
})
```

#### Simple examples in Python

```python
# Extended commands: flutter:dragAndDropWithCommandExtension
coord_item_1 = driver.execute_script("flutter:getCenter", item_1)
coord_item_2 = driver.execute_script("flutter:getCenter", item_2)
start_x = coord_item_1["dx"]
start_y = coord_item_1["dy"]
end_y = coord_item_2["dy"]

payload = {
    "startX": start_x,
    "startY": start_y,
    "endX": "0",
    "endY": end_y,
    "duration": "15000" # minimum 15000ms needed to drag n drop
}

driver.execute_script("flutter:dragAndDropWithCommandExtension", payload)

# Extended commands: flutter:getTextWithCommandExtension
text_finder = finder.by_value_key('amount')
get_text_payload = {
    'findBy': text_finder,
}
result = driver.execute_script('flutter:getTextWithCommandExtension', payload)
print(result)
```

#### Simple examples in nodejs

```typescript
// Extended commands: flutter:dragAndDropWithCommandExtension
const payload = {
  "startX": "100",
  "startY": "100",
  "endX": "100",
  "endY": "600",
  "duration": "15000"
}
const result = await driver.execute("flutter:dragAndDropWithCommandExtension", payload);
console.log(JSON.stringify(result));

// Extended commands: flutter:getTextWithCommandExtension
import {byValueKey} from "appium-flutter-finder";
const payload = {
    'findBy': byValueKey('amount'),
  };
const getTextResult = await driver.execute('flutter:getTextWithCommandExtension', payload);
console.log(JSON.stringify(getTextResult));

```

For debugging or testing in other programming languages, you can use the APK available in this [repository](https://github.com/Alpaca00/command-driven-list) or build an IPA.


## Troubleshooting

- Input texts https://github.com/appium/appium-flutter-driver/issues/417
- Looks hanging in `click` https://github.com/appium/appium-flutter-driver/issues/181#issuecomment-1323684510
    - `flutter:setFrameSync` may help
- `flutter:waitFor` would help to handle "an element does not exist/is not enabled" behavior. [example issue](https://github.com/appium/appium-flutter-driver/issues/693)
- Appium Inspector does not work with FLUTTER context
- `enableFlutterDriverExtension()` must be called before calling `WidgetsFlutterBinding.ensureInitialized` to avoid `Binding is already initialized to WidgetsFlutterBinding` error which could cause `"ext.flutter.driver" is not found in "extensionRPCs"` error. [issue](https://github.com/appium/appium-flutter-driver/issues/756)

## TODO?

- [ ] switching context between Flutter and [AndroidView](https://api.flutter.dev/flutter/widgets/AndroidView-class.html)
- [ ] switching context between Flutter and [UiKitView](https://api.flutter.dev/flutter/widgets/UiKitView-class.html)
- [ ] Web: `FLUTTER_WEB` context?
- [ ] macOS: with https://github.com/appium/appium-mac2-driver
- [ ] Windws?
- [ ] Linux?

## Release appium-flutter-driver

Changes to the driver on `main` trigger `release.yml`. After approval of the
`Release` environment, the workflow builds and lints the driver, runs
semantic-release to bump the version, and publishes a bundled package to npm.
You can also run **Release** manually on `main`.

Use Conventional Commits for the commits merged into `main`. For example,
`fix(driver): ...` and `chore(driver): ...` produce a patch, `feat(driver): ...`
produces a minor, and a `BREAKING CHANGE:` footer or a `!` after the type or scope
produces a major. The highest applicable bump since the last driver tag wins.
Only commits touching `driver/`, the root README, or the root LICENSE contribute
to the version and release notes.

For a release, semantic-release updates the package version and
changelog, creates the `vX.Y.Z` tag, and publishes to npm and GitHub. A run
with no releasable changes finishes without publishing.

### Java implementation

- https://github.com/appium/appium-flutter-driver/tree/main/finder/kotlin via jitpack
- https://github.com/ashwithpoojary98/javaflutterfinder
- https://github.com/5v1988/appium-flutter-client
