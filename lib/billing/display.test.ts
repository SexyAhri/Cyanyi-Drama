import { describe, expect, it } from "vitest";
import { formatAmount } from "./display";

describe("amount display in whole cents", () => {
  it.each([
    ["0", "0.00"],
    ["0.0001", "0.01"],
    ["0.120000", "0.12"],
    ["0.1201", "0.13"],
    ["0.121", "0.13"],
    ["0.999999", "1.00"],
    ["-0.121", "-0.13"],
    ["1e-18", "0.01"],
    ["1000000000000.010001", "1000000000000.02"],
    [7, "7.00"],
    [0.07, "0.07"],
    [null, "—"],
  ] as const)("displays %s as %s", (value, expected) => {
    expect(formatAmount(value)).toBe(expected);
  });
});
