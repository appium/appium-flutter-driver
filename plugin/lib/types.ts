/** Continues the plugin chain (the next plugin, or the driver). */
export type Next = () => Promise<any>;

/** The part of the Appium logger the plugin uses. */
export interface Logger {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
}
