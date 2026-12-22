import { z } from "zod";
import { requestedEpisode } from "./director-intent";

export const categories = ["characters", "relationships", "timeline", "props", "clues", "visuals", "preferences"] as const;
export type MemoryCategory = typeof categories[number];
export type MemoryEntry = {
  category: MemoryCategory;
  origin: "script" | "plan" | "asset" | "config";
  text: string;
  episode?: number;
  line?: number;
  version?: number;
};
export type ContinuityEpisode = {
  id: string;
  number: number;
  name: string;
  hasScript: boolean;
  downstream: string[];
  canUndo: boolean;
};
export type ContinuityOverview = {
  revision: string;
  episodes: ContinuityEpisode[];
  memory: MemoryEntry[];
  writable: boolean;
};

const number = z.number().int().positive();
const original = z.string().min(2).max(400);
const revision = z.string().length(64);
const selection = z.object({
  start: number, end: number, revision, instruction: z.string().trim().max(8000),
  channelId: z.string().min(1), model: z.string().min(1), locale: z.enum(["zh", "en"]),
});
export type ContinuitySelection = z.infer<typeof selection>;
export const continuityAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("locate"), episode: number, line: number, revision }).strict(),
  selection.extend({ action: z.literal("estimate") }).strict(),
  selection.extend({ action: z.literal("diagnose"), key: revision }).strict(),
  z.object({
    action: z.literal("apply"), episode: number, revision, original,
    replacement: z.string().trim().min(1).max(800),
  }).strict(),
  z.object({ action: z.literal("undo"), episode: number, revision }).strict(),
]);
export type ContinuityAction = z.infer<typeof continuityAction>;
export const diagnosisSchema = z.object({
  issues: z.array(z.object({
    category: z.enum(categories), severity: z.enum(["error", "warning", "suggestion"]),
    episode: number, original, replacement: z.string().trim().min(1).max(800),
    relatedEpisode: number, evidence: original, reason: z.string().trim().min(1).max(450),
  }).strict()).max(16),
}).strict();
export type ContinuityIssue = z.infer<typeof diagnosisSchema>["issues"][number] & {
  line: number; relatedLine: number;
};
export type ContinuityEstimate = {
  key: string; models: { name: string; amount: string }[]; sampled: number[]; count: number;
};

export class ContinuityError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export type ScriptLine = { line: number; content: string };
export function surroundingLines(script: string, line: number): ScriptLine[] {
  const lines = script.split("\n");
  if (line > lines.length) throw new ContinuityError("未找到原文行，请刷新资料。");
  const begin = Math.max(0, line - 3);
  return lines.slice(begin, line + 2).map((content, index) => ({ line: begin + index + 1, content }));
}

export function requestedReviewRange(text: string): [number, number] | undefined {
  const first = /(?:前\s*([0-9零〇一二三四五六七八九十百千两]+)\s*集|first\s+(\d+)\s+episodes)/i.exec(text);
  const span = /(?:第\s*|episodes?\s*)?([0-9零〇一二三四五六七八九十百千两]+)\s*集?\s*(?:至|到|[-–—~～]|through)\s*第?\s*([0-9零〇一二三四五六七八九十百千两]+)\s*集/i.exec(text)
    ?? /episodes?\s+(\d+)\s*(?:to|through|[-–])\s*(\d+)/i.exec(text);
  const numbers = Array.from(text.matchAll(/第\s*[0-9零〇一二三四五六七八九十百千两]+\s*集|episode\s+\d+/gi), m => requestedEpisode(m[0])!);
  const start = first ? 1 : span ? requestedEpisode("第" + span[1] + "集") : numbers[0];
  const end = first ? requestedEpisode("第" + (first[1] ?? first[2]) + "集") : span
    ? requestedEpisode("第" + span[2] + "集") : numbers.at(-1);
  if (start && end) return [Math.min(start, end), Math.max(start, end)];
}

export function uniqueTextOffset(content: string, quote: string) {
  const start = content.indexOf(quote);
  if (start < 0 || content.lastIndexOf(quote) !== start || !quote.trim())
    throw new ContinuityError("引文无法唯一定位，请重新检查或扩大原文范围。");
  return start;
}

export function reviseExcerpt(content: string, original: string, replacement: string) {
  const offset = uniqueTextOffset(content, original);
  if (original === replacement) throw new ContinuityError("新稿和原文一致。");
  return content.slice(0, offset) + replacement + content.slice(offset + original.length);
}

export type ReviewScript = { episode: number; excerpts: string[]; sampled: boolean };
export function sampleScripts(inputs: { episode: number; text: string }[], limit = 48000): ReviewScript[] {
  const budget = Math.floor(limit / Math.max(1, inputs.length) / 2);
  return inputs.map(({ episode, text }) => {
    const sampled = text.length > budget * 2;
    return { episode, sampled, excerpts: sampled ? [text.slice(0, budget), text.slice(-budget)] : [text] };
  });
}

// Both excerpts must be exact, unique and actually sent to the reviewer.
export function locateIssues(
  issues: z.infer<typeof diagnosisSchema>["issues"], scripts: ReviewScript[], full: Map<number, string>,
): ContinuityIssue[] {
  const locate = (episode: number, fragment: string) => {
    const content = full.get(episode);
    if (!content || !scripts.find(s => s.episode === episode)?.excerpts.some(excerpt => excerpt.includes(fragment)))
      throw new ContinuityError("检查结果没有对应的原文证据，请缩小范围后重试。");
    const offset = uniqueTextOffset(content, fragment);
    return content.slice(0, offset).split("\n").length;
  };
  return issues.map(issue => {
    if (issue.original === issue.replacement || (issue.episode === issue.relatedEpisode && issue.original === issue.evidence))
      throw new ContinuityError("检查结果缺少可核对的差异，请重试。");
    return { ...issue, line: locate(issue.episode, issue.original), relatedLine: locate(issue.relatedEpisode, issue.evidence) };
  });
}
