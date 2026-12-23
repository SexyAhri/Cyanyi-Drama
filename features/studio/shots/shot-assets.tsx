"use client";

import { Box, Boxes, Check, ExternalLink, ImagePlus, LoaderCircle, MapPin, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { selectStudioAsset } from "../api";
import { AssetEntityDialog, GenerateAssetDialog, assetKindLabel } from "../assets/asset-dialogs";
import { assetModelPreference } from "../assets/asset-fill";
import { AssetFillActions, AssetFillButton } from "../assets/asset-fill-actions";
import { assetImageState, candidateSelection, isAssetTaskActive, latestEntityTask, type StudioAssetCandidate, type StudioAssetEntity } from "../assets/asset-view-model";
import { getStudioCopy } from "../i18n";
import type { useShotAssets } from "./use-shot-assets";

const assetIcons = { character: UserRound, location: MapPin, prop: Box };
type ShotAssetData = ReturnType<typeof useShotAssets>;
type Props = { data: ShotAssetData; onOpen: (id: string) => void };

export function ShotAssets({ data, onOpen }: Props) {
  const { refs, fill, tasks, projectId, loading, error, retry } = data;
  const { locale } = fill;
  const copy = getStudioCopy(locale);
  const en = locale === "en";
  const [pickerId, setPickerId] = useState("");
  const picker = refs.find(ref => ref.entity?.id === pickerId)?.entity;
  if (!refs.length) return null;
  return (
    <section className="@container/shot-assets min-w-0 border-t pt-3">
      <div className="mb-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="mr-auto flex min-h-8 items-center gap-2 text-sm font-semibold">
          <Boxes className="size-4 text-muted-foreground" />
          {copy.shotAssets}
          <span className="text-xs font-normal tabular-nums text-muted-foreground">{refs.length}</span>
        </h3>
        {!error && <AssetFillActions fill={fill} />}
      </div>
      {error ? <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
        {error}<Button size="sm" variant="outline" onClick={retry}>{copy.retry}</Button>
      </div> : loading ? <LoaderCircle aria-label={copy.shotAssets} className="size-4 animate-spin" /> : (
        <ul className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] items-start gap-x-5 gap-y-1 @min-[67rem]/shot-assets:grid-cols-5">
          {refs.map(({ name, kind, entity }) => {
            if (!entity) return <li key={kind + name} className="flex min-h-14 min-w-0 items-center">
              <AssetEntityDialog kind={kind} initialName={name} projectId={projectId} locale={locale} onCompleted={data.onRefresh} />
            </li>;
            const { preview, selected } = assetImageState(entity);
            const task = latestEntityTask(entity, tasks);
            const sending = fill.sending.includes(entity.id);
            const pending = isAssetTaskActive(task) || fill.queued(entity.id);
            const failure = !preview && !pending && !sending && fill.errors.get(entity.id);
            const failed = !!failure || task?.status === "failed";
            const Icon = assetIcons[kind];
            const action = selected ? en ? "Change" : "更换" : en ? "Choose" : "选用";
            const open = () => setPickerId(entity.id);
            return (
              <li key={kind + entity.id} className="min-w-0">
                <div className="flex min-w-0 items-center gap-1 rounded-md py-1">
                  <button type="button" onClick={open} title={entity.name}
                    aria-label={(en ? "View " : "查看") + entity.name}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left hover:bg-muted/65 focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-md border bg-muted/40 text-muted-foreground">
                      {preview?.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img alt="" className="size-full object-contain" src={preview.url} loading="lazy" />
                      ) : <Icon className="size-4" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{entity.name}</span>
                      <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                        {assetKindLabel(locale, kind)}
                        {selected && <Check className="size-3.5 text-status-success" aria-label={copy.selectedAsset} />}
                      </span>
                    </span>
                  </button>
                  {pending || sending ? (
                    <span role="status" className="inline-flex shrink-0 items-center gap-1 text-xs text-status-running">
                      <LoaderCircle className="size-3.5 animate-spin" />
                      {sending ? en ? "Sending" : "提交中" : en ? "Generating" : "生成中"}
                    </span>
                  ) : preview ? (
                    <Button size="sm" type="button" variant="ghost" aria-label={action + " · " + entity.name}
                      className="px-2 text-xs text-muted-foreground" onClick={open}>
                      {action}
                    </Button>
                  ) : <AssetFillButton fill={fill} entity={entity} failed={failed} />}
                </div>
                {failure && <div role="alert" className="text-xs wrap-anywhere text-destructive">{failure}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {picker && <ShotAssetPicker entity={picker} data={data} onOpen={onOpen} onClose={() => setPickerId("")} />}
    </section>
  );
}

function ShotAssetPicker({ data, entity, onOpen, onClose }: Props & {
  entity: StudioAssetEntity; onClose: () => void;
}) {
  const { fill, projectId, onRefresh, config } = data;
  const { locale, models } = fill;
  const en = locale === "en";
  const copy = getStudioCopy(locale);
  const [saving, setSaving] = useState(false);
  const { available } = assetImageState(entity);
  const active = isAssetTaskActive(latestEntityTask(entity, data.tasks)) ||
    fill.queued(entity.id) || fill.sending.includes(entity.id);
  async function choose(candidate: StudioAssetCandidate) {
    setSaving(true);
    try {
      await selectStudioAsset(projectId, candidateSelection(entity, candidate));
      toast.success(copy.assetSelected);
      onClose();
      await onRefresh();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : copy.actionFailed);
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle className="pr-6 wrap-anywhere">{entity.name} · {assetKindLabel(locale, entity.kind)}</DialogTitle>
          <DialogDescription>{available.length
            ? en ? "Choosing a new image changes the reference for all linked shots in this project." : "更换基准图会影响项目中引用该资产的所有镜头。"
            : entity.description || copy.noCandidates}</DialogDescription>
        </DialogHeader>
        {available.length > 0 && <ul className={available.length === 1 ? "" : "grid grid-cols-2 gap-3"}>
          {available.map(candidate => <li key={candidate.id}>
            <button type="button" disabled={saving || candidate.selected} onClick={() => void choose(candidate)}
              className="grid w-full gap-2 rounded-md text-left text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt={entity.name} src={candidate.url!} className="aspect-[4/3] max-h-[42dvh] w-full rounded-md border bg-muted object-contain" />
              <span className="inline-flex items-center gap-1 px-1 pb-1">
                {candidate.selected && <Check className="size-4 text-status-success" />}
                {candidate.selected ? copy.selectedAsset : en ? "Use this image" : "选为基准图"}
              </span>
            </button>
          </li>)}
        </ul>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => { onClose(); onOpen(entity.id); }}>
            <ExternalLink />{en ? "Manage asset" : "管理资产"}
          </Button>
          {models.length > 0 && !active && <GenerateAssetDialog models={models} preferredModel={assetModelPreference(entity.kind, config)}
            targets={[entity]} projectId={projectId} locale={locale} onCompleted={onRefresh}
            trigger={<Button type="button" disabled={saving}><ImagePlus />{en ? "Custom generation" : "自定义生成"}</Button>} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
