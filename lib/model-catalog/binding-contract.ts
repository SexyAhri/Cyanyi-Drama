import type { ChannelGroupInfo } from "@/lib/channel-groups/contract";

export type CatalogChoice = {
  id: string; key: string; name: string; capabilities: string[]; enabled: boolean; version: number;
};
export type BindingChoice = {
  id: string; channelId: string; channelName: string; group: ChannelGroupInfo; enabled: boolean; selected: boolean;
  upstream: string; capabilities: string[]; catalogModelId: string | null; bindingVersion: number;
};
export type BindingSelection = {
  action: "bind" | "unbind";
  bindingIds: string[];
  catalogModelId?: string;
  create?: { key: string; name: string };
};
export type BindingScheme = {
  capability: string; specKey: string; active: boolean; preset: boolean;
  rates: Array<{ unit: string; unitPrice: string }>;
};
export type BindingPreview = {
  revision: string;
  target: Pick<CatalogChoice, "key" | "name" | "capabilities" | "enabled">;
  catalog: BindingScheme[];
  channels: Array<BindingChoice & { prices: BindingScheme[]; canCopy: boolean }>;
  globalMultiplier: string;
};
export function supportsBinding(model: Pick<CatalogChoice, "capabilities">, binding: Pick<BindingChoice, "capabilities">) {
  return binding.capabilities.length > 0 && binding.capabilities.every(cap => model.capabilities.includes(cap));
}

export function indexBindings(choices: BindingChoice[]) {
  const bound = new Map<string, BindingChoice[]>();
  const available = new Map<string, BindingChoice[]>();
  for (const choice of choices) {
    if (choice.catalogModelId) {
      const rows = bound.get(choice.catalogModelId) ?? [];
      rows.push(choice);
      bound.set(choice.catalogModelId, rows);
    } else if (choice.selected) {
      const rows = available.get(choice.upstream) ?? [];
      rows.push(choice);
      available.set(choice.upstream, rows);
    }
  }
  return { bound, available };
}
