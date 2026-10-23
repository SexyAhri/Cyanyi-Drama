import { expect, it } from "vitest";
import { createWorkerGate } from "./worker-concurrency";

it("bounds execution across queue versions and releases slots after failure", async () => {
  const run = createWorkerGate(2);
  let active = 0, maximum = 0;
  const settled = await Promise.allSettled(Array.from({ length: 8 }, (_, index) => run(async () => {
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    if (index === 2) throw new Error("fixture failure");
    return index;
  })));
  expect(maximum).toBe(2);
  expect(active).toBe(0);
  expect(settled.filter(result => result.status === "fulfilled")).toHaveLength(7);
});
