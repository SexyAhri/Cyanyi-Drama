"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { loadStudioModels } from "../api";
import type { StudioModelOption } from "../types";
import { peekStudioCache } from "../request-cache";

export function useStudioModels() {
  const [models, setModels] = useState<StudioModelOption[]>(() => peekStudioCache<StudioModelOption[]>("/studio/model-options") ?? []);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => !peekStudioCache("/studio/model-options"));

  const load = useCallback(async (signal?: AbortSignal, force = false) => {
    setIsLoading(!peekStudioCache("/studio/model-options"));
    setError(null);
    try {
      const result = await loadStudioModels(signal, force);
      if (!signal?.aborted) setModels(result);
    } catch (requestError) {
      if (!signal?.aborted) {
        setError(
          requestError instanceof Error ? requestError.message : "请求失败",
        );
      }
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const analysisModels = useMemo(
    () => models.filter(model => model.type === "llm" || model.type === "text"), [models],
  );
  const mediaModels = useMemo(() => {
    function options(capability: string) {
      return models.filter(model => model.type === capability || model.modalities.includes(capability))
        .map(model => model.type === capability ? model : { ...model, priceCapability: capability });
    }
    return { imageModels: options("image"), videoModels: options("video"), audioModels: options("audio"), lipSyncModels: options("lipsync") };
  }, [models]);
  return {
    analysisModels,
    ...mediaModels,
    error,
    isLoading,
    models,
    refresh: () => load(undefined, true),
  };
}
