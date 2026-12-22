import { z } from "zod";
import { storySetupSchema } from "@/lib/studio/production-input";
import type { StudioLocale } from "../types";
import { describeSetup, setupBrief } from "./script-setup-data";

const reviewSchema = z.object({
  production: z.object({ model: z.string().optional(), storySetup: storySetupSchema }),
});

export function DirectorSetupReview({ value, locale }: { value: unknown; locale: StudioLocale }) {
  const review = reviewSchema.safeParse(value);
  if (!review.success) return null;
  const { model, storySetup } = review.data.production;
  return (
    <div className="min-w-0 space-y-1.5 rounded-lg bg-muted/60 p-3 text-xs leading-5 wrap-anywhere">
      <p className="font-medium">{describeSetup(storySetup, locale)}</p>
      {model && <p className="text-muted-foreground">{model}</p>}
      <details>
        <summary className="cursor-pointer text-foreground">{locale === "en" ? "Review submitted setup" : "核对本次设定"}</summary>
        <p className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap text-muted-foreground">{setupBrief(storySetup, locale)}</p>
      </details>
    </div>
  );
}
