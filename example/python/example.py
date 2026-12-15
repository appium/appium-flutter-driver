import os

from appium.webdriver import Remote
from appium.options.ios.xcuitest.base import XCUITestOptions
from appium_flutter_finder.flutter_finder import FlutterElement, FlutterFinder

# Runs against the iOS simulator build of example/flutter_test_app. Download
# flutter_test_app-iphonesimulator.zip from the flutter-test-app-v* GitHub release and set
# FLUTTER_TEST_APP to its path.
options = XCUITestOptions()
options.automation_name = 'flutter'
options.platform_name = 'ios'
options.set_capability('app', os.environ['FLUTTER_TEST_APP'])
# Pins the Dart VM service port, so the driver does not scrape the device log for its URL
options.set_capability('dartVmServicePort', 8283)

driver = Remote('http://localhost:4723', options=options)
try:
    finder = FlutterFinder()
    count = FlutterElement(driver, finder.by_value_key('count'))
    increment = FlutterElement(driver, finder.by_value_key('increment'))

    print(count.text)  # 0
    increment.click()
    print(count.text)  # 1

    driver.execute_script('flutter:waitFor', finder.by_text('1'), 5000)
finally:
    driver.quit()
