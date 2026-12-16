# Capabilities

Set `appium:flutter` to `true` or to an object. Unknown options are rejected. The capability is removed before the host driver sees the capabilities. It can be in `alwaysMatch`, in the only `firstMatch` entry, or inside `appium:options` (as `flutter`).

| Option | Type | Default | Description |
|---|---|---|---|
| `vmServicePort` | integer | a free port per session | Dart VM service port to pin at launch. |
| `vmServiceUrl` | string | | Attach to a running VM service (`ws:`, `wss:`, `http:` or `https:` URL). Cannot be combined with `vmServicePort`. |
| `connectTimeout` | integer (ms) | `60000` | One deadline for discovery, connect and isolate selection. |
| `isolateId` | string | | Isolate to use; by default the one that has `ext.flutter.driver`. |
| `appId` | string | the host driver's app id | Package or bundle id of the app. |
| `initialContext` | `FLUTTER` \| `NATIVE_APP` | `FLUTTER` | Context the session starts in. |
| `adbPort` | integer | the host's | adb server port (Android). |
| `remoteAdbHost` | string | the host's | adb server host (Android). |

## Behaviour

- **Platform:** Android (UiAutomator2) only for now; other platforms fail session creation. iOS simulators come next.
- **Launch:** unless `vmServiceUrl` is set, the plugin adds `--ei vm-service-port <port> --ez disable-service-auth-codes true` to `appium:optionalIntentArguments` (replacing earlier values for those flags), so the app serves its VM service on a known port. It forwards that port with its own adb connection. `mobile: activateApp` for the app starts it with the extras again; other ways of launching the app (for example `adb shell am start`) do not carry them: use `vmServiceUrl` there.
- **Remote adb server:** with `appium:remoteAdbHost` (or `remoteAdbHost` here) other than localhost, adb opens the forward on its own machine, which the plugin cannot reach, so set `vmServiceUrl` (a port you forwarded yourself); the process check still runs through that adb server.
- **Connect:** the session connects while it is created (`initialContext: FLUTTER`) or when the `FLUTTER` context is entered. It retries until `connectTimeout`, checks that the VM service belongs to the app's process, and picks the isolate with the Flutter driver extension. After the connection drops (for example an app relaunch), the next use reconnects.
- **Contexts:** `getContexts` lists `FLUTTER` after the host's contexts; `setContext('FLUTTER')` switches the host to `NATIVE_APP` first.
