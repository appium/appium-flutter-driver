export const desiredCapConstraints = {
  app: {
    isString: true,
  },
  avd: {
    isString: true,
  },
  maxRetryCount: {
    isNumber: true,
  },
  platformName: {
    inclusionCaseInsensitive: ['iOS', 'Android', 'Mac', 'Windows', 'Linux'],
    isString: true,
    presence: true,
  },
  chromedriverPort: {isNumber: true},
  clipboardOrigin: {isString: true},
  headless: {isBoolean: true},
  retryBackoffTime: {
    isNumber: true,
  },
  udid: {
    isString: true,
  },
  observatoryWsUri: {
    isString: true,
  },
  skipPortForward: {
    isBoolean: true,
  },
  adbPort: {
    isNumber: true,
  },
  remoteAdbHost: {
    isString: true,
  },
  forwardingPort: {
    isNumber: true,
  },
  dartVmServicePort: {
    isNumber: true,
  },
} as const;
