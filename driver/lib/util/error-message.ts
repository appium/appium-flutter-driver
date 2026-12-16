/** The message of a caught value, which is not necessarily an `Error`. */
export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
