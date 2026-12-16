# @appium/flutter-plugin

> Work in progress: the plugin is private (not published) and is not released yet; it serves every `flutter:` command (see [commands](docs/commands.md)) on Android, iOS simulators and real iOS devices. The old [`appium-flutter-driver`](../driver) stays the supported way to automate Flutter apps until the first release.

An [Appium](https://appium.io) plugin that adds a `FLUTTER` context to [UiAutomator2](https://github.com/appium/appium-uiautomator2-driver) and [XCUITest](https://github.com/appium/appium-xcuitest-driver) sessions. In that context, `flutter:` scripts and Flutter finder ids are served by the app's Flutter driver extension through the Dart VM service; everything else goes to the host driver.

## Requirements

The app under test is built with **Flutter 3.10.0 or later** (Dart 3.0.0 or later), in debug or profile mode, and calls `enableFlutterDriverExtension()` before `runApp()`. Individual commands can need a newer SDK: `flutter:sendTextInputAction` needs Flutter 3.19. The plugin does not check versions; the host drivers decide which Android and iOS versions work.

The device libraries are optional dependencies, loaded only when a session needs them: `appium-adb` for Android, `@appium/coresim` (macOS only) for iOS simulators and `appium-ios-remotexpc` for real iOS devices. A missing one fails session creation with a message that names it.

## Usage

```
appium plugin install --source=npm @appium/flutter-plugin
appium --use-plugins=flutter
```

Opt in per session with the `appium:flutter` capability on a normal UiAutomator2 or XCUITest session. Without it the plugin does nothing. See [capabilities](docs/capabilities.md) and [commands](docs/commands.md).

## Development

See [docs/development.md](docs/development.md) and [AGENTS.md](AGENTS.md).
