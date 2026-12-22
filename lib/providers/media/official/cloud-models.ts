import type { VideoModel, VideoPrice, VideoService } from "./contract";

const ratios = ["16:9", "9:16", "1:1", "4:3", "3:4"];
const wideRatios = [...ratios, "21:9"];
const bailian = "https://help.aliyun.com/zh/model-studio/";
const jimeng = "https://docs.volcengine.com/docs/jimeng-ai/";

function wanDurations(max: number) {
  // The first entry is the default used when a request omits its duration.
  return [5, ...Array.from({ length: max - 1 }, (_, i) => i + 2).filter(value => value !== 5)];
}

function wan2(id: string, name: string): VideoModel {
  const image = id.includes("-i2v");
  const lastFrame = id === "wan2.7-i2v";
  const flash = id === "wan2.6-i2v-flash";
  const prices: VideoPrice["prices"] = flash ? {
    default: "0.3", "resolution=720p": "0.3", "resolution=1080p": "0.5",
    "audioMode=none&resolution=720p": "0.15", "audioMode=none&resolution=1080p": "0.25",
  } : { default: "0.6", "resolution=720p": "0.6", "resolution=1080p": "1" };

  return {
    id, name, ratios, durations: wanDurations(15), resolutions: ["720p", "1080p"],
    maxImages: lastFrame ? 2 : image ? 1 : 0, minImages: image ? 1 : 0, lastFrame,
    audio: true, audioControl: flash,
    price: {
      source: bailian + id.replace(".", "-"),
      note: flash ? "百炼北京区，默认有声，关闭音轨按无声价格计费" : "百炼北京区，按输出分辨率和时长计费",
      prices,
    },
  };
}

function jimengPrice(price: string): VideoPrice {
  return {
    source: jimeng + "jimeng-ai-video-generation-billing-instructions?lang=zh",
    note: "即梦 3.0 正在下线，仅适用于仍有调用权限的账号",
    prices: { default: price },
  };
}

export const cloudServices: VideoService[] = [
  {
    protocol: "wan-video", name: "通义万相 · 百炼",
    baseUrl: "https://dashscope.aliyuncs.com/api/v1",
    keyHint: "百炼北京区 API Key",
    docs: bailian + "wan3-video-generation-api-reference",
    models: [
      {
        id: "wan3.0-video", name: "万相 3.0", durations: wanDurations(30),
        resolutions: ["720p", "1080p", "480p"], ratios: wideRatios,
        maxImages: 10, lastFrame: true, audio: true, audioControl: true,
        price: {
          source: bailian + "wan3-0-video",
          note: "百炼北京区，文本或图片输入，按输出分辨率和时长计费，开关声音同价",
          prices: { default: "0.6", "resolution=480p": "0.3", "resolution=720p": "0.6", "resolution=1080p": "1.2" },
        },
      },
      { ...wan2("wan2.7-i2v", "万相 2.7 图生视频"), aliases: ["wan2.7-i2v-2026-04-25"] },
      { ...wan2("wan2.7-t2v", "万相 2.7 文生视频"), aliases: ["wan2.7-t2v-2026-06-12", "wan2.7-t2v-2026-04-25"] },
      wan2("wan2.6-i2v", "万相 2.6 图生视频"),
      wan2("wan2.6-i2v-flash", "万相 2.6 Flash 图生视频"),
      wan2("wan2.6-t2v", "万相 2.6 文生视频"),
    ],
  },
  {
    protocol: "hunyuan-video", name: "腾讯混元 · TokenHub",
    baseUrl: "https://tokenhub.tencentmaas.com/v1",
    keyHint: "腾讯云 TokenHub API Key",
    docs: "https://cloud.tencent.com/document/product/1823/137202",
    models: [{
      id: "hy-video-v1.5", name: "混元视频 1.5", durations: [5], resolutions: ["720p"], ratios,
      maxImages: 1,
      price: {
        source: "https://cloud.tencent.com/document/product/1823/130055",
        note: "混元 1.5 固定生成 5 秒 720p 视频，每秒 30,000 Token",
        prices: { default: "0.3" },
      },
    }],
  },
  {
    protocol: "jimeng-video", name: "即梦 · 火山引擎（下线中）",
    baseUrl: "https://visual.volcengineapi.com",
    keyHint: "AccessKeyId:SecretAccessKey（请确认账号仍有即梦 3.0 权限）",
    docs: jimeng + "jimeng-ai-video-generation-30-pro-interface-documentation?lang=zh",
    models: [
      {
        id: "jimeng_ti2v_v30_pro", name: "即梦 3.0 Pro", durations: [5, 10],
        resolutions: ["1080p"], ratios: wideRatios, maxImages: 1, price: jimengPrice("1"),
      },
      {
        id: "jimeng_t2v_v30", name: "即梦 3.0 文生视频", durations: [5, 10],
        resolutions: ["720p"], ratios: wideRatios, maxImages: 0, price: jimengPrice("0.28"),
      },
    ],
  },
];
