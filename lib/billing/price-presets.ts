import { officialVideoServices } from "@/lib/providers/media/official/catalog";
import { TOKEN_PRICE_UNITS } from "./pricing-contract";

export type PricePreset = {
  specKey: string;
  rates: { unit: string; unitPrice: string }[];
  source: string;
  note: string;
  estimated?: boolean;
};

// Static CNY reference rates. Keep this lookup private: channel selections own the model list.
const presets = new Map<string, PricePreset[]>();
const usd = "按 1 美元折合 7 元。";
const deepseek = "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/";
const openai = "https://developers.openai.com/api/docs/models/";
const imageGuide = "https://developers.openai.com/api/docs/guides/image-generation#calculating-costs";
const grok = "https://docs.grok.com/developers/pricing";
const gemini = "https://aistudio.google.com/docs/pricing";
const vertex = "https://cloud.google.com/model-garden/pricing";
const ark = "https://docs.volcengine.com/docs/ark/model-pricing?lang=zh";
const minimax = "https://platform.minimax.cn/docs/pricing/overview";
const bailian = "https://help.aliyun.com/zh/model-studio/model-pricing";

function tokens(models: string[], source: string, note: string, input: string, output: string, read: string, write?: string) {
  const rates = [input, output, read, ...(write ? [write] : [])].map((unitPrice, i) => ({ unit: TOKEN_PRICE_UNITS[i], unitPrice }));
  for (const model of models) presets.set("text:" + model, [{ specKey: "default", rates, source, note }]);
}

function media(
  capability: "image" | "video" | "audio", models: string[], source: string, note: string,
  prices: { default: string } & Record<string, string>, estimated = false, overrideUnit?: "request" | "second",
) {
  const unit = overrideUnit ?? { image: "image", video: "second", audio: "1m_character" }[capability];
  const specs = Object.entries(prices).map(([specKey, unitPrice]) => ({
    specKey, rates: [{ unit, unitPrice }], source, note, ...(estimated ? { estimated } : {}),
  }));
  for (const model of models) presets.set(capability + ":" + model, specs);
}

