import type { VideoModel, VideoPrice, VideoService } from "./contract";

const commonRatios = ["16:9", "9:16", "1:1", "4:3", "3:4"];
const frames = { maxImages: 2, lastFrame: true, audio: true, audioControl: true };
const miniSource = "https://platform.minimax.cn/docs/pricing/overview";
const klingSource = "https://kling.ai/dev/pricing";

function seconds(min: number, max: number) {
  return [5, ...Array.from({ length: max - min + 1 }, (_, i) => min + i).filter(value => value !== 5)];
}

const kling: VideoService = {
  protocol: "kling-video", name: "可灵 Kling", baseUrl: "https://api-singapore.klingai.com",
  origins: ["https://api-beijing.klingai.com"], keyHint: "API Key 或 AccessKey:SecretKey",
  docs: "https://kling.ai/document-api/api/get-started/authentication",
  models: [
    {
      id: "kling-v3", name: "可灵 3.0", aliases: ["kling-v3.0"], ...frames,
      durations: seconds(3, 15), resolutions: ["720p", "1080p", "4k"], ratios: ["16:9", "9:16", "1:1"],
      price: {
        source: klingSource, note: "按 1 美元折合 7 元，默认有声，不含指定音色。",
        prices: {
          default: "0.882", "resolution=720p": "0.882", "resolution=1080p": "1.176", "resolution=4k": "2.94",
          "audioMode=none&resolution=720p": "0.588", "audioMode=none&resolution=1080p": "0.784",
        },
      },
    },
    {
      id: "kling-v2-6", name: "可灵 2.6", aliases: ["kling-v2.6"], ...frames,
      durations: [5, 10], resolutions: ["1080p", "720p"], ratios: ["16:9", "9:16", "1:1"],
      price: {
        source: klingSource, note: "按 1 美元折合 7 元，默认有声，不含指定音色。720p 仅支持无声单帧或文生视频。",
        prices: { default: "0.98", "resolution=720p": "0.294", "resolution=1080p": "0.98", "audioMode=none&resolution=1080p": "0.49" },
      },
    },
  ],
};

function h3(id: string, price768: string, other: string): VideoModel {
  const high = id === "MiniMax-H3";
  const resolution = high ? "2k" : "480p";
  return {
    id, name: id, ...frames, ratios: [...commonRatios, "21:9"],
    durations: seconds(id === "MiniMax-H3-Max" ? 5 : 4, 15), resolutions: ["768p", resolution],
    price: {
      source: miniSource, note: "按中国区输出视频秒数计费，首尾帧在免费图片额度内。",
      prices: { default: price768, "resolution=768p": price768, ["resolution=" + resolution]: other },
    },
  };
}

function hailuo(id: string): VideoModel {
  const fast = id.endsWith("-Fast");
  const old = id === "MiniMax-Hailuo-02";
  const prices: VideoPrice["prices"] = {
    default: fast ? "1.35" : "2", "duration=10": fast ? "2.25" : "4",
    "duration=6&resolution=1080p": fast ? "2.31" : "3.5",
  };
  if (old) {
    prices["duration=6&resolution=512p"] = "0.6";
    prices["duration=10&resolution=512p"] = "1";
  }
  return {
    id, name: id.replace("MiniMax-Hailuo-", "海螺 "), maxImages: 1, minImages: fast ? 1 : 0,
    resolutions: old ? ["768p", "1080p", "512p"] : ["768p", "1080p"], durations: [6, 10],
    durationsByResolution: { "1080p": [6] },
    price: { source: miniSource, unit: "request", note: "按中国区每条视频计费，默认 768p 6 秒，1080p 仅支持 6 秒。", prices },
  };
}

