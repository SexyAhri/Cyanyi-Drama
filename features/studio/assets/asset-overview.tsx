"use client";

import { useEffect, useMemo, useState } from "react";
import { Box, CheckCircle2, LoaderCircle, MapPin, PackageOpen, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MediaTask } from "@/lib/media/task-contract";
import { loadStudioProductionData, loadStudioStoryboard } from "../api";
import type { StudioLocale } from "../types";
import { assetKindLabel } from "./asset-dialogs";
import { AssetFillActions, AssetFillButton, type AssetFill } from "./asset-fill-actions";
import {
  assetImageState, domainKinds, isAssetTaskActive, latestEntityTask, referencedAssets,
  type AssetFilter, type StudioAssetEntity,
} from "./asset-view-model";

export function useAssetOverview({
  entities, projectId, episodeId, tasks, filter,
}: {
  entities: StudioAssetEntity[];
  projectId: string;
  episodeId?: string;
  tasks: MediaTask[];
  filter: AssetFilter;
}) {
  const [usage, setUsage] = useState<{ episodeId: string; rows: Parameters<typeof referencedAssets>[1][] }>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (filter !== "episode" || !episodeId) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    setUsage(undefined);
    Promise.all([
      loadStudioProductionData(projectId, episodeId, signal),
      loadStudioStoryboard(projectId, episodeId, signal),
    ]).then(([data, board]) => {
      if (signal.aborted) return;
      setUsage({ episodeId, rows: [...data.clips, ...(board.storyboard?.panels ?? [])] });
    }).catch(reason => { if (!signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [episodeId, filter, projectId, revision]);
  const episodeAssets = useMemo(() => usage && usage.episodeId === episodeId && new Set(usage.rows.flatMap(item =>
    referencedAssets(entities, item).flatMap(ref => ref.entity ? [ref.entity.id] : []),
  )), [entities, episodeId, usage]);

  const items = useMemo(() => entities.map(entity => ({
    entity, task: latestEntityTask(entity, tasks), ...assetImageState(entity),
  })), [entities, tasks]);
  const groups = {
    all: items,
    missing: items.filter(item => !item.preview),
    failed: items.filter(item => item.task?.status === "failed"),
    episode: items.filter(item => episodeAssets && episodeAssets.has(item.entity.id)),
  };
  return {
    groups,
    episodeLoaded: Boolean(episodeAssets),
    pending: filter === "episode" && !episodeAssets,
    error,
    retry: () => setRevision(value => value + 1),
  };
}

type Overview = ReturnType<typeof useAssetOverview>;

export function AssetFilters({
  groups, locale, filter, onFilter, hasEpisode, episodeLoaded,
}: {
  groups: Overview["groups"];
  locale: StudioLocale;
  filter: AssetFilter;
  onFilter: (value: AssetFilter) => void;
  hasEpisode: boolean;
  episodeLoaded: boolean;
}) {
  const en = locale === "en";
  const labels = {
    all: en ? "All" : "全部",
    missing: en ? "No image" : "缺图",
    failed: en ? "Failed" : "失败",
    episode: en ? "This episode" : "本集",
  };
  return (
    <div role="group" aria-label={en ? "Filter assets" : "筛选资产"}
      className="flex min-w-0 flex-wrap items-center gap-0.5 @min-[52rem]/assets:ml-4">
      {(Object.keys(groups) as AssetFilter[]).map(value => value !== "episode" || hasEpisode ? (
        <Button key={value} type="button" size="sm" variant={value === filter ? "secondary" : "ghost"}
          className={cn("gap-1.5 px-2.5 @max-[22rem]/assets:gap-1 @max-[22rem]/assets:px-1.5", value === filter ? "bg-accent text-primary hover:bg-accent" : "text-muted-foreground")}
          aria-pressed={value === filter} onClick={() => onFilter(value)}>
          {labels[value]}
          {(value !== "episode" || episodeLoaded) && (
            <span className="text-xs tabular-nums text-muted-foreground">{groups[value].length}</span>
          )}
        </Button>
      ) : null)}
    </div>
  );
}

const kindIcons = { character: UserRound, location: MapPin, prop: Box };

export function AssetOverview({
  overview, filter, locale, onSelect, fill,
}: {
  fill: AssetFill;
  overview: Overview;
  filter: AssetFilter;
  locale: StudioLocale;
  onSelect: (entity: StudioAssetEntity) => void;
}) {
  const en = locale === "en";
  const { groups, pending, error, retry } = overview;
  const sections = domainKinds.map(kind => ({
    kind, items: groups[filter].filter(item => item.entity.kind === kind),
  })).filter(group => group.items.length);

  return (
    <div data-asset-overview key={filter} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-3 pb-8 @min-[70rem]/assets:pt-5">
      {fill.targets.length > 0 && <div className="mb-3 flex min-w-0 flex-wrap items-center justify-end gap-2">
        <AssetFillActions fill={fill} overview />
      </div>}
      {pending ? error ? (
        <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
          {error}<Button size="sm" variant="outline" onClick={retry}>{en ? "Retry" : "重试"}</Button>
        </div>
      ) : <LoaderCircle className="mx-1 size-5 animate-spin" /> : !sections.length ? (
        <div role="status" className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <PackageOpen className="size-5" />
          {filter === "missing" ? en ? "All assets have images" : "所有资产都有图片"
            : filter === "failed" ? en ? "No failed images" : "暂无失败项"
            : filter === "episode" ? en ? "No assets linked to this episode" : "本集还没有关联资产"
            : en ? "Add a character, location or prop" : "先添加角色、场景或道具"}
        </div>
      ) : (
        <div className={cn(
          "grid items-start gap-7 @min-[96rem]/assets:gap-12 @min-[120rem]/assets:gap-16",
          sections.length === 3 && "@min-[70rem]/assets:grid-cols-3",
          sections.length === 2 && "@min-[48rem]/assets:grid-cols-2",
        )}>
          {sections.map(({kind, items}) => {
            const Icon = kindIcons[kind];
            return (
              <section key={kind} className="studio-enter @container/group min-w-0">
                <h2 className="mb-2 flex items-center gap-2 pl-1 text-sm font-semibold @min-[70rem]/assets:mb-3 @min-[70rem]/assets:text-base">
                  <Icon className="size-4 text-muted-foreground" />
                  {assetKindLabel(locale, kind)}
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">{items.length}</span>
                </h2>
                <div className="grid gap-x-6 gap-y-1 @min-[43rem]/group:@max-[70rem]/assets:grid-cols-2 @min-[51rem]/group:grid-cols-2 @min-[77rem]/group:grid-cols-3 @min-[112rem]/group:grid-cols-4">
                  {items.map(({ entity, preview, selected, task }) => {
                    const sending = fill.sending.includes(entity.id);
                    const active = isAssetTaskActive(task) || fill.queued(entity.id) || sending;
                    const failure = !preview && !active && fill.errors.get(entity.id);
                    const failed = !!failure || task?.status === "failed";
                    const canFill = !preview && !active;
                    const description = entity.visualProfile?.spec.visualIdentity || entity.description;
                    const status = sending ? en ? "Sending" : "提交中"
                      : active ? en ? "Generating" : "生成中" : failed ? en ? "Last attempt failed" : "上次生成失败"
                      : selected ? en ? "In use" : "已选用" : preview ? en ? "Choose image" : "待选用" : en ? "No image" : "缺图";
                    return (
                      <div key={entity.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center">
                        <button type="button" aria-label={entity.name + " · " + status}
                          title={entity.name} onClick={() => onSelect(entity)}
                          className="group/item flex min-w-0 items-center gap-3 rounded-lg p-1 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @min-[32rem]/group:gap-4 @min-[32rem]/group:py-2">
                          <span className="grid aspect-[3/2] w-[28%] max-w-44 shrink-0 place-items-center overflow-hidden rounded-md bg-muted/65 text-muted-foreground @min-[25rem]/group:aspect-video">
                            {preview?.url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img alt="" loading="lazy" className="size-full object-contain" src={preview.url} />
                            ) : active ? <LoaderCircle className="size-5 animate-spin" /> : <Icon className="size-5 opacity-60 @min-[32rem]/group:size-6" strokeWidth={1.5} />}
                          </span>
                          <span className="grid min-w-0 flex-1 gap-1.5 @min-[32rem]/group:gap-2">
                            <span className="flex min-w-0 items-center gap-3">
                              <span className="min-w-0 truncate text-sm font-semibold @min-[32rem]/group:text-base">{entity.name}</span>
                              {(!canFill || failed) && <span className={cn("inline-flex items-center gap-1 text-xs text-muted-foreground group-hover/item:text-foreground",
                                active && "text-status-running", failed && "text-destructive")}>
                                {!active && !failed && selected && <CheckCircle2 className="size-3.5 text-status-success" />}
                                {status}
                              </span>}
                            </span>
                            {description && <span className="line-clamp-2 text-xs leading-5 wrap-anywhere text-muted-foreground @min-[32rem]/group:text-sm @min-[32rem]/group:leading-6">{description}</span>}
                          </span>
                        </button>
                        {canFill && <AssetFillButton fill={fill} entity={entity} failed={failed} />}
                        {failure && <div role="alert" className="col-span-2 text-xs wrap-anywhere text-destructive">{failure}</div>}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
