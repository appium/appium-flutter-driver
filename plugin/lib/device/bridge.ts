/** Device-side access the plugin needs; one implementation per target. */
export interface DeviceBridge {
  /** Makes the VM service on `devicePort` reachable from this host; resolves with the local port. */
  forward(devicePort: number): Promise<number>;
  /** Process ids of the app, for checking that the VM service belongs to it. */
  appPids(appId: string): Promise<number[]>;
  /** Removes what the bridge set up (port forwards). Safe to call more than once. */
  release(): Promise<void>;
}
