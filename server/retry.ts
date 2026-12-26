/** Seconds to wait before each new try. */
const WAITS = [2, 5, 15, 30, 60];

/**
 * Runs a download again when it fails. One forecast takes dozens of downloads, and now and then Environment Canada's
 * server doesn't answer one of them, so a single failure must not end the whole update.
 */
export async function retry<T>(download: () => Promise<T>, waits = WAITS): Promise<T> {
  for (const wait of waits) {
    try {
      return await download();
    } catch (e) {
      const { message, cause } = e as Error;
      console.warn(`${message}${cause instanceof Error ? ` (${cause.message})` : ""}. Trying again in ${wait} seconds.`);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    }
  }
  return download();
}
