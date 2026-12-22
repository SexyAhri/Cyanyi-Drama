import { z } from "zod";

const label = z.string().trim().min(1).max(160);
const detail = z.string().trim().min(1).max(2000);
const number = z.number().int().positive().max(2147483647);

export const extensionEpisode = z.object({
  episodeNumber: number, title: label, summary: detail, endingHook: detail,
  plantedClue: detail, payoff: detail, questionRaised: detail, promisedPayoff: detail,
});
export const extensionProposal = z.object({
  arc: detail, continuity: detail, episodeOutlines: z.array(extensionEpisode).min(1).max(10),
});
const parameters = z.object({
  baseId: label, mode: z.enum(["continue", "season", "extra"]),
  direction: z.string().trim().max(4000), target: number, count: number.max(10),
  channelId: label, model: z.string().trim().min(1).max(512), locale: z.enum(["zh", "en"]),
});
const draftEdit = z.object({
  draftId: label, baseId: label, revision: label, proposal: extensionProposal,
});
export const extensionAction = z.discriminatedUnion("action", [
  parameters.extend({ action: z.literal("quote") }),
  parameters.extend({ action: z.literal("generate"), quote: label, requestId: z.uuid() }),
  draftEdit.extend({ action: z.literal("save") }),
  draftEdit.extend({ action: z.literal("append"), count: number.max(10) }),
  z.object({ action: z.literal("undo"), baseId: label }),
]);
export type ExtensionAction = z.infer<typeof extensionAction>;
export type ExtensionParameters = z.infer<typeof parameters>;
export type ExtensionProposal = z.infer<typeof extensionProposal>;
export type ExtensionQuote = { key: string; model: string; amount: string; fallback?: string; fallbackAmount?: string };
export type ExtensionDraft = Pick<ExtensionParameters, "mode" | "target" | "direction"> & {
  stale: boolean;
  id: string; proposal: ExtensionProposal; revision: string; model: string; createdAt: string;
};
export type ExtensionState = {
  baseId: string; version: number; title: string; planned: number; target?: number;
  pending: boolean;
  written: number; latest: string; drafts: ExtensionDraft[];
  undo?: { start: number; count: number };
  history: { id: string; version: number; title: string; state: string; count: number }[];
};

export type ExtensionResponse = { state?: ExtensionState | null; quote?: ExtensionQuote; draftId?: string };

export function extensionRangeIssues(proposal: ExtensionProposal, start: number, count: number) {
  return proposal.episodeOutlines.length === count &&
    proposal.episodeOutlines.every((row, i) => row.episodeNumber === start + i)
    ? [] : [{ path: "episodeOutlines", code: "outline_range", message: `必须连续输出第 ${start}–${start + count - 1} 集，每集一次` }];
}

export function parseEpisodeNumber(text: string): number | undefined {
  const value = text.trim().replaceAll("〇", "零");
  const digit = (s: string) => "零一二三四五六七八九".indexOf(s);
  if (/^\d+$/.test(value) || (/^[一二三四五六七八九][零一二三四五六七八九]+$/.test(value) && value.includes("零"))) {
    const n = Number(value.replace(/[零一二三四五六七八九]/g, d => String(digit(d))));
    return n > 0 && n <= 2147483647 ? n : undefined;
  }
  if (value === "两") return 2;
  // Units must descend. A gap between occupied positions is written with one 零.
  let rest = value.startsWith("十") ? "一" + value : value;
  let last = 0, result = 0;
  while (rest) {
    const part = /^(零?)([一二两三四五六七八九])([千百十]?)/.exec(rest);
    if (!part) return;
    const [, gap, d, unit] = part;
    const place = unit === "千" ? 1000 : unit === "百" ? 100 : unit === "十" ? 10 : 1;
    if ((last && place >= last) || Boolean(gap) !== (last > place * 10) || (d === "两" && place < 100)) return;
    result += (d === "两" ? 2 : digit(d)) * place;
    last = place;
    rest = rest.slice(part[0].length);
  }
  return result || undefined;
}

export function extensionDefaults(instruction: string, planned: number, savedTarget?: number) {
  const text = instruction.replace(/[\d零〇一二两三四五六七八九十百千]+(?=\s*集)/g,
    value => String(parseEpisodeNumber(value) ?? value));
  const total = text.match(/(?:扩(?:展|充|写)?[到至]|延长至|补齐至|目标(?:共)?|to)\s*(\d+)\s*(?:集|episodes?)/i)
    ?? text.match(/(?:到|至|共|总共|全剧|总计|total)\s*(\d+)\s*(?:集|episodes?)/i);
  const extra = text.match(/(?:加|追加|再写|补|增加|add)\s*(\d+)\s*(?:集|episodes?)/i);
  const first = text.match(/(?:(?:先|本次|本批)\s*(?:试排|排|预览|追加|加|补|写|生成)?|试排|preview)\s*(\d+)\s*(?:集|episodes?)/i);
  const goal = total && parseEpisodeNumber(total[1]);
  const added = extra && parseEpisodeNumber(extra[1]);
  const target = goal && goal > planned ? goal : added ? planned + added :
    savedTarget && savedTarget > planned ? savedTarget : planned + 5;
  const mode = /番外|外传|spin[- ]?off|special episode/i.test(instruction) ? "extra" :
    /续季|下一季|第[二三四五六七八九\d]+季|next season/i.test(instruction) ? "season" : "continue";
  return { target, mode, count: Math.min(10, parseEpisodeNumber(first?.[1] ?? "") ?? 5, Math.max(1, target - planned)) } as const;
}
