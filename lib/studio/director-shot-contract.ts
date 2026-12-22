import { z } from "zod";
import type { StoryboardPanelRecord } from "@/lib/novel/domain-types";
import type { directorShotSchema } from "@/lib/prompts/schemas";

const id = z.string().trim().min(1).max(256);
const base = z.object({
  episodeId: id, panelId: id, version: z.number().int().nonnegative(), updatedAt: z.iso.datetime(),
});
const brief = base.extend({
  actor: id.optional(), instruction: z.string().trim().min(1).max(4000),
  channelId: id, model: z.string().trim().min(1).max(512), locale: z.enum(["en","zh"]),
});
const changes = z.object({
  cameraMove: z.string().trim().min(1).max(800).optional(),
  performance: z.string().trim().min(1).max(1200).optional(),
  sound: z.string().trim().min(1).max(800).optional(),
  videoDirection: z.string().trim().min(1).max(3000).refine(v => !/【(?:声音与台词|声音与台词结束)】|\[(?:End )?Sound and speech\]/i.test(v)).optional(),
}).strict().refine(value => Object.keys(value).length > 0);
export const shotAction = z.discriminatedUnion("action", [
  base.extend({ action: z.literal("inspect") }),
  brief.extend({ action: z.literal("estimate") }),
  brief.extend({ action: z.literal("preview"), key: id }),
  base.extend({ action: z.literal("apply"), actor: id.optional(), changes }),
  base.extend({ action: z.literal("undo") }),
]);
export type ShotAction = z.infer<typeof shotAction>;
export type Direction = z.infer<typeof directorShotSchema>;
export type ShotChanges = z.infer<typeof changes>;
export type ShotQuote = { key: string; models: { name: string; amount: string }[] };
export type ShotResponse = { undo?: boolean; quote?: ShotQuote; direction?: Direction; saved?: boolean };
export class ShotEditError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

type Panel = Pick<StoryboardPanelRecord, "description" | "cameraMove" | "characters" | "durationSeconds" |
  "sfxCues" | "actingNotes" | "videoPrompt">;

export function performanceOf(panel: Panel, actor?: string): string {
  if (!actor) return panel.description ?? "";
  const cast = panel.actingNotes?.characters;
  if (!Array.isArray(cast)) return "";
  const action = cast.find(c => c?.name === actor)?.action;
  return typeof action === "string" ? action : "";
}

export function appendVideoDirection(original: string | null, adjustment: string) {
  const text = original ?? "";
  const soundAt = text.search(/(?:^|\n)(?:【声音与台词】|\[Sound and speech\])/u);
  const prefix = soundAt < 0 ? text : text.slice(0, soundAt);
  const sound = soundAt < 0 ? "" : text.slice(soundAt).trimStart();
  return [prefix.trimEnd(), adjustment, sound].filter(Boolean).join("\n");
}

// Deliberately omit dialogue, asset associations and all unselected fields.
export function shotUpdate(panel: Panel, actor: string | undefined, edit: ShotChanges) {
  if (actor && !panel.characters.includes(actor)) throw new ShotEditError("当前镜头中没有这位角色。");
  if (edit.performance && panel.characters.length && !actor) throw new ShotEditError("请指定要调整表演的角色。");
  const original = panel.actingNotes ?? {};
  const cast: unknown[] = Array.isArray(original.characters) ? [...original.characters] : [];
  if (edit.performance && actor) {
    const index = cast.findIndex(c => c && typeof c === "object" && "name" in c && c.name === actor);
    if (index < 0) cast.push({ name: actor, action: edit.performance });
    else cast[index] = { ...cast[index] as object, action: edit.performance };
  }
  return {
    ...(edit.cameraMove ? { cameraMove: edit.cameraMove } : {}),
    ...(edit.performance && actor ? { actingNotesJson: JSON.stringify({ ...original, characters: cast }) } : {}),
    ...(edit.performance && !actor ? { description: edit.performance } : {}),
    ...(edit.sound ? { sfxCuesJson: JSON.stringify([...panel.sfxCues, {
      startSecond: 0, endSecond: panel.durationSeconds, type: "foley", description: edit.sound,
    }]) } : {}),
    ...(edit.videoDirection ? { videoPrompt: appendVideoDirection(panel.videoPrompt, edit.videoDirection), videoPromptDesignJson: null } : {}),
  };
}
