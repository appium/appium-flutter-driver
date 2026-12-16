export const PLATFORM = {
  IOS: 'ios',
  ANDROID: 'android',
} as const;

/** The platform name of the capabilities in lower case; empty when it is not a string. */
export function normalizePlatformName(platformName: unknown): string {
  return typeof platformName === 'string' ? platformName.toLowerCase() : '';
}
