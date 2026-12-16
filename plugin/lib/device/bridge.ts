/** Device-side access the plugin needs; one implementation per target. */
export interface DeviceBridge {
  /** Makes the VM service on `devicePort` reachable from this host; resolves with the local port. */
  forward(devicePort: number): Promise<number>;
  /**
   * Process ids of the app, for checking that the VM service belongs to it.
   * @returns `undefined` when the device cannot tell, which skips the check.
   */
  appPids(appId: string): Promise<number[] | undefined>;
  /** What to do so that {@link appPids} can answer, for the warning when it does not. */
  readonly processCheckHint?: string;
  /** Removes what the bridge set up (port forwards). Safe to call more than once. */
  release(): Promise<void>;
}

/** A bridge that can also start the app, for targets whose own launch loses the pinned port. */
export interface LaunchableBridge extends DeviceBridge {
  /**
   * Starts or brings forward the app with extra launch arguments, as a user opening it would.
   * @param appId The app's package.
   * @param intentArguments Extra arguments of the start intent, separated by whitespace.
   */
  launch(appId: string, intentArguments: string): Promise<void>;
}
