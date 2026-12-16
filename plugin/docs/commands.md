# Commands

All of these work in the `FLUTTER` context of a session that opted in with `appium:flutter` (Android only for now). In another context, `flutter:` scripts and finder ids fail with an invalid context error (Appium reports it as `unknown error`) that names the context to switch to; everything else goes to the host driver.

## Elements

A finder created by an `appium-flutter-finder` library is the element id; there is no find call. Ids of the host driver are not elements in the `FLUTTER` context.

| Command | Does |
|---|---|
| `click` | Taps the element. |
| `getText` | Reads its text. |
| `setValue` | Taps the element to focus it, then enters the text (a string or a list of strings). |
| `clear` | Taps the element, then enters an empty text. |

## Screenshot

`getScreenshot` renders the Flutter view as PNG through the driver extension, and falls back to the engine's screenshot for Flutter versions without that command.

## `flutter:` scripts

Called with `driver.execute('flutter:<name>', ...args)`. Unknown names fail with `unsupported operation`. A finder argument is the finder id or an element object.

| Script | Arguments | Result |
|---|---|---|
| `checkHealth` | | `ok` |
| `getVMServiceUrl` | | The VM service URL in use. |
| `waitFor`, `waitForAbsent`, `waitForTappable` | finder, timeout ms (optional) | The finder; fails with `timeout` when the condition does not hold in time. |
| `checkCondition` | `waitFor`, `waitForAbsent` or `waitForTappable`; finder; timeout ms (default 5000) | `true`, or `false` when the condition did not hold in time. |

The other commands of the [driver](../../driver) are ported next.

## Other scripts

`mobile: activateApp` for the app under test starts it again with the pinned VM service port, which the host driver's own activation leaves out. Without that, the app comes back without a reachable VM service after `mobile: terminateApp`. The next `flutter:` command or element command reconnects by itself. Like the host's own activation it starts the launcher activity, with the `optionalIntentArguments` of the session; `appActivity`, `intentAction`, `intentFlags` and `user` are not applied. Other apps, and sessions attached through `vmServiceUrl`, are left to the host driver.

## Errors

| Cause | W3C error |
|---|---|
| A wait of the driver extension ran out, or the VM did not reply in time | `timeout` |
| The extension or the VM service reported a failure, the connection was lost | `unknown error` |
| A bad argument | `invalid argument` |
