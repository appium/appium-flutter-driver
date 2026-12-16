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

- **Platform:** Android (UiAutomator2) and iOS, simulators and real devices (XCUITest). Other platforms fail session creation.
- **Simulator device set:** for a simulator in another device set, the process check looks in `appium:simulatorDevicesSetPath`.
- **Launch:** unless `vmServiceUrl` is set, the plugin adds `--ei vm-service-port <port> --ez disable-service-auth-codes true` to `appium:optionalIntentArguments` (replacing earlier values for those flags), so the app serves its VM service on a known port. It forwards that port with its own adb connection. `mobile: activateApp` for the app starts it with the extras again; other ways of launching the app (for example `adb shell am start`) do not carry them: use `vmServiceUrl` there.
- **iOS launch:** unless `vmServiceUrl` is set, the plugin puts `--vm-service-port=<port> --disable-service-auth-codes` in front of the `args` of `appium:processArguments` (replacing earlier values for those flags; the engine stops reading flags at the first other argument). A simulator shares the loopback interface with the host, so nothing is forwarded; the port of a real device is forwarded over usbmux with `appium-ios-remotexpc` (see below). `mobile: activateApp` keeps the flags. `mobile: launchApp` for the app replaces them with its own `arguments`, so the plugin adds the flags there too; `arguments` must be an array for that (a string is passed on as it is, and loses the port).
- **Remote adb server:** with `appium:remoteAdbHost` (or `remoteAdbHost` here) other than localhost, adb opens the forward on its own machine, which the plugin cannot reach, so set `vmServiceUrl` (a port you forwarded yourself); the process check still runs through that adb server.
- **Connect:** the session connects while it is created (`initialContext: FLUTTER`) or when the `FLUTTER` context is entered. It retries until `connectTimeout`, checks that the VM service belongs to the app's process, and picks the isolate with the Flutter driver extension. After the connection drops (for example an app relaunch), the next use reconnects.
- **Contexts:** `getContexts` lists `FLUTTER` after the host's contexts; `setContext('FLUTTER')` switches the host to `NATIVE_APP` first.

## Real iOS devices

**Start a RemoteXPC tunnel first** and keep it running: `sudo appium driver run xcuitest tunnel-creation` (see the [XCUITest guide](https://appium.github.io/appium-xcuitest-driver/latest/guides/remotexpc-tunnels-real-devices/)). It is the supported setup. Without it the host driver falls back to legacy services that are temporary and limited, and the plugin cannot check the app's process (it logs a warning that names this command).

- **Build:** iOS refuses debug builds that Flutter tooling or Xcode did not launch, so use a **profile** build, signed for the device. The commands that need a debug build (`getLayerTree`, `getRenderTree`, `getWidgetDiagnostics`, `getRenderObjectDiagnostics`) return nothing there.
- **First launch:** iOS asks the app for the local network permission (the Dart VM service uses it); allow it once per install.
- **Device or simulator:** the plugin asks the host driver (`isRealDevice()`), the one that chose the device. If the driver does not say, a UDID that is a UUID counts as a simulator and any other UDID as a real device.
- **Host driver:** the usual real-device setup of the XCUITest driver: signing (`appium:xcodeOrgId`, `appium:xcodeSigningId`, `appium:updatedWDABundleId`) or a preinstalled WebDriverAgent.
- **Process check:** the plugin finds the app's process through the device's DVT service (through the tunnel), by the bundle id or by the folder of the app's bundle, and checks that the VM service belongs to it.
- **Port forward:** the VM service listens on the device's loopback only, which the tunnel cannot reach, so the plugin forwards its port over usbmux (the way `iproxy` does).
- **Optional dependency:** `appium-ios-remotexpc`, loaded when a session needs a real device.
