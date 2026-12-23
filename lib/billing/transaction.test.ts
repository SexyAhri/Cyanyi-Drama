import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { modelChargeTransaction, retryableBillingConflict } from "./transaction";

vi.mock("@/lib/server/prisma", () => ({ prisma: { $transaction: (run: () => Promise<unknown>) => run() } }));

describe("wallet serialization conflicts", () => {
  it("queues writes per wallet, lets other users proceed and releases the queue on failure", async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = modelChargeTransaction("owner", async () => {
      order.push("reserve");
      await gate;
      throw new Error("insufficient balance");
    });
    const second = modelChargeTransaction("owner", async () => order.push("settle"));
    const third = modelChargeTransaction("owner", async () => order.push("release"));
    await modelChargeTransaction("another", async () => order.push("independent"));
    expect(order).toEqual(["reserve", "independent"]);
    release();
    await expect(first).rejects.toThrow("insufficient balance");
    await Promise.all([second, third]);
    expect(order).toEqual(["reserve", "independent", "settle", "release"]);
  });
  it.each(["P2034", "P2002"])("retries %s", code => {
    expect(retryableBillingConflict(new Prisma.PrismaClientKnownRequestError("conflict", { code, clientVersion: "6" }))).toBe(true);
  });
  it("retries PostgreSQL raw-query conflicts without retrying real billing errors", () => {
    expect(retryableBillingConflict(new Prisma.PrismaClientKnownRequestError("conflict", { code: "P2010", clientVersion: "6", meta: { code: "40001" } }))).toBe(true);
    expect(retryableBillingConflict(new Error("insufficient balance"))).toBe(false);
  });
});
