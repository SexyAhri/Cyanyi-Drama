import { describe, expect, it } from "vitest";
import { officialVideoServices } from "@/lib/providers/media/official/catalog";
import { withPricePresets, writableSpecKey } from "./model-schemes";
import { normalizePriceSpec, priceSpecsAmbiguous, selectPriceSpec } from "@/lib/model-catalog/specification";
import { pricePresets } from "./price-presets";
import { TOKEN_PRICE_UNITS, validatePricePlan } from "./pricing-contract";

const examples = {
  text: [
    "deepseek-v4.1-flash", "deepseek-v4-pro", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra", "gpt-6.2-astra",
    "grok-4.5", "grok-4.6", "grok-4.7", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro",
    "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-3.1-pro-preview", "gemini-3.5-flash-lite", "MiniMax-M4", "MiniMax-M3.1-Flash",
  ],
  image: [
    "gpt-image-1", "gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.6-flare", "grok-imagine-image",
    "grok-imagine-image-2.0", "grok-imagine-image-quality", "gemini-2.5-flash-image", "gemini-3-pro-image",
    "gemini-3.1-flash-image", "gemini-nano-banana-2.1", "gemini-nano-banana-3", "doubao-seedream-4-0-250828",
    "doubao-seedream-5-0-flash-260915",
  ],
  video: [
    ...officialVideoServices.flatMap(service => service.models.flatMap(model => [model.id, ...(model.aliases ?? [])])),
    "grok-imagine-video", "grok-imagine-video-1.5", "grok-imagine-video-1.5-lite", "doubao-seedance-2-0-260128",
    "doubao-seedance-2-0-fast-260128", "doubao-seedance-2-0-mini-260615", "doubao-seedance-2-5-260628",
    "doubao-seedance-2-5-flash-261115", "doubao-seedance-2-6-261215", "veo-3.1-generate-001",
    "veo-3.1-fast-generate-001", "veo-3.1-lite-generate-001",
  ],
  audio: ["speech-2.8-hd", "speech-2.8-turbo", "qwen-audio-3.0-tts-plus", "cosyvoice-v3.5-plus", "cosyvoice-v3.5-flash", "cosyvoice-v3-plus", "cosyvoice-v3-flash"],
};

