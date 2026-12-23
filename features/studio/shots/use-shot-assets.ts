"use client";

import { useEffect, useMemo, useState } from "react";
import { loadStudioAssetCatalog } from "../api";
import { useAssetFill } from "../assets/asset-fill-actions";
import { assetImageState, buildAllAssetEntities, referencedAssets } from "../assets/asset-view-model";
import { useStudioCacheRevision } from "../hooks/use-studio-cache-revision";
import { getStudioCopy } from "../i18n";
import { peekStudioCache } from "../request-cache";
import { getAssetCatalogWorkflowRevision, getTaskOutputRevision } from "../stage-state";
import type { ProjectAssetCatalog, StudioLocale, StudioModelOption, StudioStoryboardPanel, WorkspaceSnapshot } from "../types";

export function useShotAssets(
  snapshot: WorkspaceSnapshot, panel: StudioStoryboardPanel | undefined, locale: StudioLocale,
  models: StudioModelOption[], onRefresh: () => Promise<unknown> | void,
) {
  const { project, tasks, workflows } = snapshot;
  const projectId = project.id;
  const cacheRevision = useStudioCacheRevision();
  const revision = getTaskOutputRevision(tasks.filter(task => task.kind === "image")) + getAssetCatalogWorkflowRevision(workflows);
  const [catalog, setCatalog] = useState(() => peekStudioCache<ProjectAssetCatalog>(
    `/api/projects/${encodeURIComponent(projectId)}/asset-catalog`,
  ));
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(value => value + 1);
  const hasRefs = !!(panel?.characters.length || panel?.locationName || panel?.props.length);
  useEffect(() => {
    if (!hasRefs) return;
    const controller = new AbortController();
    setError("");
    loadStudioAssetCatalog(projectId, controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : getStudioCopy(locale).loadFailed);
    });
    return () => controller.abort();
  }, [projectId, hasRefs, revision, attempt, cacheRevision, locale]);

  const entities = useMemo(() => catalog ? buildAllAssetEntities(catalog, project.config.artStyle, tasks) : [],
    [catalog, project.config.artStyle, tasks]);
  const refs = useMemo(() => {
    const seen = new Set<string>();
    return panel ? referencedAssets(entities, panel).filter(({ entity }) => {
      if (!entity) return true;
      const key = entity.kind + ":" + entity.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }) : [];
  }, [entities, panel]);
  const fill = useAssetFill({
    projectId, locale, models, tasks, config: project.config, onRefresh,
    entities: error ? [] : refs.flatMap(ref => ref.entity ? [ref.entity] : []),
  });
  const selection = JSON.stringify(refs.map(({ entity }) => entity && [entity.id, assetImageState(entity).selected?.assetId]));
  return { projectId, refs, tasks, selection, fill, error, retry, loading: !catalog, onRefresh, config: project.config };
}
