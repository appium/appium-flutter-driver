require 'appium_lib_core'
require 'appium_flutter_finder'

require 'minitest/autorun'

class ExampleTests < Minitest::Test
  include ::Appium::Flutter::Finder

  # This fixture predates Flutter 3.10 and uses the legacy port flag.
  OBSERVATORY_PORT = 8283
  FLUTTER_ARGS = ["--observatory-port=#{OBSERVATORY_PORT}", '--disable-service-auth-codes'].freeze

  CAPS = {
    caps: {
      platformName: 'iOS',
      automationName: 'flutter',
      platformVersion: ENV["IOS_VERSION"] || '18.4',
      deviceName: ENV["IOS_DEVICE_NAME"] || 'iPhone 16 Plus',
      app: "#{Dir.pwd}/../sample2/iOSFullScreen.zip",
      wdaLaunchTimeout: 600_000,
      processArguments: { args: FLUTTER_ARGS },
      observatoryWsUri: "ws://127.0.0.1:#{OBSERVATORY_PORT}/ws"

    },
    appium_lib: {
      export_session: true,
      wait_timeout: 20,
      wait_interval: 1
    }
  }

  def setup
    @core = ::Appium::Core.for(CAPS)
    @driver = @core.start_driver server_url: 'http://localhost:4723'
  end

  def teardown
    @driver&.quit
  end

  def test_run_example_ios
    @driver.context = 'NATIVE_APP'

    @driver.orientation = :landscape
    assert_equal @driver.orientation, :landscape
    @driver.orientation = :portrait
    assert_equal @driver.orientation, :portrait

    element = @driver.find_element :accessibility_id, 'launchFlutter'
    element.click

    @driver.context = 'FLUTTER'

    text_finder = by_text 'Tap me!'
    element = ::Appium::Flutter::Element.new(@driver, finder: text_finder)
    assert_equal 'Tap me!', element.text

    element.click
    element.click

    text_finder = by_text 'Taps: 2'
    element = ::Appium::Flutter::Element.new(@driver, finder: text_finder)
    assert_equal 'Taps: 2', element.text

    text_finder = by_text 'Exit this screen'
    element = ::Appium::Flutter::Element.new(@driver, finder: text_finder)
    element.click

    @driver.context = 'NATIVE_APP'

    element = @driver.wait_until { |d| d.find_element :accessibility_id, 'currentCounter' }
    assert_equal 'Current counter: 2', element.text

    @driver.context = 'FLUTTER'
    @driver.terminate_app 'samples.flutter.example.IOSFullScreen'
    @driver.execute_script 'mobile: launchApp', { bundleId: 'samples.flutter.example.IOSFullScreen', arguments: FLUTTER_ARGS }

    text_finder = by_text 'Tap me!'
    element = ::Appium::Flutter::Element.new(@driver, finder: text_finder)
    assert_equal 'Tap me!', element.text
  end
end
