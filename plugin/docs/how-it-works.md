# How it works

## Session start

1. The plugin sees `appium:flutter` in the new session request, validates it, and removes it (the host driver would warn about it).
2. The platform of the session (`lib/platforms`) adds the VM service flags to the app's launch arguments. A port is chosen per session unless `vmServicePort` is set, so parallel sessions do not clash. With `vmServiceUrl` the app is not touched and the URL is used as given.
   - Android: `--ei vm-service-port <port> --ez disable-service-auth-codes true` in `appium:optionalIntentArguments`. The port is forwarded with the plugin's own `appium-adb`, independent of the host driver's.
   - iOS simulator: `--vm-service-port=<port> --disable-service-auth-codes` in front of `appium:processArguments.args`. A simulator shares the loopback interface with the host: nothing to forward.
   - Real iOS device: the same flags. The VM service listens on the device's loopback only, so the plugin forwards its port over usbmux with `appium-ios-remotexpc`.
3. The host driver creates the session. The plugin reads the device and the app id from the result (or from the host driver's options when the result lacks them, as for iOS with `appium:app` as a path).
4. Unless `initialContext` is `NATIVE_APP`, the plugin connects before the session creation returns, and ends the host session if it cannot.

## The connection

The connection retries inside one deadline (`connectTimeout`): forward the port again, connect the WebSocket, `getVM`, check the app, choose the isolate.

- **Identity check:** the `pid` of the VM service must be one of the processes of the app (`adb` on Android, the simulator's launch services or the device's DVT service on iOS). It stops a command from reaching a stale app or the app of another session on a shared port.
- **Isolate:** the one that serves `ext.flutter.driver`, preferring the one used before; `isolateId` (or `flutter:setIsolateId`) selects it.
- **Reconnects:** a lost connection is not an error by itself. The next command connects again with the same rules; there is no background reconnect loop.

## Commands

`flutter:<name>` scripts, element commands on finder ids and the screenshot go to the Flutter driver extension (`ext.flutter.driver`) of the isolate. Every command has its own deadline: the `timeout` of the command (default 5 s) plus 10 s for the reply, or the duration of a gesture plus the same. The extension's own timeouts become W3C `timeout` errors, other failures `unknown error`.

`flutter:scrollUntilVisible` and `scrollUntilTapable` run one look and one gesture at a time; each step is bounded by `waitTimeoutMilliseconds`. See [commands](commands.md).

## Relaunches

The pinned flags only reach launches that carry them.

- Android: `mobile: activateApp` for the app is handled by the plugin (the host's own launch drops the extras). Other launch paths (`adb shell am start`, deep links) need `vmServiceUrl`.
- iOS: `mobile: activateApp` keeps the flags. `mobile: launchApp` with its own `arguments` replaces them, so the plugin adds the flags there.

## Platforms

Everything that differs between platforms lives in `lib/platforms`, behind the `Platform` interface: its `appium:flutter` options, port pinning, device bridge and the `mobile:` scripts it takes over. See [AGENTS.md](../AGENTS.md) for adding one.
