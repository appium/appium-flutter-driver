/** The longest delay that a Node.js timer supports. */
export const MAX_TIMER_MS = 2_147_483_647;

/** Bounds the caller's wait. The operation may still complete after the timeout. */
export async function withTimeout<T>(run: () => Promise<T>, ms: number, timeoutError: () => Error): Promise<T> {
  const {promise, reject} = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(timeoutError()), ms);
  try {
    return await Promise.race([run(), promise]);
  } finally {
    clearTimeout(timer);
  }
}
