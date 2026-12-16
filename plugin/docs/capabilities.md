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

The options are validated today; the plugin does not act on them yet.
