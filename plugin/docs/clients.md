# Client examples

Every client opts in the same way: a normal UiAutomator2 or XCUITest session with `appium:flutter` set to `true` (or an object, see [capabilities](capabilities.md)). The Flutter finder libraries are the same as for the Flutter driver: [`appium-flutter-finder`](../../finder/nodejs) (Node.js), [`appium_flutter_finder`](../../finder/python) (Python) and the [Kotlin finder](../../finder/kotlin) (Java).

Finders are passed to `flutter:` scripts as arguments, and they work as elements in the `FLUTTER` context (`click`, `getText`, `setValue`, `clear`).

## Node.js (WebdriverIO)

```js
import {remote} from 'webdriverio';
import {byText, byValueKey} from 'appium-flutter-finder';

const driver = await remote({
  hostname: '127.0.0.1',
  port: 4723,
  capabilities: {
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:app': '/path/to/Runner.app',
    'appium:deviceName': 'iPhone 17',
    'appium:flutter': true,
  },
});
try {
  await driver.execute('flutter:waitFor', byValueKey('increment'), 30000);
  await driver.elementClick(byValueKey('increment'));
  console.log(await driver.getElementText(byValueKey('count')));
  await driver.execute('flutter:scrollUntilVisible', byValueKey('list'), {
    item: byText('Item 15'),
    dyScroll: -200,
    durationMilliseconds: 200,
    waitTimeoutMilliseconds: 20000,
  });
} finally {
  await driver.deleteSession();
}
```

## Python

```python
from appium import webdriver
from appium.options.android import UiAutomator2Options
from appium_flutter_finder import FlutterFinder

options = UiAutomator2Options().load_capabilities({
    'appium:app': '/path/to/app-debug.apk',
    'appium:flutter': True,
})
driver = webdriver.Remote('http://127.0.0.1:4723', options=options)
finder = FlutterFinder()
try:
    driver.execute_script('flutter:waitFor', finder.by_value_key('increment'), 30000)
    driver.execute_script('flutter:clickElement', finder.by_value_key('increment'))
    print(driver.execute_script('flutter:checkHealth'))
finally:
    driver.quit()
```

## Java

```java
UiAutomator2Options options = new UiAutomator2Options()
    .setApp("/path/to/app-debug.apk")
    .amend("appium:flutter", true);
AndroidDriver driver = new AndroidDriver(new URL("http://127.0.0.1:4723"), options);
FlutterFinder find = new FlutterFinder(driver);
try {
  FlutterElement increment = find.byValueKey("increment");
  driver.executeScript("flutter:waitFor", increment, 30000);
  increment.click();
} finally {
  driver.quit();
}
```

## Switching contexts

`getContexts` lists `FLUTTER` after the host's contexts, and the session starts in it. `switchContext('NATIVE_APP')` goes back to the host driver's native commands (page source, native elements, device actions); `switchContext('FLUTTER')` returns. Set `initialContext` to `NATIVE_APP` to start natively and connect when you first enter `FLUTTER`.
