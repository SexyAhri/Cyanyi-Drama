export const productionGoals = ["script", "board", "assets", "image", "video"] as const;
export type ProductionGoal = (typeof productionGoals)[number];
export type ProductionStage = ProductionGoal | "source";
export type ProductionTier = "economy" | "balanced" | "quality";

export function requestedGoal(instruction = ""): ProductionGoal {
  const textOnly = /只做文字|只做文本|仅文本|(?:别|不|禁止)(?:要|用|需要)?(?:做|制作|生成|用)?(?:生图|出图|图片|图像|分镜图|参考图)|(?:图片|生图|出图|分镜图|参考图)(?:和视频)?(?:都|先)?(?:不要|不用|不做|先别|别做)|text only|(?:no|without) images?/i.test(instruction);
  if (textOnly) return /(?:只做|到|止于)分场|break down script/i.test(instruction) ? "script" : "board";
  const stop = /(?:到|只做|只生成|止于|through |until |up to )\s*(?:本集)?(?:的)?(分镜设计|分镜图(?:片)?|分镜|分场|参考图|资产|视频|storyboard|images?|video)/i.exec(instruction);
  if (stop && !/不(?:要|用)?(?:做|制作|生成)?到/.test(instruction)) return requestedGoal(stop[1]);
  if (/(?:不|别).{0,4}视频|视频.{0,4}(?:不|别)|no video|without video/i.test(instruction)) return "image";
  if (/视频|video/i.test(instruction)) return "video";
  if (/分镜图|图片|出图|images?/i.test(instruction)) return "image";
  if (/角色图|场景图|参考图|资产|assets?/i.test(instruction)) return "assets";
  if (/分镜|拆镜|storyboard/i.test(instruction)) return "board";
  if (/分场|整理剧本|剧本整理|screenplay/i.test(instruction)) return "script";
  return "image";
}

export type ProductionChoice = {
  id: string;
  channelId: string;
  channel: string;
  channelGroup?: { id: string | null; name: string; multiplier: string };
  model: string;
  resolution?: string;
  structured: boolean;
  amount: string | null;
  requests: number;
  seconds: number;
  free: boolean;
  preferred: boolean;
};

export type ProductionStep = {
  stage: ProductionStage;
  done: boolean;
  count?: number;
  total?: number;
  pending?: number;
  reviewId?: string;
};

export type ProductionPlan = {
  episodeId: string;
  steps: ProductionStep[];
  next?: ProductionGoal;
  choices: ProductionChoice[];
  targets: string[];
  missingAssets: string[];
  reviewOnly?: string;
  targetLabels: string[];
  activity?: { type: "workflow" | "media"; ids: string[]; status: string; progress?: number;
    canCancel: boolean; canPause: boolean };
  failedCount: number;
  revision: string;
  available: string;
  budget: string | null;
};

export type ProductionPreview = {
  approval: string;
  requests: number;
  seconds: number;
  amount: string | null;
  warnings: string[];
  blockers: string[];
  resolution?: string;
};

export type ProductionResult = { submitted: number; failures: string[]; reused?: boolean };

function resolutionRank(label?: string) {
  if (!label) return 0;
  return /k$/i.test(label) ? Number.parseInt(label) * 540 : Number.parseInt(label) || 0;
}

/** Rank by quoted amount, configured preference and explicit capabilities, never price as a proxy for quality. */
export function chooseProductionTier(choices: ProductionChoice[], tier: ProductionTier) {
  const priced = choices.filter(choice => choice.amount !== null);
  const quality = (item: ProductionChoice) => resolutionRank(item.resolution) || Number(item.structured);
  return priced.sort((a, b) => {
    const cost = Number(a.amount) - Number(b.amount);
    const qualityFirst = quality(b) - quality(a) || a.requests - b.requests;
    const preference = Number(b.preferred) - Number(a.preferred);
    if (tier === "economy") return cost || qualityFirst || preference;
    if (tier === "quality") return qualityFirst || preference || cost;
    const distance = (item: ProductionChoice) => Math.abs(quality(item) - (/k$/i.test(item.resolution ?? "") ? 1080 : 720));
    const difference = distance(a) - distance(b);
    if (!a.resolution && !b.resolution) return preference || qualityFirst || cost;
    return preference || difference || cost;
  })[0];
}