const peak = "采用高峰时段人民币价，未自动切换闲时半价。";
tokens(["deepseek-flash", "deepseek-v4.1-flash", "deepseek-v4.1-flash-1214", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp"], deepseek, "按 DeepSeek Flash 计价。" + peak, "2", "8", "0.04");
tokens(["deepseek-v4-pro", "deepseek-v4-pro-0813"], deepseek, peak, "9", "27", "0.3");
const standard = "标准短上下文档，缓存写入按 30 分钟计。" + usd;
tokens(["gpt-6.1-terra"], openai + "gpt-6.1-terra", standard, "7", "35", "0.35", "8.75");
tokens(["gpt-6.2-sol"], openai + "gpt-6.2-sol", standard, "14", "70", "0.7", "17.5");
for (const id of ["gpt-6.2-astra", "gpt-6.3-astra"]) tokens([id], openai + id, standard, "56", "280", "2.8", "70");
const grokText = "全球标准档，输入少于 20 万 Token。" + usd;
tokens(["grok-4.5"], grok, grokText, "14", "42", "2.1");
tokens(["grok-4.6", "grok-4.7"], grok, grokText, "14", "42", "3.5");
const googleText = "标准文本档，输入不超过 20 万 Token，不含缓存存储费。" + usd;
tokens(["gemini-2.5-flash"], vertex, googleText, "2.1", "17.5", "0.21");
tokens(["gemini-2.5-flash-lite"], gemini, googleText, "0.7", "2.8", "0.07");
tokens(["gemini-2.5-pro"], vertex, googleText, "8.75", "70", "0.875");
tokens(["gemini-3-flash-preview"], gemini, googleText, "3.5", "21", "0.35");
tokens(["gemini-3.1-flash-lite"], gemini, googleText, "1.75", "10.5", "0.175");
tokens(["gemini-3.1-pro-preview"], gemini, googleText, "14", "84", "1.4");
tokens(["gemini-3.5-flash-lite"], gemini, googleText, "2.1", "17.5", "0.21");
tokens(["minimax-m3.1-flash"], minimax, "中国区人民币价。", "1", "4", "0.1");
tokens(["minimax-m4"], minimax, "中国区人民币价。", "5", "20", "0.3");

// The image calculator reports output tokens, not a per-image tariff.
// USD 30/M output + USD 5/M text input, rounded up to a cent in CNY.
const openaiImage = "按 1024×1024、200 个文本 Token、无参考图估算，默认 high，向上取整到分。" + usd;
const high = { default: "0.38", "quality=high": "0.38", "quality=xhigh": "0.67", "quality=max": "1.49" };
media("image", ["gpt-image-2.5-flare", "gpt-image-2.5-sunburst"], imageGuide, openaiImage, {
  ...high, "quality=low": "0.05", "quality=medium": "0.10",
}, true);
media("image", ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"], imageGuide, openaiImage, {
  ...high, "quality=low": "0.19", "quality=medium": "0.32",
}, true);
const oldImage = "按 1024×1024 的输出样例估算，默认 medium，不含输入费用。" + usd;
media("image", ["gpt-image-2", "gpt-image-2-2026-04-21"], imageGuide, oldImage, {
  default: "0.371", "quality=low": "0.042", "quality=medium": "0.371", "quality=high": "1.477",
}, true);
media("image", ["gpt-image-1"], imageGuide, oldImage, {
  default: "0.294", "quality=low": "0.077", "quality=medium": "0.294", "quality=high": "1.169",
}, true);

const grokImage = "仅计输出图，不含参考图费用。" + usd;
media("image", ["grok-imagine-image"], grok, "1K、2K 同价。" + grokImage, { default: "0.14" });
const grokLow = { default: "0.28", "resolution=1.5k": "0.35", "resolution=2k": "0.42" };
media("image", ["grok-imagine-image-quality", "grok-imagine-image-pro"],
  "https://docs.grok.com/developers/migration/imagine-image-quality-nov-2",
  "上游转至 2.0 的 low 档，默认 1K。" + grokImage, grokLow);
media("image", ["grok-imagine-image-2.0"], grok, "默认 1K，未指定质量按 low 档。" + grokImage, {
  ...grokLow,
  "quality=low&resolution=1k": "0.28", "quality=low&resolution=1.5k": "0.35", "quality=low&resolution=2k": "0.42",
  "quality=medium&resolution=1k": "0.42", "quality=medium&resolution=1.5k": "0.49", "quality=medium&resolution=2k": "0.56",
});

const banana = "按 1K 起的官方单张折合价估算，不含输入、文字与思考费用。" + usd;
media("image", ["gemini-2.5-flash-image"], gemini, banana, { default: "0.273" }, true);
media("image", ["gemini-3-pro-image", "gemini-3-pro-image-preview"], gemini, banana, {
  default: "0.938", "resolution=4k": "1.68",
}, true);
media("image", ["gemini-3.1-flash-image", "gemini-3.1-flash-image-preview"], gemini, banana, {
  default: "0.469", "resolution=0.5k": "0.315", "resolution=2k": "0.707", "resolution=4k": "1.057",
}, true);
const bananaLatest = { default: "0.2352", "resolution=2k": "0.3528", "resolution=4k": "0.791" };
media("image", ["gemini-nano-banana-2.1"], gemini, banana, bananaLatest, true);
media("image", ["gemini-nano-banana-3"], gemini, banana, { ...bananaLatest, "resolution=8k": "2.3814" }, true);
media("image", ["doubao-seedream-4-0-250828", "doubao-seedream-4-0-260415", "doubao-seedream-4-0-20260415"], ark,
  "按实际输出张数计价。", { default: "0.2" });
media("image", ["doubao-seedream-5-0-flash-260915"], ark, "按实际输出张数计价。", { default: "0.12" });

const grokVideo = "默认 720p，按输出秒数计价，不含输入媒体费用。" + usd;
media("video", ["grok-imagine-video"], grok, grokVideo, {
  default: "0.49", "resolution=480p": "0.35", "resolution=720p": "0.49",
});
media("video", ["grok-imagine-video-1.5"], grok, grokVideo, {
  default: "0.98", "resolution=480p": "0.56", "resolution=1080p": "1.75",
});
media("video", ["grok-imagine-video-1.5-lite"], grok, grokVideo, {
  default: "0.21", "resolution=480p": "0.14", "resolution=1080p": "0.98",
});

const seedance = "按官方 16:9、5 秒、无视频输入样例折算，默认 720p。上游按视频 Token 结算。";
media("video", ["doubao-seedance-2-0-260128", "doubao-seedance-2-0"], ark, seedance, {
  default: "0.99", "resolution=480p": "0.46", "resolution=1080p": "2.48", "resolution=4k": "5.05",
}, true);
media("video", ["doubao-seedance-2-0-fast-260128", "doubao-seedance-2-0-fast"], ark, seedance, {
  default: "0.8", "resolution=480p": "0.37",
}, true);
media("video", ["doubao-seedance-2-0-mini-260615"], ark, seedance, {
  default: "0.5", "resolution=480p": "0.23",
}, true);
media("video", ["doubao-seedance-2-5-260628"], ark, seedance, {
  default: "1.51", "resolution=480p": "0.67", "resolution=1080p": "3.74", "resolution=4k": "6.03",
}, true);
media("video", ["doubao-seedance-2-5-flash-261115"], ark, seedance, {
  default: "0.99", "resolution=480p": "0.44",
}, true);
media("video", ["doubao-seedance-2-6-261215"], ark, seedance, {
  default: "1.51", "resolution=1080p": "3.74", "resolution=4k": "6.03",
}, true);

const veo = "默认按带声 720p 计价，关闭声音按无声档。" + usd;
media("video", ["veo-3.1-generate-001", "veo-3.1-generate-preview"], vertex, veo, {
  default: "2.8", "resolution=4k": "4.2",
  "audioMode=none&resolution=720p": "1.4", "audioMode=none&resolution=1080p": "1.4", "audioMode=none&resolution=4k": "2.8",
});
media("video", ["veo-3.1-fast-generate-001", "veo-3.1-fast-generate-preview"], vertex, veo, {
  default: "0.7", "resolution=1080p": "0.84", "resolution=4k": "2.1",
  "audioMode=none&resolution=720p": "0.56", "audioMode=none&resolution=1080p": "0.7", "audioMode=none&resolution=4k": "1.75",
});
media("video", ["veo-3.1-lite-generate-001", "veo-3.1-lite-generate-preview"], vertex, veo, {
  default: "0.35", "resolution=1080p": "0.56",
  "audioMode=none&resolution=720p": "0.21", "audioMode=none&resolution=1080p": "0.35",
});

const speech = "中国区每万字符价折成每百万字符。上游汉字按 2 字符计，本站按输入字数估算。";
media("audio", ["speech-2.8-hd", "speech-2.6-hd", "speech-02-hd", "speech-01-hd"], minimax, speech, { default: "350" }, true);
media("audio", ["speech-2.8-turbo", "speech-2.6-turbo", "speech-02-turbo", "speech-01-turbo"], minimax, speech, { default: "200" }, true);
media("audio", ["qwen-audio-3.0-tts-plus"], bailian, speech, { default: "140" }, true);
media("audio", ["cosyvoice-v3.5-plus"], bailian, speech, { default: "150" }, true);
media("audio", ["cosyvoice-v3.5-flash"], bailian, speech, { default: "80" }, true);
media("audio", ["cosyvoice-v3-plus", "cosyvoice-v2"], bailian, speech, { default: "200" }, true);
media("audio", ["cosyvoice-v3-flash"], bailian, speech, { default: "100" }, true);

/** Match only explicit upstream IDs and aliases, independent of the channel's transport provider. */
for (const service of officialVideoServices) {
  for (const model of service.models) {
    const price = model.price;
    if (!price) continue;
    const ids = [model.id, ...(model.aliases ?? [])].map(id => id.toLowerCase());
    media("video", ids, price.source, price.note, price.prices, price.estimated, price.unit);
  }
}

export function pricePresets(model: string, capability: string): PricePreset[] {
  const matches = presets.get(capability + ":" + model.trim().toLowerCase());
  return matches?.map(preset => ({ ...preset, rates: preset.rates.map(rate => ({ ...rate })) })) ?? [];
}
