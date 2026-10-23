import { describe, expect, it } from "vitest";
import { normalizePriceSpec, priceSpecMatches, selectPriceSpec } from "./specification";

describe("media price specifications", () => {
  it("canonicalizes condition ordering and rejects unknown or duplicate parameters", () => {
    expect(normalizePriceSpec("resolution=2k&quality=hd")).toBe("quality=hd&resolution=2k");
    for (const input of ["", "model=test", "resolution=", "resolution=1&resolution=2", "resolution=a=b"]) expect(() => normalizePriceSpec(input)).toThrow();
  });
  it("uses exact parameter matches, falling back only to an explicit default", () => {
    const fallback = { specKey: "default" }, hd = { specKey: "resolution=1080p" };
    expect(selectPriceSpec([fallback, hd], { resolution: "1080p" })).toBe(hd);
    expect(selectPriceSpec([fallback, hd], { resolution: "720p" })).toBe(fallback);
    expect(selectPriceSpec([hd], { resolution: "720p" })).toBeUndefined();
    expect(priceSpecMatches("quality=hd&resolution=2k", { quality: "hd" })).toBe(false);
  });
  it("keeps disabled specific prices selected and rejects ambiguous contracts", () => {
    const disabled = { specKey: "resolution=1080p", active: false };
    expect(selectPriceSpec([{ specKey: "default", active: true }, disabled], { resolution: "1080p" })).toBe(disabled);
    expect(() => selectPriceSpec([{ specKey: "resolution=2k" }, { specKey: "quality=hd" }], { resolution: "2k", quality: "hd" })).toThrow(/重叠/);
  });
});
