"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { modelQuoteHint } from "@/lib/model-catalog/quote-hints";
import { ModelSelect } from "../components/model-select";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import { getStudioCopy } from "../i18n";
import type { StudioLocale, StudioMediaTask, StudioModelOption } from "../types";
import { assetKindLabel } from "./asset-dialogs";
import { missingAssetGroups, readyToFill, submitMissingAssets, type AssetModelChoices, type AssetModels, type FillGroup } from "./asset-fill";
import type { StudioAssetEntity } from "./asset-view-model";

export function useAssetFill({
  projectId, locale, entities, tasks, models, config, onRefresh,
}: {
  projectId: string;
  locale: StudioLocale;
  entities: StudioAssetEntity[];
  tasks: StudioMediaTask[];
  models: StudioModelOption[];
  config: AssetModels;
  onRefresh: () => Promise<unknown> | void;
}) {
  const [choices, setChoices] = useState<AssetModelChoices>({});
  const [sending, setSending] = useState<string[]>([]);
  const [accepted, setAccepted] = useState(new Map<string, string>());
  const [errors, setErrors] = useState(new Map<string, string>());
  const lock = useRef(false);
  const copy = getStudioCopy(locale);
  const en = locale === "en";
  // Bridge the gap between HTTP acceptance and the first workspace poll containing the task.
  const queued = (id: string) => accepted.has(id);
  useEffect(() => {
    if (!accepted.size) return;
    const currentTasks = new Set(tasks.map(task => task.id));
    const pending = new Map([...accepted].filter(([, id]) => !currentTasks.has(id)));
    if (pending.size !== accepted.size) setAccepted(pending);
  }, [accepted, tasks]);
  useEffect(() => {
    if (!accepted.size) return;
    // A refresh already in progress during submission can return an earlier snapshot.
    const timer = window.setTimeout(() => {
      setAccepted(new Map());
      void onRefresh();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [accepted, onRefresh]);
  const groups = missingAssetGroups(entities.filter(item => !queued(item.id)), tasks, models, config, choices);
  const targets = groups.flatMap(group => group.targets);
  const busy = sending.length > 0;

  function choose(group: FillGroup, id: string) {
    setChoices(current => ({ ...current, ...Object.fromEntries(group.kinds.map(kind => [kind, id])) }));
  }

  async function submit(one?: StudioAssetEntity) {
    const selected = one ? groups.filter(group => group.targets.includes(one)).map(group => ({ ...group, targets: [one] })) : groups;
    if (lock.current || !selected.length || !selected.every(readyToFill)) return;
    lock.current = true;
    const requested = selected.flatMap(group => group.targets);
    setSending(requested.map(item => item.id));
    try {
      const result = await submitMissingAssets(projectId, selected, copy.actionFailed);
      setAccepted(current => new Map([...current, ...result.accepted]));
      setErrors(current => {
        const next = new Map(current);
        for (const target of requested) next.delete(target.id);
        for (const [id, message] of result.failed) next.set(id, message);
        return next;
      });
      const summary = [
        result.submitted && copy.batchGenerated.replace("{count}", String(result.submitted)),
        result.skipped && (en ? "Skipped " + result.skipped : "已跳过 " + result.skipped + " 项"),
        result.failed.size && (en ? "Failed " + result.failed.size : "提交失败 " + result.failed.size + " 项"),
      ].filter(Boolean).join(" · ");
      if (result.failed.size) {
        const first = requested.find(item => result.failed.has(item.id));
        toast.warning(summary, { description: first && first.name + " · " + result.failed.get(first.id) });
      } else toast.success(summary);
      await onRefresh();
    } finally {
      lock.current = false;
      setSending([]);
    }
  }

  return { groups, targets, busy, sending, queued, errors, submit, choose, models, locale };
}

export type AssetFill = ReturnType<typeof useAssetFill>;

export function AssetFillButton({ fill, entity, failed }: {
  fill: AssetFill; entity: StudioAssetEntity; failed: boolean;
}) {
  const group = fill.groups.find(item => item.targets.includes(entity));
  const en = fill.locale === "en";
  const action = failed ? en ? "Retry" : "重试" : en ? "Fill" : "补图";
  return (
    <Button size="sm" type="button" variant="ghost" aria-label={action + " · " + entity.name}
      className="px-2 text-xs text-primary"
      disabled={fill.busy || !group || !readyToFill({ ...group, targets: [entity] })}
      onClick={() => void fill.submit(entity)}>
      <ImagePlus />{action}
    </Button>
  );
}

export function AssetFillActions({ fill, overview = false }: { fill: AssetFill; overview?: boolean }) {
  const { groups, targets, busy, models, locale } = fill;
  const en = locale === "en";
  const copy = getStudioCopy(locale);
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);
  if (!targets.length) return null;
  if (!models.length) return <span role="status" className="text-xs text-muted-foreground">
    {en ? "No image model available. Contact an administrator." : "暂无可用图片模型，请联系管理员开通。"}
  </span>;

  async function submitAll() {
    if (overview && !await confirm({
      title: en ? "Fill missing images in this view?" : "补齐当前筛选范围内的缺图？",
      description: [
        targets.map(target => target.name).join(en ? ", " : "、"),
        en ? "One image per asset. Each request uses the selected model’s price." : "每项生成一张，按所选模型价格计费。",
      ].join("\n\n"),
      confirmLabel: (en ? "Generate " : "确认补图 · ") + targets.length,
    })) return;
    await fill.submit();
  }

  return (
    <>
      {groups.map(group => {
        const label = groups.length > 1
          ? group.kinds.map(kind => assetKindLabel(locale, kind)).join(" / ") : copy.imageModel;
        const price = group.model && modelQuoteHint(group.model, en, "image");
        return <div key={group.kinds.join("-")} className="flex min-w-0 flex-[1_1_15rem] flex-wrap items-center gap-x-2 gap-y-1 sm:max-w-sm @max-[34rem]/shot-assets:order-last @max-[34rem]/shot-assets:basis-full @max-[34rem]/shot-assets:max-w-none">
          {groups.length > 1 && <span className="text-xs text-muted-foreground">{label}</span>}
          <div className="min-w-0 flex-[1_1_9rem]">
            <ModelSelect ariaLabel={label} models={models} disabled={busy} size="sm" showChannelInTrigger
              placeholder={copy.imageModel} value={group.model?.id ?? ""} onChange={id => fill.choose(group, id)} />
          </div>
          {price && <span className="text-xs text-muted-foreground tabular-nums">{price}</span>}
        </div>;
      })}
      {(overview || targets.length > 1) && <Button type="button" size="sm" variant="outline"
        disabled={busy || !groups.every(readyToFill)} onClick={() => void submitAll()}>
        {busy ? <LoaderCircle className="animate-spin" /> : <ImagePlus />}
        {en ? "Fill missing" : "一键补图"} · {targets.length}
      </Button>}
      {confirmationDialog}
    </>
  );
}
