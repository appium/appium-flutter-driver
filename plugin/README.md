# @appium/flutter-plugin

> Work in progress: the plugin is not published yet. The [`appium-flutter-driver`](../driver) stays the supported way to automate Flutter apps until the first release; see the [migration guide](docs/migration.md) for the differences.

An [Appium](https://appium.io) plugin that adds a `FLUTTER` context to [UiAutomator2](https://github.com/appium/appium-uiautomator2-driver) and [XCUITest](https://github.com/appium/appium-xcuitest-driver) sessions. In that context, `flutter:` scripts and Flutter finder ids are served by the app's Flutter driver extension through the Dart VM service; everything else goes to the host driver. One session drives both the native and the Flutter parts of an app, with the host driver's own capabilities, settings and commands.

## Support

| Target | Status |
|---|---|
| Android emulators and devices (UiAutomator2) | Supported |
| iOS simulators (XCUITest) | Supported |
| Real iOS devices (XCUITest) | Supported with a RemoteXPC tunnel and a profile build: see [real iOS devices](docs/capabilities.md#real-ios-devices) |
| Flutter web, macOS and Windows desktop apps | Not planned for the plugin yet: use the [Flutter driver](../driver) |

The app under test is built with **Flutter 3.10.0 or later** (Dart 3.0.0 or later), in debug or profile mode, and calls `enableFlutterDriverExtension()` before `runApp()`. Individual commands can need a newer SDK: `flutter:sendTextInputAction` needs Flutter 3.19. The plugin does not check versions; the host drivers decide which Android and iOS versions work. Appium 4 or later.

The device libraries are optional dependencies, loaded only when a session needs them: `appium-adb` for Android, `@appium/coresim` (macOS only) for iOS simulators and `appium-ios-remotexpc` for real iOS devices. A missing one fails session creation with a message that names it.

## Quick start

```
appium driver install uiautomator2        # or xcuitest
appium plugin install --source=npm @appium/flutter-plugin
appium --use-plugins=flutter
```

Opt in per session with the `appium:flutter` capability on a normal UiAutomator2 or XCUITest session. Without it the plugin does nothing.

```js
import {remote} from 'webdriverio';
import {byValueKey} from 'appium-flutter-finder';

const driver = await remote({
  hostname: '127.0.0.1',
  port: 4723,
  capabilities: {
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    'appium:app': '/path/to/app-debug.apk',
    'appium:flutter': true,
  },
});
console.log(await driver.getContext()); // FLUTTER
await driver.execute('flutter:waitFor', byValueKey('increment'), 10000);
await driver.elementClick(byValueKey('increment'));
await driver.switchContext('NATIVE_APP'); // native commands, then back with switchContext('FLUTTER')
```

More in [clients](docs/clients.md) (Node.js, Python, Java).

## How it works

- The plugin sets the Dart VM service port of the app at launch (`appium:optionalIntentArguments` on Android, `appium:processArguments` on iOS), so no device log has to be scanned for its URL.
- It connects to that port, checks that the VM service belongs to the app's process, and picks the isolate that has the Flutter driver extension.
- `flutter:` scripts, finder ids as elements, and the screenshot go to the extension in the `FLUTTER` context. After a lost connection (an app relaunch), the next command reconnects.

Details: [how it works](docs/how-it-works.md), [capabilities](docs/capabilities.md), [commands](docs/commands.md), [migration from the driver](docs/migration.md).

## Development

See [docs/development.md](docs/development.md) and [AGENTS.md](AGENTS.md).
