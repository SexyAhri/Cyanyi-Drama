import { z } from "zod";

const label = z.string().max(256).optional();
const common = {
  prompt: z.string().trim().min(1).max(64_000).describe("Complete generation prompt, preserving the requested subject and setting."),
  ratio: label.describe("Optional aspect ratio such as 16:9 or 1:1."),
  resolution: label.describe("Optional resolution such as 1080p or 2k."),
  format: label.describe("Optional output format."),
};
export const imageToolInputSchema = z.object({ ...common,
  count: z.number().int().min(1).max(4).optional().describe("Number of images, from 1 to 4."),
  quality: label, style: label,
}).strict();
export const videoToolInputSchema = z.object({ ...common, duration: label.describe("Optional duration in seconds, such as 5s or 10s.") }).strict();

const image = z.object({ url: z.string().min(1), width: z.number().positive().optional(), height: z.number().positive().optional(), format: z.string().optional() }).passthrough();
// Keep task identity and extra provider metadata for existing result cards/recovery.
export const imageToolOutputSchema = z.object({ status: z.literal("success"), mediaTaskId: z.string().min(1), images: z.array(image).min(1) }).passthrough();
export const videoToolOutputSchema = z.object({ status: z.literal("success"), mediaTaskId: z.string().min(1), url: z.string().min(1) }).passthrough();
