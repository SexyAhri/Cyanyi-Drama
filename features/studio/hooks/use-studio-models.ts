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
    () =>
      models.filter((model) => model.type === "llm" || model.type === "text"),
    [models],
  );
  const imageModels = useMemo(
    () =>
      models.filter(
        (model) => model.type === "image" || model.modalities.includes("image"),
      ),
    [models],
  );
  const videoModels = useMemo(
    () =>
      models.filter(
        (model) => model.type === "video" || model.modalities.includes("video"),
      ),
    [models],
  );
  const audioModels = useMemo(
    () =>
      models.filter(
        (model) => model.type === "audio" || model.modalities.includes("audio"),
      ),
    [models],
  );
  const lipSyncModels = useMemo(
    () =>
      models.filter(
        (model) =>
          model.type === "lipsync" || model.modalities.includes("lipsync"),
      ),
    [models],
  );

  return {
    analysisModels,
    audioModels,
    error,
    imageModels,
    isLoading,
    lipSyncModels,
    models,
    refresh: () => load(undefined, true),
    videoModels,
  };
}
