"use client";

import { Box, Boxes, ChevronRight, LoaderCircle, MapPin, UserRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { loadStudioAssetCatalog } from "../api";
import { AssetEntityDialog, assetKindLabel } from "../assets/asset-dialogs";
import { assetImageState, buildAllAssetEntities, referencedAssets } from "../assets/asset-view-model";
import type { ProjectAssetCatalog, StudioLocale, StudioStoryboardPanel } from "../types";
import { peekStudioCache } from "../request-cache";
import { getStudioCopy } from "../i18n";

const assetIcons = { character: UserRound, location: MapPin, prop: Box };

export function ShotAssets({
  projectId, panel, locale, revision, onOpen,
}: {
  projectId: string;
  panel: StudioStoryboardPanel;
  locale: StudioLocale;
  revision: string;
  onOpen: (id: string) => void;
}) {
  const en = locale === "en";
  const [catalog, setCatalog] = useState(() => peekStudioCache<ProjectAssetCatalog>(
    `/api/projects/${encodeURIComponent(projectId)}/asset-catalog`,
  ));
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    loadStudioAssetCatalog(projectId, controller.signal).then(data => {
      if (!controller.signal.aborted) setCatalog(data);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [projectId, revision, attempt]);
  const entities = useMemo(() => catalog ? buildAllAssetEntities(catalog) : [], [catalog]);
  const refs = referencedAssets(entities, panel);
  if (!refs.length) return null;
  return (
    <section className="min-w-0">
      <h3 className="mb-2 flex min-h-8 items-center gap-2 text-sm font-semibold">
        <Boxes className="size-4 text-muted-foreground" />
        {getStudioCopy(locale).shotAssets}
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{refs.length}</span>
      </h3>
      {error ? <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
        {error}<Button size="sm" variant="outline" onClick={() => setAttempt(i => i + 1)}>{en ? "Retry" : "重试"}</Button>
      </div> : !catalog ? <LoaderCircle className="size-4 animate-spin" /> : (
        <div className="grid min-w-0 gap-1">
          {refs.map(({ name, kind, entity }) => {
            if (!entity) return <AssetEntityDialog key={kind + name}
              kind={kind} initialName={name} projectId={projectId} locale={locale} onCreated={onOpen}
              onCompleted={() => setAttempt(i => i + 1)} />;
            const { preview, selected } = assetImageState(entity);
            const Icon = assetIcons[kind];
            return (
              <button key={kind + name} type="button" onClick={() => onOpen(entity.id)}
                title={entity.name}
                className="group/asset flex w-full min-w-0 items-center gap-3 rounded-md py-1.5 pr-1 text-left transition-colors hover:bg-muted/65 focus-visible:ring-2 focus-visible:ring-ring">
                {preview?.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={preview.url} alt="" className="h-12 w-16 shrink-0 rounded-md border bg-muted object-contain @min-[110rem]:h-16 @min-[110rem]:w-24" />
                ) : (
                  <span className="grid h-12 w-16 shrink-0 place-items-center rounded-md border border-dashed bg-muted/35 text-muted-foreground @min-[110rem]:h-16 @min-[110rem]:w-24">
                    <Icon className="size-5" strokeWidth={1.5} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{entity.name}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{assetKindLabel(locale, kind)}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground group-hover/asset:text-foreground">
                  {selected ? en ? "Change" : "更换" : preview ? en ? "Choose" : "选用" : en ? "Add" : "补图"}
                  <ChevronRight className="size-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
