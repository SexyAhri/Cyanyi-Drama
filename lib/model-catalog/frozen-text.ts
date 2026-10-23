import { currentModelBilling } from "@/lib/billing/context";
import { resolveEpisodeTextProvider } from "@/lib/episodes/provider";

/** Existing producer entry points must not reread an edited binding for queued work. */
export async function resolveFrozenTextProvider(input: Parameters<typeof resolveEpisodeTextProvider>[0]) {
  if (!currentModelBilling()?.billingSnapshots) return null;
  return resolveEpisodeTextProvider(input);
}
