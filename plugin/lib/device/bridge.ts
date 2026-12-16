/** Device-side access the plugin needs; one implementation per target. */
export interface DeviceBridge {
  /** Makes the VM service on `devicePort` reachable from this host; resolves with the local port. */
  forward(devicePort: number): Promise<number>;
  /** Process ids of the app, for checking that the VM service belongs to it. */
  appPids(appId: string): Promise<number[]>;
  /**
   * Starts or brings forward the app with extra launch arguments, as a user opening it would.
   * Only for targets whose own launch loses the pinned port (Android); the iOS host keeps it.
   * @param appId The app's package.
   * @param intentArguments Extra arguments of the start intent, separated by whitespace.
   */
  launch?(appId: string, intentArguments: string): Promise<void>;
  /** Removes what the bridge set up (port forwards). Safe to call more than once. */
  release(): Promise<void>;
}
