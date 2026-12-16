# Commands

All of these work in the `FLUTTER` context of a session that opted in with `appium:flutter` (Android, iOS simulators and real iOS devices). In another context, `flutter:` scripts and finder ids fail with an invalid context error (Appium reports it as `unknown error`) that names the context to switch to; everything else goes to the host driver.

## Elements

A finder created by an `appium-flutter-finder` library is the element id; there is no find call. Ids of the host driver are not elements in the `FLUTTER` context.

| Command | Does |
|---|---|
| `click` | Taps the element. |
| `getText` | Reads its text. |
| `setValue` | Taps the element to focus it, then enters the text, which must be one string. |
| `clear` | Taps the element, then enters an empty text. |

## Screenshot

`getScreenshot` renders the Flutter view as PNG through the driver extension, and falls back to the engine's screenshot for Flutter 3.10 to 3.27, which lack that command.

## `flutter:` scripts

Called with `driver.execute('flutter:<name>', ...args)`. Unknown names fail with `unsupported operation`.

A finder argument is a finder id, a W3C element object (not the legacy `{ELEMENT}`), or (for the assertions) `{key}`, `{text}`, `{label}` or a raw finder object. Timeouts are in ms. "Reply" means the extension's own `{isError, response}`, returned even when it reports a failure, as the old driver did.

**Waiting and assertions**

| Script | Arguments | Result |
|---|---|---|
| `waitFor`, `waitForAbsent`, `waitForTappable` | finder, timeout (optional) | The finder; fails with `timeout` when the condition does not hold in time. |
| `checkCondition` | `waitFor`, `waitForAbsent` or `waitForTappable`; finder; timeout (default 5000) | `true`, or `false` when the condition did not hold in time. |
| `assertVisible`, `assertNotVisible`, `assertTappable` | finder, timeout (default 5000) | `null`; fails with `timeout` or `unknown error` naming the assertion. |
| `waitForCondition` | condition name | |
| `waitUntilNoTransientCallbacks` | timeout (optional) | |
| `waitForFirstFrame` | | |
| `setFrameSync` | enabled, timeout | Reply. |

**Gestures and text**

| Script | Arguments | Result |
|---|---|---|
| `clickElement` | finder, `{timeout}` (default 1000) | |
| `longTap` | finder; optional `{durationMilliseconds, frequency}`, defaulting to 1000 ms at 60 Hz (both optional, a missing object works too) | |
| `enterText` | text | Reply. |
| `setTextEntryEmulation` | enabled | Reply. |
| `sendTextInputAction` | one of Flutter's `TextInputAction` names | Needs Flutter 3.19. |

**Scrolling**

| Script | Arguments | Result |
|---|---|---|
| `scroll` | scrollable finder, `{dx, dy, durationMilliseconds, frequency}` (one of `dx` and `dy` nonzero; frequency defaults to 60 Hz) | Reply. |
| `scrollIntoView` | finder, `{alignment, timeout}` (alignment defaults to 0) | Reply. The item must be built already. |
| `scrollUntilVisible`, `scrollUntilTapable` | scrollable finder, `{item, alignment, dxScroll, dyScroll, durationMilliseconds, frequency, waitTimeoutMilliseconds}` (one of `dxScroll` and `dyScroll` nonzero; duration defaults to 100 ms, frequency to 60 Hz, `waitTimeoutMilliseconds` to 60000) | The `scrollIntoView` reply. |

`scrollUntil*` works in steps that run one after the other: a 300 ms look for the item, then one gesture. It ends with a `timeout` error when the item has not shown up after `waitTimeoutMilliseconds`, and no step, not even one without a reply, can keep it longer. A gesture that the app does not answer within its duration plus 3 s is not an error: the command looks again, because the gesture may have brought the item into view. When the item is there, the command scrolls it into view with `alignment`.

**Geometry and diagnostics**

| Script | Arguments | Result |
|---|---|---|
| `getCenter`, `getTopLeft`, `getTopRight`, `getBottomLeft`, `getBottomRight` | finder | `{dx, dy}` |
| `getOffset` | finder, `{offsetType}` | `{dx, dy}` |
| `getLayerTree` (timeout optional), `getRenderTree` | | The tree as text. |
| `getWidgetDiagnostics`, `getRenderObjectDiagnostics` | finder, `{subtreeDepth, includeProperties}` | The diagnostics tree. |
| `setSemantics` | enabled, timeout (optional) | Whether the state changed. |
| `getSemanticsId` | finder | The semantics id. |

**VM and session**

| Script | Arguments | Result |
|---|---|---|
| `checkHealth` | | `ok` |
| `getVMServiceUrl` | | The VM service URL in use. |
| `getVMInfo`, `getIsolate` (isolate id optional) | | The VM or isolate description. |
| `setIsolateId` | isolate id | The isolate; later commands go to it. |
| `clearTimeline`, `forceGC` | | |
| `connectObservatoryWsUrl` | | Connects again (the connection is also restored by itself when it is lost). |

**Application extensions**

| Script | Arguments | Result |
|---|---|---|
| `requestData` | message | Reply. |
| `getTextWithCommandExtension`, `dragAndDropWithCommandExtension` | the extension's parameters | Reply. |
| `customCommandExtension` | `{command, args}` | The extension's response. |

`flutter:launchApp` of the old driver (Instruments, real iOS devices) is not ported: use `mobile: launchApp` of the XCUITest driver.

## Other scripts

`mobile: activateApp` for the app under test starts it again with the pinned VM service port, which the host driver's own activation leaves out. Without that, the app comes back without a reachable VM service after `mobile: terminateApp`. The next `flutter:` command or element command reconnects by itself. Like the host's own activation it starts the launcher activity, with the `optionalIntentArguments` of the session; `appActivity`, `intentAction`, `intentFlags` and `user` are not applied. Other apps, and sessions attached through `vmServiceUrl`, are left to the host driver.

## Errors

| Cause | W3C error |
|---|---|
| A wait of the driver extension ran out, or the VM did not reply in time | `timeout` |
| The extension or the VM service reported a failure, the connection was lost | `unknown error` |
| A bad argument | `invalid argument` |
