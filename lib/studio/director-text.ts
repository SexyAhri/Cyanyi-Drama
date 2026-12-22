import { createHash } from "node:crypto";
import { withModelBilling } from "@/lib/billing/context";
import { priceUsage } from "@/lib/billing/pricing";
import { inputCharacterCount } from "@/lib/billing/usage";
import { resolveEpisodeTextProvider } from "@/lib/episodes/provider";
import { resolveBillingModel } from "@/lib/model-catalog/resolver";
import { applyConfiguredAgentPrompt, getConfiguredAgentForPrompt } from "@/lib/production-configuration/agents";
import type { ProductionConfigurationSnapshot } from "@/lib/production-configuration/contract";
import { captureTextOptions, withProductionConfiguration } from "@/lib/production-configuration/context";
import type { RenderedPrompt } from "@/lib/prompts";

type Provider = Awaited<ReturnType<typeof resolveEpisodeTextProvider>>;

/** Quote and execute with the same agent, scope and binding snapshots, including a configured fallback. */
export async function prepareDirectorText(
  owner: { userId: string; projectId: string; episodeId?: string },
  prompt: RenderedPrompt,
  configuration: ProductionConfigurationSnapshot,
  selection: { channelId: string; model: string },
  baseline: unknown,
) {
  const agent = getConfiguredAgentForPrompt(prompt, configuration);
  const configured = applyConfiguredAgentPrompt(prompt, configuration);
  const primary = { channelId: agent?.channelId || selection.channelId, model: agent?.model || selection.model };
  const choices = [primary];
  if (agent?.fallbackChannelId && agent.fallbackModel)
    choices.push({ channelId: agent.fallbackChannelId, model: agent.fallbackModel });
  const models = await Promise.all(choices.map(choice =>
    resolveBillingModel({ ...choice, userId: owner.userId, capability: "text" })));
  const inputCharacters = inputCharacterCount(configured.systemText + configured.text);
  const estimate = {
    key: createHash("sha256").update(JSON.stringify([owner, baseline, configured, configuration.sources, agent,
      models.map(m => [m.channelId, m.bindingId, m.bindingVersion, m.upstreamModel, m.priceVersion, m.rates])])).digest("hex"),
    models: models.map(m => ({ name: m.upstreamModel, amount: priceUsage(m.rates, {
      requests: 1, inputCharacters, inputTokens: inputCharacters * 3 + 256, outputTokens: 8192,
    }).amount.toString() })),
  };
  return {
    estimate,
    execute<T>(sourceType: string, sourceId: string, run: (provider: Provider) => Promise<T>) {
      return withModelBilling({
        ...owner, sourceType, sourceId, billingSnapshots: { schemaVersion: 1, models },
      }, async () => {
        const provider = await resolveEpisodeTextProvider({ ...owner, ...primary });
        return withProductionConfiguration(owner.userId, captureTextOptions(configuration, provider), () => run(provider));
      });
    },
  };
}
