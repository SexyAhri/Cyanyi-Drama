"use client";

import { useEffect, useMemo, useState } from "react";
import {
  storySetupSchema, studioProductionOptionsSchema, type StorySetup, type StudioProductionOptions,
} from "@/lib/studio/production-input";
import type { ProductionDeliverableCatalog, WorkspaceSnapshot } from "../types";
import type { ProjectDraft } from "../writing/project-start";
import { DEFAULT_SETUP } from "./script-setup-data";

type SessionSetup = { saved?: StorySetup; options: StudioProductionOptions };

export function readDirectorSetup(key: string): SessionSetup {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? "{}");
    const saved = storySetupSchema.optional().safeParse(raw.saved);
    const options = studioProductionOptionsSchema.safeParse(raw.options);
    return { saved: saved.data, options: options.data ?? {} };
  } catch {
    return { options: {} };
  }
}

export function projectStorySetup(
  snapshot: WorkspaceSnapshot | null | undefined, saved?: StorySetup, draft?: ProjectDraft,
): StorySetup | undefined {
  const previous = snapshot?.workflows?.find(run => run.storySetup)?.storySetup;
  const initial = draft?.setup ?? saved ?? previous;
  if (!initial && !draft?.idea?.trim()) return undefined;
  return {
    ...(initial ?? DEFAULT_SETUP),
    storyIdea: draft?.idea ?? initial?.storyIdea ?? "",
    artStyle: snapshot?.project.config.artStyle || initial?.artStyle || DEFAULT_SETUP.artStyle,
  };
}

export function adoptedEpisodeSetup(
  catalog: ProductionDeliverableCatalog | null, episodeId?: string,
): StorySetup | undefined {
  if (!catalog || !episodeId) return;
  for (const row of catalog.deliverables) {
    if (row.supersededAt || !["approved", "locked"].includes(row.status) ||
      row.payload.packageFormat !== "cyanyi-story-package-v1") continue;
    const adoption = row.payload.adoption as { episodeIds?: unknown } | undefined;
    if (!Array.isArray(adoption?.episodeIds) || !adoption.episodeIds.includes(episodeId)) continue;
    const parsed = storySetupSchema.safeParse(row.payload.setup);
    if (parsed.success) return parsed.data;
  }
}

export type DirectorSetup = ReturnType<typeof useDirectorSetup>;

export function useDirectorSetup(
  owner: string, projectId: string, snapshot: WorkspaceSnapshot | null | undefined,
  draft: ProjectDraft, onDraft: (value: ProjectDraft) => void,
  catalog: ProductionDeliverableCatalog | null, episodeId?: string,
) {
  const key = "studio:director:" + encodeURIComponent(owner) + ":" + encodeURIComponent(projectId);
  const [session, setSession] = useState(() => readDirectorSetup(key));
  const [discussion, setDiscussion] = useState<{ quote?: string }>();
  const original = !snapshot?.project.episodes.length;
  const adopted = useMemo(() => adoptedEpisodeSetup(catalog, episodeId), [catalog, episodeId]);
  const setup = projectStorySetup(snapshot, session.saved ?? adopted, original ? draft : undefined);
  const attached = session.options.storySetup;
  const options: StudioProductionOptions = attached
    ? { ...session.options, storySetup: { ...attached, artStyle: snapshot?.project.config.artStyle || attached.artStyle } }
    : session.options;

  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(session)); } catch { /* Remain usable in private browsing. */ }
  }, [key, session]);

  function apply(value: StorySetup, mode: "save" | "attach" | "discuss") {
    setSession(current => ({
      saved: value,
      options: {
        ...current.options,
        ...(mode !== "save" || current.options.storySetup ? { storySetup: value } : {}),
        ...(mode === "discuss" ? { discussionOnly: true } : {}),
      },
    }));
    if (original) onDraft({ ...draft, idea: undefined, setup: undefined });
    if (mode === "discuss") setDiscussion({});
  }

  function quote(text: string) {
    setSession(current => ({ ...current, options: { ...current.options, discussionOnly: true } }));
    setDiscussion({ quote: text });
  }

  function sourceFor(targetEpisodeId?: string) {
    if (targetEpisodeId === episodeId) return { setup, adopted };
    const source = adoptedEpisodeSetup(catalog, targetEpisodeId);
    return { setup: projectStorySetup(snapshot, session.saved ?? source), adopted: source };
  }

  function changeOptions(options: StudioProductionOptions) {
    setSession(current => ({ ...current, options }));
  }

  return {
    key, setup, adopted, options, changeOptions, apply, discussion, quote, sourceFor,
    originalIdea: original ? draft.idea : undefined,
  };
}
