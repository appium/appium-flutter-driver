/** Continues the plugin chain (the next plugin, or the driver). */
export type Next = () => Promise<any>;
