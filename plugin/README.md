# @appium/flutter-plugin

> Work in progress: the plugin is private (not published) and has no commands, only the `FLUTTER` context. The old [`appium-flutter-driver`](../driver) stays the supported way to automate Flutter apps until the first release.

An [Appium](https://appium.io) plugin that adds a `FLUTTER` context to [UiAutomator2](https://github.com/appium/appium-uiautomator2-driver) and [XCUITest](https://github.com/appium/appium-xcuitest-driver) sessions. In that context, `flutter:` scripts and Flutter finder ids are served by the app's Flutter driver extension through the Dart VM service; everything else goes to the host driver.

## Usage

```
appium plugin install --source=npm @appium/flutter-plugin
appium --use-plugins=flutter
```

Opt in per session with the `appium:flutter` capability on a normal UiAutomator2 or XCUITest session. Without it the plugin does nothing. See [capabilities](docs/capabilities.md).

## Development

See [docs/development.md](docs/development.md) and [AGENTS.md](AGENTS.md).
