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

On mobile and native desktop, Appium Flutter Driver sends commands to the `ext.flutter.driver` extension over the [Dart VM Service Protocol](https://github.com/dart-lang/sdk/blob/main/runtime/vm/service/service.md). On the web, it calls the Flutter driver extension through WebDriver.

## Appium drivers for Flutter

Appium community currently has two drivers for Flutter environment:

- Appium Flutter driver (this driver)
    - Sends commands directly to the Flutter driver extension in the app.
    - Base APIs are [`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html)
- [`Appium Flutter Integration Driver`](https://github.com/AppiumTestDistribution/appium-flutter-integration-driver)
    - Runs a server inside the app to handle test commands.
    - Base APIs are [`integration_test`](https://github.com/flutter/flutter/tree/main/packages/integration_test#integration_test)

## Appium Flutter Driver or Appium UiAutomator2/XCUITest driver

For tests written in Dart, start with [Flutter's testing tools](https://docs.flutter.dev/testing/overview). Use Appium Flutter Driver for direct access to Flutter widgets and for [switching between Flutter, native controls, and WebViews](#context-management).

For release builds, use [UiAutomator2](https://github.com/appium/appium-uiautomator2-driver) on Android or [XCUITest](https://github.com/appium/appium-xcuitest-driver) on iOS. These drivers can locate widgets exposed through accessibility labels. Since [Flutter 3.19](https://github.com/flutter/flutter/pull/138331), [`SemanticsProperties.identifier`](https://api.flutter.dev/flutter/semantics/SemanticsProperties/identifier.html) also exposes a `resource-id` on Android and an `accessibilityIdentifier` on iOS.

For [Android identifiers without an app package prefix](https://github.com/flutter/flutter/issues/17988#issuecomment-1867097631), set `"appium:settings[disableIdLocatorAutocompletion]": true` or enable `disableIdLocatorAutocompletion` through the [Settings API](https://appium.io/docs/en/latest/guides/settings/).

## Supported platforms and versions

Build the app under test with **Flutter 3.10.0 or later**. Flutter 3.10.0 bundles **Dart 3.0.0**. Individual commands can require a newer SDK.

| Target | Minimum version |
| --- | --- |
| Flutter SDK | 3.10.0 |
| Dart SDK | 3.0.0 (bundled with Flutter) |
| Android | 8.0 (API 26) with [UiAutomator2](https://appium.github.io/appium-uiautomator2-driver/latest/getting-started/#system-requirements) |
| iOS | 26.0 for full [XCUITest 13.x support](https://appium.github.io/appium-xcuitest-driver/latest/getting-started/system-requirements/#device-os-to-driver) |
| Chrome on macOS, Windows, and Linux | Previous stable release (rolling) |
| ChromeDriver | 2.32.0 for W3C sessions in [`appium-chromedriver` 11.2.7](https://github.com/appium/appium-android/blob/0c18332758239a17476798125db57e74aaceb374/packages/chromedriver/lib/commands/session.ts#L9-L11) |
| Microsoft Edge on Windows | Previous stable release (rolling) |
| Native macOS apps | macOS 12 (Flutter 3.50) |
| Native Windows apps | Windows 10 (Flutter 3.50) |

- **Flutter commands** — `flutter:sendTextInputAction` requires Flutter 3.19 or later. See the [command table](#commands) for platform support.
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

For the `FLUTTER` context, use a debug or profile build on mobile and a debug build on native desktop. Release builds do not expose the Flutter driver extension.

Add [`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html) to the app's `pubspec.yaml` as a development dependency.

```yaml
dev_dependencies:
  flutter_driver:
    sdk: flutter
```

In the test entry point, call [`enableFlutterDriverExtension()`](https://api.flutter.dev/flutter/flutter_driver_extension/enableFlutterDriverExtension.html) before `runApp()`. For Flutter web, also configure [the browser logger](#desktop-chromium-flutter-web).

```dart
import 'package:flutter/material.dart';
import 'package:flutter_driver/driver_extension.dart';
import 'main.dart' show MyApp;

void main() {
  enableFlutterDriverExtension();
  runApp(MyApp());
}
```

Replace `MyApp` with your root widget. Use the [finder library for your client](finder) to locate [Flutter widgets](#finders). See the [WebdriverIO examples](example/nodejs) for complete tests.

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

A compiled web app has no Dart VM Service connection. `getVMServiceUrl` always returns `null` on Chromium. On VM-backed sessions, the driver and plugin expose a cached endpoint for external clients. The URL does not guarantee that the socket is open. The driver keeps the last successful URL during automatic retries and after they run out. If the endpoint stops responding, use `flutter:connectObservatoryWsUrl` or relaunch the app. A failed explicit reconnect clears the driver's URL unless the previous connection still works. Native desktop sessions keep the old socket until the replacement is ready. `connectObservatoryWsUrl`, `getVMInfo`, `getIsolate`, `setIsolateId`, and `clearTimeline` require the VM Service. Native app launch, installation, activation and termination, physical device rotation, and native contexts require a mobile session.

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
- `driver.activateApp(appId)` activates the app and reconnects to the Dart VM Service. If the app is already running, it may not emit a new VM Service URL.
- On iOS, Android, and native desktop, `waitTimeoutMilliseconds` covers the finder wait, scrolling gestures, and final alignment for `scrollUntilVisible` and `scrollUntilTapable`. The supported range is 0 to 2,147,483,647 ms. Omit it to keep scrolling until the item is found.
- On iOS and Android, `mobile: getClipboard` returns clipboard content as a base64 string. `mobile: setClipboard` accepts base64 content (UTF-8 for plaintext); an empty string clears the clipboard. Supported content types and device permissions depend on the native driver.
- For profile builds on real iOS devices, see [how to launch the app and connect to the Dart VM Service](#several-ways-to-start-an-application).
- keyboard interaction may not work in Android because of https://github.com/flutter/flutter/issues/15415 that is caused by [`flutter_driver`](https://api.flutter.dev/flutter/flutter_driver/flutter_driver-library.html)

## Capabilities

### For the Appium Flutter Driver only

| Capability | Description | Example Values |
| - | - | -|
| appium:retryBackoffTime | Interval in milliseconds between checks for the Dart VM Service URL in device logs. Defaults to 3000. | 500 |
| appium:maxRetryCount | Maximum number of checks for the Dart VM Service URL. Defaults to 10. | 20 |
| appium:observatoryWsUri | Connect directly to this Dart VM Service WebSocket URL. Include the authentication token, if present, and the trailing `/ws`. This URL takes precedence over log discovery and `dartVmServicePort` when connecting. | `ws://127.0.0.1:60992/aaaaaaaaaaa=/ws` |
| appium:isolateId | The isolate id to attach to as the initial attempt. A session can change the isolate with `flutter:setIsolateId` command. Automatic discovery selects an isolate exposing `ext.flutter.driver`. On iOS and native desktop, reconnect prefers the selected isolate and discovers another if it is gone. | `isolates/2978358234363215`, `2978358234363215` |
| appium:skipPortForward | Skip port forwarding when you supply `observatoryWsUri`. Defaults to `true`. Set to `false` to let the driver forward the port on Android or a real iOS device. | true, false |
| appium:remoteAdbHost | Android only. Host running the ADB server. Replaces the host in the Dart VM Service URL discovered from logcat. Defaults to localhost. | 192.168.1.20 |
| appium:adbPort | The port number ADB server is running on. This capability only makes sense for Android platform. 5037 by default | 9999
| appium:forwardingPort | Local port for forwarding the Dart VM Service connection on Android or a real iOS device. Defaults to the remote port. | 9999 |
| appium:dartVmServicePort | Pin the Dart VM Service port at launch and disable service authentication codes. On iOS the driver passes `--vm-service-port=<port>` and `--disable-service-auth-codes` in `processArguments.args`, then polls the port directly. On Android it adds `--ei vm-service-port <port> --ez disable-service-auth-codes true` to `optionalIntentArguments` and reads the URL from logcat. | 8283 |

### UIA2/XCUITest driver

Please check each driver's documentation
- https://github.com/appium/appium-uiautomator2-driver
- https://appium.github.io/appium-xcuitest-driver/latest/capabilities/

## Context Management

On mobile, use `FLUTTER` for Flutter widgets, `NATIVE_APP` for native controls, and `WEBVIEW_XXXX` for embedded web content. UiAutomator2 on Android and XCUITest on iOS handle the native and WebView contexts.

### Example

This WebdriverIO example uses the [counter app](example/flutter_test_app) and the [mobile test environment variables](example/nodejs). Set `FLUTTER_TEST_PLATFORM` to `android` or `ios` and `FLUTTER_TEST_APP` to the app path on the Appium host.

```js
import assert from 'node:assert/strict';
import {remote} from 'webdriverio';
import {byValueKey} from 'appium-flutter-finder';

const android = process.env.FLUTTER_TEST_PLATFORM === 'android';
const driver = await remote({
  port: 4723,
  capabilities: {
    platformName: android ? 'Android' : 'iOS',
    'appium:automationName': 'Flutter',
    'appium:app': process.env.FLUTTER_TEST_APP,
    'appium:udid': android ? process.env.ANDROID_UDID : process.env.IOS_UDID,
  },
});

try {
  const button = byValueKey('increment');
  await driver.execute('flutter:waitFor', button, 30000);
  await driver.elementClick(button);
  await driver.switchContext('NATIVE_APP');
  await driver.getPageSource();
  await driver.switchContext('FLUTTER');
  assert.equal(await driver.getElementText(byValueKey('count')), '1');
} finally {
  await driver.deleteSession();
}
```

See [example](example) for other languages.

## Several ways to start an application

On Android and iOS, choose how to launch the app and connect to its Dart VM Service.

1. **Launch at session creation.** Set `appium:app` to the app package. The driver launches the app and connects automatically.
2. **Activate during a session.** Start without `appium:app`, `appium:appPackage`, or `appium:bundleId`. Install the app if needed, then call `driver.activate_app` or `mobile:activateApp`.
3. **Launch externally.** Start a session without launching the app. Call `flutter:connectObservatoryWsUrl` and launch the app from another process while the driver waits for the Dart VM Service URL. For example, use [go-ios](https://github.com/danielpaulus/go-ios) on iOS.
4. **Launch through DVT on a real iOS device.** This needs a RemoteXPC tunnel (`sudo appium driver run xcuitest tunnel-creation`). Start a session without launching the app and install it if needed. If a regular launch does not emit a Dart VM Service URL, try `driver.execute_script 'flutter:launchApp', 'com.example.bundleId', {arguments: ['arg1'], environment: {ENV1: 'env'}}`.

When relying on a fresh VM Service announcement, stop the app before launching it again.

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

For taps, use `elementClick` or `flutter:clickElement`. For a long press, `driver.execute('flutter:longTap', finder)` defaults to 1000 ms at 60 Hz.
To preserve the old `performTouch` long press without a wait action, pass `{durationMilliseconds: 10000, frequency: 30}` after the finder.
Pass encoded finder strings or W3C element references to commands that take an element ID.
The driver no longer accepts JSONWP `{ELEMENT: ...}` references or character arrays for `elementSendKeys`. Pass the text as a single string.

`elementClick`, `getElementText`, `elementSendKeys` and `elementClear` wait until Flutter finds the widget. On iOS, Android and native desktop that wait has no time limit, so a finder that matches nothing never returns. On desktop Chromium it ends after the default 10 seconds. Set the W3C implicit wait timeout in the `FLUTTER` context to choose the limit on every platform, for example `driver.setTimeout({implicit: 5000})`. The command then fails with a `timeout` error once that time is over, and the session stays usable. An implicit wait of `0`, the default, keeps the waits described above.

With an implicit wait:

- A click first waits until the widget is tappable and only then taps. If that first wait times out, nothing is tapped later. Each of the two steps gets the full implicit wait, so a click can take up to twice as long. If an animation starts or the widget gets covered between the two steps, the tap can time out and still land later.
- The time also covers running animations. With frame sync on, the default, Flutter waits until no animation is running, even if the widget is already on screen. An animation that runs longer than the implicit wait makes the command fail with `timeout`. Call `flutter:setFrameSync` with `false` to stop waiting for animations.
- An app that does not answer, for example because it is paused, gets 10 seconds more than the implicit wait in each step on iOS, Android and native desktop. Then the command fails. On desktop Chromium the 10 extra seconds only cover an app that is still starting. Once it has started, a step gets the implicit wait plus half a second for the answer. The step that enters the text keeps the 10 extra seconds there.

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
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/tap.html">tap</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><a href="https://github.com/appium/appium-flutter-driver/blob/5df7386b59bb99008cb4cff262552c7259bb2af2/example/src/index.js#L47"><code>driver.execute('flutter:clickElement', buttonFinder, {timeout:5000})</code></a></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/traceAction.html">traceAction</a></td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td>❌</td><td></td><td>Session</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitFor.html">waitFor</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitFor', buttonFinder, 100)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitForAbsent.html">waitForAbsent</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitForAbsent', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitForTappable.html">waitForTappable</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitForTappable', buttonFinder)</code></td><td>Widget</td></tr>
    <tr><td><code>checkCondition</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:checkCondition', 'waitFor', buttonFinder, 5000)</code></td><td>Widget</td></tr>
    <tr><td><a href="https://api.flutter.dev/flutter/flutter_driver/FlutterDriver/waitUntilNoTransientCallbacks.html">waitUntilNoTransientCallbacks</a></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:waitUntilNoTransientCallbacks', 5000)</code></td><td>Session</td></tr>
    <tr><td><code>getVMInfo</code></td><td>✅</td><td>✅</td><td>❌</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getVMInfo')</code></td><td>System</td></tr>
    <tr><td><code>getVMServiceUrl</code></td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td>✅</td><td><code>driver.execute('flutter:getVMServiceUrl')</code> — last successfully attached Dart VM Service URL, retained across automatic retries. If unreachable, reconnect explicitly or relaunch. Returns <code>null</code> before attachment, after a failed explicit reconnect with no working connection, or on Chromium.</td><td>System</td></tr>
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
>`flutter:launchApp` launches an app through the DVT process control, which needs a RemoteXPC tunnel. `mobile:activateApp` and `driver.activate_app` are via XCTest API. They are a bit different.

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
    - To skip the Dart VM Service connection, use `driver.execute_script 'mobile:activateApp', {skipAttachObservatoryUrl: true, appId: 'com.android.chrome'}`.
- `mobile:launchApp` (iOS)
    - Relaunches the app with `arguments`/`environment` via XCUITest, then connects to the Dart VM Service (`skipAttachObservatoryUrl` is honored as well). Use it instead of `activateApp` when the app needs launch arguments again, e.g. with `appium:dartVmServicePort`: `driver.execute_script 'mobile:launchApp', {bundleId: 'com.example.bundleId', arguments: ['--vm-service-port=8283', '--disable-service-auth-codes']}`
- `mobile:startActivity` (Android)
    - Starts an activity through UiAutomator2, then connects to the Dart VM Service like `activateApp` does, reusing the URL of a running app when no new one is announced (`skipAttachObservatoryUrl` is honored as well). It is the Android way to pass launch arguments (`intent`, `extras`, `flags`): `driver.execute_script 'mobile:startActivity', {intent: 'com.example.app/.MainActivity'}`
    - Pass `extras` as an array of `[type, key, value]` arrays, for example `extras: [['s', 'screen', 'home']]`.
    - The command returns the output string from Android's `am start-activity`, including when you skip attachment.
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
    - An implicit wait timeout limits how long `click` waits. See [Commands](#commands)
- `flutter:waitFor` would help to handle "an element does not exist/is not enabled" behavior. [example issue](https://github.com/appium/appium-flutter-driver/issues/693)
- Appium Inspector does not work with FLUTTER context
- `enableFlutterDriverExtension()` must be called before calling `WidgetsFlutterBinding.ensureInitialized` to avoid `Binding is already initialized to WidgetsFlutterBinding` error which could cause `"ext.flutter.driver" is not found in "extensionRPCs"` error. [issue](https://github.com/appium/appium-flutter-driver/issues/756)

## Release appium-flutter-driver

Changes to the driver on `main` trigger `release.yml`. After approval of the
`Release` environment, the workflow builds and lints the driver, runs
semantic-release to bump the version, and publishes a bundled package to npm.
You can also run **Release** manually on `main`.
Keep the workflow filename in sync with the trusted publisher configured on npm.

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