describe("channel model price presets", () => {
  it("matches actual durations, units, aliases and manual exclusions", () => {
    const plans = pricePresets("MiniMax-Hailuo-2.3", "video");
    expect(selectPriceSpec(plans, { duration: "6s", resolution: "1080P" })?.rates).toEqual([{ unit: "request", unitPrice: "3.5" }]);
    expect(selectPriceSpec(plans, { durationSeconds: 10, resolution: "768p" })?.rates[0].unitPrice).toBe("4");
    expect(normalizePriceSpec("resolution=1080P&duration=6s")).toBe("duration=6&resolution=1080p");
    for (const raw of ["duration=0", "duration=06", "duration=-1", "duration=1.2s", "duration=s"]) {
      expect(() => normalizePriceSpec(raw)).toThrow();
    }
    expect(() => writableSpecKey("image", "duration=5")).toThrow();
    const pika = pricePresets("pika/pika-2.5/text-to-video", "video");
    expect(selectPriceSpec(pika, { resolution: "1080p", duration: "5s" })?.rates[0]).toEqual({ unit: "second", unitPrice: "0.63" });
    expect(selectPriceSpec(pika, { resolution: "1080p", duration: 10 })?.rates[0].unitPrice).toBe("0.42");
    const saved = { specKey: "duration=5", active: false, rates: [{ unit: "request", unitPrice: "0" }] };
    expect(selectPriceSpec(withPricePresets("pika-2.5", "video", [saved]), { resolution: "1080p", duration: "5s" })).toEqual(saved);
    expect(pricePresets("ray-3.2", "video").every(plan => plan.estimated)).toBe(true);
    expect(pricePresets("sora-2", "video")).toEqual([]);
    expect(pricePresets("sora-2-pro", "video")).toEqual([]);
    expect(pricePresets("v7", "video")).toEqual([]);
  });

  it("matches exact upstream names and supported capabilities only, returning independent rates", () => {
    for (const id of ["", "__proto__", "gpt", "custom/gpt-6.2-sol", "gpt-6.2-sol-special", "gpt-6.2"]) {
      expect(pricePresets(id, "text")).toEqual([]);
    }
    expect(pricePresets("gpt-image-2.5-flare", "text")).toEqual([]);
    expect(pricePresets("grok-imagine-video", "image")).toEqual([]);
    expect(pricePresets("grok-imagine-video", "video")[0].rates).toEqual([{ unit: "second", unitPrice: "0.49" }]);
    const draft = pricePresets(" DeepSeek-V4.1-Flash ", "text");
    draft[0].rates[0].unitPrice = "0";
    expect(pricePresets("deepseek-flash", "text")[0].rates[0].unitPrice).toBe("2");
  });

  it("returns a single default first and canonical, unambiguous additional specs with price sources", () => {
    for (const [capability, ids] of Object.entries(examples)) for (const id of ids) {
      const plans = pricePresets(id, capability);
      expect(plans[0]?.specKey, id).toBe("default");
      expect(new Set(plans.map(plan => plan.specKey)).size, id).toBe(plans.length);
      for (const plan of plans) {
        validatePricePlan(capability, plan.rates);
        expect(new URL(plan.source).protocol).toBe("https:");
        expect(plan.note.length).toBeGreaterThan(0);
        for (const rate of plan.rates) expect(rate.unitPrice).toMatch(/^\d+(?:\.\d+)?$/);
        expect(normalizePriceSpec(plan.specKey), id).toBe(plan.specKey);
        expect(plans.some(peer => priceSpecsAmbiguous(peer.specKey, plan.specKey)), id).toBe(false);
      }
    }
  });

  it.each([
    ["deepseek-v4.1-flash", ["2", "8", "0.04"]],
    ["gpt-6.1-terra", ["7", "35", "0.35", "8.75"]],
    ["gpt-6.2-sol", ["14", "70", "0.7", "17.5"]],
    ["gpt-6.3-astra", ["56", "280", "2.8", "70"]],
    ["grok-4.5", ["14", "42", "2.1"]],
    ["grok-4.6", ["14", "42", "3.5"]],
    ["grok-4.7", ["14", "42", "3.5"]],
  ] as const)("keeps standard and cache rates separate for %s", (id, expected) => {
    expect(pricePresets(id, "text")[0].rates).toEqual(expected.map((unitPrice, i) => ({ unit: TOKEN_PRICE_UNITS[i], unitPrice })));
  });

  it("matches production parameters and distinguishes calculated examples from flat tariffs", () => {
    const price = (id: string, capability: string, params: Record<string, string>) =>
      selectPriceSpec(pricePresets(id, capability), params)?.rates[0].unitPrice;
    expect(price("grok-imagine-image", "image", {})).toBe("0.14");
    expect(price("grok-imagine-image-quality", "image", { resolution: "2K" })).toBe("0.42");
    expect(price("grok-imagine-image-2.0", "image", { resolution: "2K", quality: "medium" })).toBe("0.56");
    expect(price("grok-imagine-image-2.0", "image", { resolution: "2k" })).toBe("0.42");
    expect(price("grok-imagine-video", "video", { resolution: "480p竖" })).toBe("0.35");
    expect(price("veo-3.1-fast-generate-001", "video", { audioMode: "none", resolution: "1080p" })).toBe("0.7");
    expect(price("veo-3.1-fast-generate-001", "video", { audioMode: "full", resolution: "1080p" })).toBe("0.84");
    expect(price("gpt-image-2.6-flare", "image", { quality: "medium" })).toBe("0.32");
    expect(price("gpt-image-2.5-flare", "image", { quality: "high" })).toBe("0.38");
    expect(pricePresets("gpt-image-2.5-flare", "image").every(plan => plan.estimated)).toBe(true);
    expect(pricePresets("doubao-seedance-2-0-260128", "video")[0].estimated).toBe(true);
    expect(pricePresets("grok-imagine-video", "video")[0].estimated).toBeFalsy();
    expect(pricePresets("speech-2.8-turbo", "audio")[0].rates).toEqual([{ unit: "1m_character", unitPrice: "200" }]);
  });
});