const minimax: VideoService = {
  protocol: "minimax-video", name: "MiniMax 海螺", baseUrl: "https://api.minimax.cn",
  origins: ["https://api.minimaxi.com", "https://api.minimax.io"],
  docs: "https://platform.minimax.cn/docs/api-reference/video-generation-v2-create",
  models: [
    h3("MiniMax-H3", "0.5", "0.8"), h3("MiniMax-H3-Highspeed", "0.4", "0.26"),
    h3("MiniMax-H3-Lite", "0.26", "0.16"), h3("MiniMax-H3-Max", "0.5", "0.33"),
    hailuo("MiniMax-Hailuo-2.3"), hailuo("MiniMax-Hailuo-2.3-Fast"), hailuo("MiniMax-Hailuo-02"),
  ],
};

function viduQ3(id: string, name: string, credits: Record<string, number>): VideoModel {
  const fast = id === "viduq3-pro-fast";
  const prices: VideoPrice["prices"] = { default: String(credits["720p"] / 32) };
  for (const [resolution, rate] of Object.entries(credits)) prices["resolution=" + resolution] = String(rate / 32);
  return {
    id, name, ...frames, ...(fast ? { minImages: 1, maxImages: 1, lastFrame: false } : {}),
    durations: seconds(1, 16), resolutions: Object.keys(credits), ratios: commonRatios,
    price: { source: "https://platform.vidu.cn/docs/overview/pricing", note: "按中国区即时生成每秒积分计价，1 积分折合 0.03125 元。", prices },
  };
}

const vidu: VideoService = {
  protocol: "vidu-video", name: "Vidu", baseUrl: "https://api.vidu.cn",
  origins: ["https://api.vidu.com"], docs: "https://platform.vidu.cn/docs/api-reference/video-models/vidu-q3/text-to-video",
  models: [
    viduQ3("viduq3-pro", "Vidu Q3 Pro", { "720p": 20, "1080p": 24, "540p": 9 }),
    viduQ3("viduq3-turbo", "Vidu Q3 Turbo", { "720p": 12, "1080p": 13, "540p": 7 }),
    viduQ3("viduq3-pro-fast", "Vidu Q3 Pro Fast", { "720p": 12, "1080p": 15 }),
  ],
};

// The first rate includes audio. A second rate, where present, is for silent video.
function pixVerse(id: string, name: string, credits: Record<string, [number, number?]>): VideoModel {
  const yuan = (rate: number) => String(Number((rate * 7 / 225).toFixed(6)));
  const prices: VideoPrice["prices"] = { default: yuan(credits["720p"][0]) };
  for (const [resolution, [rate, silent]] of Object.entries(credits)) {
    prices["resolution=" + resolution] = yuan(rate);
    if (silent !== undefined) prices["audioMode=none&resolution=" + resolution] = yuan(silent);
  }
  return {
    id, name, durations: id === "pixverse-v7" ? seconds(3, 60) : seconds(1, 15),
    resolutions: Object.keys(credits), ratios: [...commonRatios, "2:3", "3:2", "21:9"],
    maxImages: 1, audio: true, audioControl: true,
    price: {
      source: "https://docs.platform.pixverse.ai/pixverse-api-pricing-2394995m0",
      note: "按每秒积分计费，默认有声。225 积分折合 1 美元，按 1 美元折合 7 元。", prices,
    },
  };
}

const pixverse: VideoService = {
  protocol: "pixverse-video", name: "PixVerse", baseUrl: "https://app-api.pixverse.ai",
  docs: "https://docs.platform.pixverse.ai/text-to-video-generation-13016634e0",
  models: [
    pixVerse("pixverse-v7", "PixVerse V7", { "720p": [16], "1080p": [32], "480p": [8], "2k": [60] }),
    pixVerse("pixverse-v6-max", "PixVerse V6 Max", { "720p": [15, 11], "1080p": [28, 22], "540p": [11, 9], "360p": [9, 6] }),
    pixVerse("pixverse-v6", "PixVerse V6", { "720p": [12, 9], "1080p": [23, 18], "540p": [9, 7], "360p": [7, 5] }),
  ],
};

export const asiaServices: VideoService[] = [kling, minimax, vidu, pixverse];
