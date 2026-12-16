## 1.0.0 (2026-12-16)

### ⚠ BREAKING CHANGES

* **plugin:** require Flutter 3.10 and drop legacy element and text handling (#1018)

### Features

* **plugin:** add the @appium/flutter-plugin skeleton ([#1003](https://github.com/appium/appium-flutter-driver/issues/1003)) ([268101a](https://github.com/appium/appium-flutter-driver/commit/268101af0999d7931a9bfed9cd6b30da808b459d))
* **plugin:** add the Dart VM service client ([#1007](https://github.com/appium/appium-flutter-driver/issues/1007)) ([cdc74bb](https://github.com/appium/appium-flutter-driver/commit/cdc74bb03e0d48ce7fb24b690f2f750f70de834b))
* **plugin:** connect Android sessions to the app and add the FLUTTER context ([#1012](https://github.com/appium/appium-flutter-driver/issues/1012)) ([14a701a](https://github.com/appium/appium-flutter-driver/commit/14a701abe44eec4ed4e4bf7bb5b89883382b8b8e))
* **plugin:** port the Flutter driver scripts except scrolling and launchApp ([#1017](https://github.com/appium/appium-flutter-driver/issues/1017)) ([951eac7](https://github.com/appium/appium-flutter-driver/commit/951eac7c7385937e681b254d9450d662149fab2c))
* **plugin:** port the scroll scripts with sequential, deadline-bound steps ([#1020](https://github.com/appium/appium-flutter-driver/issues/1020)) ([4630647](https://github.com/appium/appium-flutter-driver/commit/46306472386e8660bf65b5e2701f2c75379f246c))
* **plugin:** relaunch with the pinned VM service port on activateApp and add the Android e2e ([#1016](https://github.com/appium/appium-flutter-driver/issues/1016)) ([3180af3](https://github.com/appium/appium-flutter-driver/commit/3180af3970ac8e71b375c682de91f6e6639d3859))
* **plugin:** release the plugin with semantic-release and npm trusted publishing ([#1023](https://github.com/appium/appium-flutter-driver/issues/1023)) ([333fa70](https://github.com/appium/appium-flutter-driver/commit/333fa7080d8436409a4b2597a5a699df64897384))
* **plugin:** require Flutter 3.10 and drop legacy element and text handling ([#1018](https://github.com/appium/appium-flutter-driver/issues/1018)) ([2488db7](https://github.com/appium/appium-flutter-driver/commit/2488db7dead139efaabf9660fb474e41905a6c6d))
* **plugin:** serve finder elements, first flutter: scripts and screenshots ([#1014](https://github.com/appium/appium-flutter-driver/issues/1014)) ([4b63b3f](https://github.com/appium/appium-flutter-driver/commit/4b63b3f23e3b3a65822b28e0083be61300e3e3c8))
* **plugin:** support iOS simulators ([#1019](https://github.com/appium/appium-flutter-driver/issues/1019)) ([ef14bea](https://github.com/appium/appium-flutter-driver/commit/ef14bea0e811b7e25c7a75dd065b4f176f80808f))
* **plugin:** support real iOS devices ([#1022](https://github.com/appium/appium-flutter-driver/issues/1022)) ([1bf4ea1](https://github.com/appium/appium-flutter-driver/commit/1bf4ea13f545498634aac58384813aec610dfa83))

### Code Refactoring

* **plugin:** reuse the VM info of a connection attempt and trim leftovers ([#1015](https://github.com/appium/appium-flutter-driver/issues/1015)) ([ca6c8b7](https://github.com/appium/appium-flutter-driver/commit/ca6c8b7e03adce07d47f86e275d28f0752d6e5e5))
