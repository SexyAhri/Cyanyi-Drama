"use client";

import { useEffect, useMemo, useState } from "react";

import type {
  ModelOption,
  RuntimeChannel,
} from "@/components/agent/shell";
import { inferModelCapabilities } from "@/lib/agent/provider-types";

const STORAGE_KEY = "agent-ui-runtime-connection";
const LEGACY_DEMO_MODEL_IDS = new Set([
  "openai/gpt-5-mini",
  "anthropic/claude-haiku-4.5",
]);

type RuntimeApiChannel = {
  group?: ModelOption["channelGroup"];
  id: string;
  name: string;
  protocol: RuntimeChannel["protocol"];
  models?: Array<ModelOption & { selected?: boolean }>;
};

export async function loadRuntimeChannels(signal?: AbortSignal) {
  const response = await fetch("/api/channels?purpose=use", { cache: "no-store", signal });
  if (!response.ok) throw new Error("模型列表加载失败");
  const payload = await response.json() as { channels: RuntimeApiChannel[] };
  const activeModels = payload.channels.flatMap((channel) =>
    (channel.models ?? [])
      .filter((model) => model.selected)
      .map((model) => ({
        ...model,
        channelGroup: channel.group,
        channelId: channel.id,
        channelName: channel.name,
        protocol: channel.protocol,
      })),
  );
  const activeRoutes = Object.fromEntries(
    payload.channels.map((channel) => [
      channel.id,
      {
        channelId: channel.id,
        channelName: channel.name,
        protocol: channel.protocol,
        baseUrl: "",
        apiKey: "",
        apiKeys: [],
      },
    ]),
  );

  return { models: normalizeRuntimeModels(activeModels), routes: activeRoutes };
}

export function useRuntimeConnection(initialModels: ModelOption[], userId?: string) {
  const storageKey = userId ? STORAGE_KEY + ":" + userId : null;
  const [models, setModels] = useState<ModelOption[]>(() =>
    normalizeRuntimeModels(initialModels),
  );
  const [selectedModel, setSelectedModel] = useState(
    getConversationModels(normalizeRuntimeModels(initialModels))[0]?.id ?? "",
  );
  const [channelRoutes, setChannelRoutes] = useState<
    Record<string, RuntimeChannel>
  >({});
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setModels([]);
    setChannelRoutes({});
    setSelectedModel("");
    setLoadedFor(null);

    void loadRuntimeChannels()
      .then(({ models: nextModels, routes }) => {
        if (cancelled) return;
        setModels(nextModels);
        setChannelRoutes(routes);
        const selected = storageKey ? window.localStorage.getItem(storageKey) : null;
        setSelectedModel((current) => {
          if (selected && nextModels.some(model => model.id === selected && isConversationModel(model))) return selected;
          return current && nextModels.some(
            (model) => model.id === current && isConversationModel(model),
          )
            ? current
            : (getConversationModels(nextModels)[0]?.id ?? "");
        });
        setLoadedFor(storageKey);
      })
      .catch(() => {
        // No model or route from another account may be used as a fallback.
        if (!cancelled) setChannelRoutes({});
      });
    return () => { cancelled = true; };
  }, [storageKey]);

  useEffect(() => {
    if (storageKey && loadedFor === storageKey && selectedModel)
      window.localStorage.setItem(storageKey, selectedModel);
  }, [storageKey, loadedFor, selectedModel]);

  const metadata = useMemo(() => {
    const selected = models.find((model) => model.id === selectedModel);
    const route = selected?.channelId
      ? channelRoutes[selected.channelId]
      : undefined;
    const protocol =
      route?.protocol || "openai-compatible";
    const modelRoutes = Object.fromEntries(
      models
        .filter((model) => model.channelId && channelRoutes[model.channelId])
        .map((model) => {
          const modelRoute = channelRoutes[model.channelId!];
          return [
            model.id,
            {
              model: model.modelId || model.id,
              channelId: modelRoute.channelId,
              protocol: modelRoute.protocol,
            },
          ];
        }),
    );

    return {
      protocol,
      model: selected?.modelId || selectedModel,
      modelKey: selectedModel,
      ...(selected?.channelId ? { channelId: selected.channelId } : {}),
      ...(Object.keys(modelRoutes).length > 0 ? { modelRoutes } : {}),
    };
  }, [
    channelRoutes,
    models,
    selectedModel,
  ]);

  return {
    metadata,
    models,
    selectedModel,
    setSelectedModel,
  };
}

function normalizeRuntimeModels(models: ModelOption[]) {
  return [
    ...new Map(
      models
        .filter(
          (model) =>
            Boolean(model.channelId) && !LEGACY_DEMO_MODEL_IDS.has(model.id),
        )
        .map((model) => [model.id, model]),
    ).values(),
  ];
}

function getConversationModels(models: ModelOption[]) {
  return models.filter(isConversationModel);
}

function isConversationModel(model: ModelOption) {
  const declaredModalities = model.capabilities?.modalities ?? [];
  const inferredModalities = inferModelCapabilities(
    model.modelId || model.id,
  ).modalities;
  const modalities = new Set([...declaredModalities, ...inferredModalities]);

  return !(["image", "video", "audio", "lipsync", "voicedesign"] as const).some(
    (modality) => modalities.has(modality),
  );
}
