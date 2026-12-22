import type { VideoModel, VideoService } from "./contract";

const runwayPricing = "https://docs.dev.runwayml.com/guides/pricing/";
const pikaPricing = "https://dev.pika.art/models/pika/pika-2.5/text-to-video/pricing";
const landscapePortrait = ["16:9", "9:16"];

function ltxModel(
  version: "2.5" | "2.3",
  tier: "Fast" | "Pro",
  [hd, fullHd, qhd, uhd]: [string, string, string, string],
): VideoModel {
  return {
    id: `ltx-${version.replace(".", "-")}-${tier.toLowerCase()}`,
    name: `LTX ${version} ${tier}`,
    durations: tier === "Fast" ? [6, 8, 10, 12, 14, 16, 18, 20] : [6, 8, 10],
    durationsByResolution: tier === "Fast" ? { "1440p": [6, 8, 10], "4k": [6, 8, 10] } : undefined,
    resolutions: ["720p", "1080p", "1440p", "4k"],
    ratios: version === "2.5" ? [...landscapePortrait, "1:1", "3:2", "2:3"] : landscapePortrait,
    maxImages: 2, lastFrame: true, audio: true, audioControl: true,
    price: {
      source: "https://docs.ltx.io/pricing",
      note: "按成片秒数和分辨率计费，含音频。按 1 美元折合 7 元换算。",
      prices: {
        default: hd, "resolution=720p": hd, "resolution=1080p": fullHd,
        "resolution=1440p": qhd, "resolution=4k": uhd,
      },
    },
  };
}

export const westServices: VideoService[] = [
  {
    protocol: "runway-video", name: "Runway",
    baseUrl: "https://api.dev.runwayml.com/v1",
    docs: "https://docs.dev.runwayml.com/api/",
    models: [
      {
        id: "gen4.5", name: "Runway Gen-4.5", maxImages: 1,
        durations: [5, 2, 3, 4, 6, 7, 8, 9, 10], resolutions: ["720p"], ratios: landscapePortrait,
        price: {
          source: runwayPricing, note: "每秒 12 积分，每积分 0.01 美元，按 1 美元折合 7 元换算。",
          prices: { default: "0.84" },
        },
      },
      {
        id: "gen4_turbo", name: "Runway Gen-4 Turbo", minImages: 1, maxImages: 1,
        durations: [5, 10], resolutions: ["720p"], ratios: [...landscapePortrait, "4:3", "3:4", "1:1", "21:9"],
        price: {
          source: runwayPricing, note: "图生视频每秒 5 积分，每积分 0.01 美元，按 1 美元折合 7 元换算。",
          prices: { default: "0.35" },
        },
      },
    ],
  },
  {
    protocol: "luma-video", name: "Luma",
    baseUrl: "https://agents.lumalabs.ai/v1",
    docs: "https://docs.agents.lumalabs.ai/guides/videos/generation/",
    models: [
      {
        id: "ray-3.2", name: "Luma Ray 3.2", maxImages: 2, lastFrame: true,
        durations: [5, 10], resolutions: ["720p", "1080p", "540p", "360p"],
        ratios: [...landscapePortrait, "3:4", "1:1", "4:3", "21:9"],
        price: {
          source: "https://docs.agents.lumalabs.ai/guides/pricing/",
          // https://lumalabs.ai/pricing — Plus is a benchmark, not a universal API rate.
          note: "按 SDR 每段积分和 Plus 月付 30 美元/万积分估算，每积分约 0.021 元。API 实际单价由账户合同决定。",
          estimated: true, unit: "request",
          prices: {
            default: "2.10",
            "duration=5&resolution=360p": "0.42", "duration=10&resolution=360p": "1.26",
            "duration=5&resolution=540p": "1.05", "duration=10&resolution=540p": "3.15",
            "duration=5&resolution=720p": "2.10", "duration=10&resolution=720p": "6.30",
            "duration=5&resolution=1080p": "8.40", "duration=10&resolution=1080p": "25.20",
          },
        },
      },
    ],
  },
  {
    protocol: "pika-video", name: "Pika",
    baseUrl: "https://api.dev.pika.art/v1/media",
    docs: "https://dev.pika.art/models/pika/pika-2.5/text-to-video",
    models: [
      {
        id: "pika-2.5", aliases: ["pika/pika-2.5/text-to-video", "pika/pika-2.5/image-to-video"],
        name: "Pika 2.5", maxImages: 1, durations: [5, 10],
        resolutions: ["720p", "1080p", "480p"], ratios: [...landscapePortrait, "4:3", "1:1", "4:5", "5:2"],
        price: {
          source: pikaPricing, note: "1080p 的 5 秒和 10 秒单价分别为 0.09 和 0.06 美元/秒，按 1 美元折合 7 元换算。",
          prices: {
            default: "0.28", "resolution=480p": "0.14", "resolution=720p": "0.28",
            "resolution=1080p": "0.42", "duration=5&resolution=1080p": "0.63",
          },
        },
      },
      {
        id: "pikaframes", aliases: ["pika/pikaframes/image-to-video"],
        name: "Pika 2.5 Keyframe", minImages: 2, maxImages: 2, lastFrame: true,
        durations: [5, 1, 2, 3, 4, 6, 7, 8, 9, 10], resolutions: ["720p", "1080p"],
        price: {
          source: pikaPricing, note: "首尾帧过渡按秒计费，按 1 美元折合 7 元换算。",
          prices: { default: "0.28", "resolution=720p": "0.28", "resolution=1080p": "0.42" },
        },
      },
    ],
  },
  {
    protocol: "ltx-video", name: "LTX",
    baseUrl: "https://api.ltx.io/v2",
    docs: "https://docs.ltx.io/api-documentation/api-reference/async-video-generation/submit-image-to-video",
    models: [
      ltxModel("2.5", "Fast", ["0.63", "0.91", "1.33", "2.10"]),
      ltxModel("2.5", "Pro", ["0.84", "1.19", "1.75", "2.73"]),
      ltxModel("2.3", "Fast", ["0.21", "0.42", "0.84", "1.68"]),
      ltxModel("2.3", "Pro", ["0.28", "0.56", "1.12", "2.24"]),
    ],
  },
];
