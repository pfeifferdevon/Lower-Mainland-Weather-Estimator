import { afterEach, expect, it, vi } from "vitest";
import { retry } from "../server/retry.ts";

afterEach(() => vi.restoreAllMocks());

it("tries a failed download again, and gives up with the last error", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let calls = 0;
  const failing = (times: number) => async () => {
    if (++calls <= times) throw new Error(`failure ${calls}`);
    return null; // "not out yet" is an answer, not a failure
  };
  expect(await retry(failing(2), [0, 0])).toBeNull();
  expect(calls).toBe(3);
  calls = 0;
  await expect(retry(failing(9), [0, 0])).rejects.toThrow("failure 3");
});
