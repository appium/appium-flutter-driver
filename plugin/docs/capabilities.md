# Capabilities

Set `appium:flutter` to `true` or to an object. Unknown options are rejected, and so are the options of another platform. The capability is removed before the host driver sees the capabilities. It can be in `alwaysMatch`, in the only `firstMatch` entry, or inside `appium:options` (as `flutter`).

| Option | Type | Default | Description |
|---|---|---|---|
| `vmServicePort` | integer | a free port per session | Dart VM service port to pin at launch. |
| `vmServiceUrl` | string | | Attach to a running VM service (`ws:`, `wss:`, `http:` or `https:` URL). Cannot be combined with `vmServicePort`. |
| `connectTimeout` | integer (ms) | `60000` | One deadline for discovery, connect and isolate selection. |
| `isolateId` | string | | Isolate to use; by default the one that has `ext.flutter.driver`. |
| `appId` | string | the host driver's app id | Package or bundle id of the app. |
| `initialContext` | `FLUTTER` \| `NATIVE_APP` | `FLUTTER` | Context the session starts in. |
| `adbPort` | integer | the host's | Android only: adb server port. |
| `remoteAdbHost` | string | the host's | Android only: adb server host. |

## Behaviour

- **Platform:** Android (UiAutomator2) and iOS simulators (XCUITest). Real iOS devices are refused when the session is created, and other platforms fail it too.
- **Launch:** unless `vmServiceUrl` is set, the plugin adds `--ei vm-service-port <port> --ez disable-service-auth-codes true` to `appium:optionalIntentArguments` (replacing earlier values for those flags), so the app serves its VM service on a known port. It forwards that port with its own adb connection. `mobile: activateApp` for the app starts it with the extras again; other ways of launching the app (for example `adb shell am start`) do not carry them: use `vmServiceUrl` there.
- **iOS launch:** unless `vmServiceUrl` is set, the plugin puts `--vm-service-port=<port> --disable-service-auth-codes` in front of the `args` of `appium:processArguments` (replacing earlier values for those flags; the engine stops reading flags at the first other argument). A simulator shares the loopback interface with the host, so nothing is forwarded. `mobile: activateApp` keeps the flags. `mobile: launchApp` for the app replaces them with its own `arguments`, so the plugin adds the flags there too; `arguments` must be an array for that (a string is passed on as it is, and loses the port).
- **Remote adb server:** with `appium:remoteAdbHost` (or `remoteAdbHost` here) other than localhost, adb opens the forward on its own machine, which the plugin cannot reach, so set `vmServiceUrl` (a port you forwarded yourself); the process check still runs through that adb server.
- **Connect:** the session connects while it is created (`initialContext: FLUTTER`) or when the `FLUTTER` context is entered. It retries until `connectTimeout`, checks that the VM service belongs to the app's process, and picks the isolate with the Flutter driver extension. After the connection drops (for example an app relaunch), the next use reconnects.
- **Contexts:** `getContexts` lists `FLUTTER` after the host's contexts; `setContext('FLUTTER')` switches the host to `NATIVE_APP` first.
