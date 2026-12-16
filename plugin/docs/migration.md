# Migrating from the Flutter driver

The plugin replaces `appium:automationName: 'Flutter'` on Android and on iOS simulators and real devices. Flutter web and desktop apps stay with the [driver](../../driver) for now.

## The session

| Flutter driver | Plugin |
|---|---|
| `appium:automationName: 'Flutter'` | `UiAutomator2` or `XCUITest`, plus `appium:flutter: true`; start Appium with `--use-plugins=flutter` |
| The driver wraps the host driver; its caps and the host's are mixed | The host driver's own caps (`appium:app`, `appium:udid`, `appium:noReset`, ...), unchanged |
| `appium:dartVmServicePort` | `appium:flutter: {vmServicePort}` (optional: a free port is chosen per session) |
| `appium:observatoryWsUri` | `appium:flutter: {vmServiceUrl}` |
| `appium:isolateId` | `appium:flutter: {isolateId}` |
| `appium:retryBackoffTime`, `appium:maxRetryCount` | `appium:flutter: {connectTimeout}` in ms (default 60000) |
| `appium:remoteAdbHost`, `appium:adbPort` | `appium:flutter: {remoteAdbHost, adbPort}`, or the host's own capabilities of the same names. With a non-local adb server, forward the VM service port yourself and set `vmServiceUrl` (see [capabilities](capabilities.md#behaviour)) |
| `appium:skipPortForward`, `appium:forwardingPort`, `appium:skipAttachObservatoryUrl` | Gone: the plugin forwards the pinned port itself, and reconnects by itself |
| Contexts `NATIVE_APP` and `FLUTTER` | The same; the session starts in `FLUTTER` (`initialContext: 'NATIVE_APP'` changes that) |

Before:

```js
{platformName: 'Android', 'appium:automationName': 'Flutter', 'appium:app': apk, 'appium:dartVmServicePort': 8283}
```

After:

```js
{platformName: 'Android', 'appium:automationName': 'UiAutomator2', 'appium:app': apk, 'appium:flutter': {vmServicePort: 8283}}
```

## What stays the same

The `flutter:` scripts and their arguments, the Flutter finder libraries (Node.js, Python, Java, Ruby, .NET), finder ids as elements (`click`, `getText`, `setValue`, `clear`), `getContexts`/`switchContext`, and the Flutter screenshot. The app side is the same, too: `enableFlutterDriverExtension()` and the command extensions you registered.

## What changed

- **Minimum:** Flutter 3.10 and Dart 3.0 (as in the driver since 6.0).
- **No log scanning.** The plugin never reads logcat or the device log for the VM service URL, so there are no 60 s waits for it. If the app is started in a way that does not carry the pinned port, use `vmServiceUrl`.
- **Connection:** a lost connection is repaired by the next command (no `connectObservatoryWsUrl` needed after a relaunch; the script still exists and reconnects). Commands check that the VM service belongs to the app.
- **Elements and arguments:** finders are element ids or W3C element objects, and `setValue` takes one string. The legacy JSONWP `{ELEMENT: ...}` form and character arrays are rejected.
- **Scrolling:** `scrollUntilVisible` and `scrollUntilTapable` run one step at a time and stop at `waitTimeoutMilliseconds`, which defaults to 60 s (the driver waited without limit).
- **Launching:** `flutter:launchApp` (Instruments) does not exist. Use `mobile: launchApp` of the XCUITest driver; for the app under test the plugin adds the VM service flags to its `arguments`.
- **Real iOS devices:** start a RemoteXPC tunnel (`sudo appium driver run xcuitest tunnel-creation`) and use a profile build; see [real iOS devices](capabilities.md#real-ios-devices). The driver's own device handling is not used.
- **Timeline:** `flutter:clearTimeline` calls the public `clearVMTimeline` only.
- **Errors:** the extension's timeouts are W3C `timeout` errors; invalid arguments are `invalid argument`.
- **Not supported (yet):** Flutter web, macOS and Windows apps; page source in the `FLUTTER` context (use `flutter:getRenderTree`).

## Checklist

1. `appium plugin install --source=npm @appium/flutter-plugin`, then start Appium with `--use-plugins=flutter`.
2. Replace the automation name and add `appium:flutter: true`.
3. Move `dartVmServicePort`, `observatoryWsUri`, `isolateId` and the retry settings as in the table; drop the rest.
4. Replace `flutter:launchApp` with `mobile: launchApp`.
5. Run your suite. A `timeout` from `scrollUntil*` means the item was not found within `waitTimeoutMilliseconds`.
