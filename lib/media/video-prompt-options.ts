import { z } from "zod";

export class StoryboardPromptDesignError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

// Only local validation hints. Never include provider output or the user's script.
export class VideoPromptConstraintError extends StoryboardPromptDesignError {}

export const videoPromptOptionsSchema = z.object({
  style: z.enum(["auto", "narrative", "timeline"]),
  operation: z.enum(["redesign", "refine", "shorten"]),
  selection: z.object({
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
  }).strict().optional(),
  instruction: z.string().trim().max(600).optional(),
  target: z.object({
    channelId: z.string().trim().min(1).max(200),
    model: z.string().trim().min(1).max(200),
    durationSeconds: z.number().int().min(1).max(600).optional(),
    resolution: z.string().trim().min(1).max(48).optional(),
  }).strict().optional(),
}).strict();

export type VideoPromptOptions = z.infer<typeof videoPromptOptionsSchema>;

const editSchema = z.object({
  kind: z.literal("video"),
  currentPrompt: z.string().max(12000).optional(),
  videoOptions: videoPromptOptionsSchema,
}).refine(({ currentPrompt = "", videoOptions: { operation, selection } }) => {
  if (operation !== "refine")
    return !selection && (operation === "redesign" || !!currentPrompt.trim());
  // The browser reports UTF-16 offsets into the untrimmed draft.
  if (!selection || selection.start >= selection.end || selection.end > currentPrompt.length) return false;
  const splitsPair = (i: number) => i > 0 && (currentPrompt.codePointAt(i - 1) ?? 0) > 0xffff;
  return !splitsPair(selection.start) && !splitsPair(selection.end)
    && !!currentPrompt.slice(selection.start, selection.end).trim();
});

// Also validate generic workflow steps, which bypass the dedicated design endpoint.
export function parseVideoPromptOptions(input: Record<string, unknown>): VideoPromptOptions | undefined {
  if (input.videoOptions === undefined) return undefined;
  const parsed = editSchema.safeParse(input);
  if (!parsed.success || input.action === "review-video")
    throw Object.assign(new Error(input.locale === "en"
      ? "Check the design mode, selected text and video settings."
      : "请检查设计模式、所选文字和视频规格。"), { status: 400 });
  return parsed.data.videoOptions;
}
