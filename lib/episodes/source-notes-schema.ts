import { z } from "zod";

const entry = z.object({ name: z.string().min(1), details: z.string().min(1) });
const briefEntry = entry.extend({ name: entry.shape.name.max(60), details: entry.shape.details.max(160) });
const ruleFields = z.record(z.string(), z.string());
const ruleTextFields = new Set(["name", "title", "rule", "details", "description", "text", "content"]);
export const ManuscriptNotesPromptSchema = z.object({
  summary: z.string().min(1).max(1200),
  characters: z.array(briefEntry).max(10), locations: z.array(briefEntry).max(10), props: z.array(briefEntry).max(10),
  rules: z.array(z.string().min(1).max(160)).max(8),
});
export const ManuscriptNotesSchema = z.object({
  summary: z.string().min(1),
  characters: z.array(entry),
  locations: z.array(entry),
  props: z.array(entry),
  rules: z.array(z.string().min(1)),
});
export const AdaptationNotesSchema = z.object({ notes: z.string().min(1).max(1600) });
export const SourceNotesSchema = z.union([ManuscriptNotesPromptSchema, AdaptationNotesSchema]);

export function normalizeManuscriptNotes(value: unknown, mergeSources?: readonly z.infer<typeof ManuscriptNotesSchema>[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const notes: Record<string, unknown> = { ...value };
  if (mergeSources) {
    for (const field of ["characters", "locations", "props", "rules"] as const) {
      if (field in notes) continue;
      const entries = mergeSources.flatMap(source => source[field].map(item => [JSON.stringify(item), item] as const));
      notes[field] = [...new Map(entries).values()];
    }
  }
  if (Array.isArray(notes.rules)) {
    notes.rules = notes.rules.map((rule: unknown) => {
      const fields = ruleFields.safeParse(rule);
      if (!fields.success) return rule;
      const parts = Object.entries(fields.data).flatMap(([field, text]) => {
        const content = text.trim();
        if (!content) return [];
        return [ruleTextFields.has(field) ? content : `${field}：${content}`];
      });
      return parts.length ? parts.join("；") : rule;
    });
  }
  return notes;
}
