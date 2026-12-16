# Flutter test app

The one app the driver's end-to-end tests run against, on Android, iOS, web, macOS and Windows.
It is a counter with a text field, a long-press button and a scrollable list, plus the custom
command extensions from [`../dart`](../dart). All widgets have stable `ValueKey`s.

- `lib/main.dart`: the app (`main()` is the plain entry point).
- `integration_main.dart`: the entry point the tests build; it registers the command extensions.
- `test/`: widget tests (`flutter test`).

Use **Flutter 3.41.6** to match the workflows. This test app requires Dart `^3.11.0` in its [pubspec.yaml](pubspec.yaml). The [driver’s SDK minimums](../../README.md#supported-platforms-and-versions) apply to the apps you automate.

## Builds

| Platform | Command | Output |
|---|---|---|
| Android | `flutter build apk --debug --target integration_main.dart --target-platform android-arm64,android-x64` | `build/app/outputs/flutter-apk/app-debug.apk` |
| iOS simulator (arm64) | `flutter build ios --simulator --debug --no-codesign --target integration_main.dart` | `build/ios/iphonesimulator/Runner.app` |
| Web | `flutter build web --target integration_main.dart --debug --no-web-resources-cdn` | `build/web` |

The app IDs are `io.appium.flutter_test_app` (Android) and `io.appium.flutterTestApp` (iOS).
Debug builds are required: the Flutter driver extension and the Dart VM service are not available in release builds.
The iOS simulator build is arm64 only (`ios/Flutter/Debug.xcconfig`).
macOS and Windows projects are generated on demand with `flutter create --platforms=<target> .`.

## Releases

`test-app-build.yml` builds the Android APK and the iOS simulator app.

- Pull requests build both and upload them as workflow artifacts (7 days).
- When `version` in `pubspec.yaml` is new on `main`, `test-app-release.yml` attaches the builds
  to the GitHub release `flutter-test-app-v<version>`
  (`flutter_test_app-android.apk`, `flutter_test_app-iphonesimulator.zip`).
  The release is not marked as the latest one, and nothing is published anywhere else.

**Bump the `version` number (the part before `+`) in `pubspec.yaml` whenever `lib/`, `integration_main.dart`, `android/`, `ios/`, `web/`
or `../dart` change.** The pull request check fails otherwise.
