"use client";
import { isAssetVisualProfileComplete } from "@/lib/assets/visual-profile";

import { LoaderCircle, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import { generateStudioAssetVisualProfilesBatch } from "../api";
import { ModelSelect } from "../components/model-select";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import { getStudioCopy } from "../i18n";
import type { StudioLocale, StudioModelOption } from "../types";
import type { StudioAssetEntity } from "./asset-view-model";

export function BatchVisualDesignDialog({
  entities,
  locale,
  models,
  onCompleted,
  projectId,
  trigger,
}: {
  entities: StudioAssetEntity[];
  locale: StudioLocale;
  models: StudioModelOption[];
  onCompleted: () => Promise<unknown> | void;
  projectId: string;
  trigger: React.ReactElement;
}) {
  const copy = getStudioCopy(locale);
  const en = locale === "en";
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);
  const [open, setOpen] = useState(false);
  const [includeExisting, setIncludeExisting] = useState(false);
  const targets = includeExisting ? entities : entities.filter(entity => !isAssetVisualProfileComplete(entity.visualProfile));
  const effect = includeExisting
    ? en ? "Creates review candidates only. Open each asset’s design to compare and adopt them." : "仅生成候选稿，请到各资产设定中查看、对照和采用。"
    : en ? "Fills and saves missing fields. Existing content and media are preserved." : "只补齐并保存空白字段，保留已有设定内容和媒体。";
  const [modelId, setModelId] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!models.some((model) => model.id === modelId))
      setModelId(models[0]?.id ?? "");
  }, [modelId, models]);

  async function submit() {
    const model = models.find((item) => item.id === modelId);
    if (!model || !targets.length || targets.length > 50 || isSubmitting) return;
    if (!await confirm({
      title: en ? "Design " + targets.length + " assets?" : "确认设计 " + targets.length + " 个资产？",
      description: [
        model.modelId, effect,
        en ? "Text model cost depends on actual usage and cannot be estimated precisely." : "仅调用文字模型。当前无法准确预估总费用，按实际用量结算。",
      ].join("\n\n"),
      confirmLabel: copy.batchVisualDesign,
    })) return;
    setIsSubmitting(true);
    try {
      const result = await generateStudioAssetVisualProfilesBatch(projectId, {
        completeMissing: !includeExisting,
        channelId: model.channelId,
        model: model.modelId,
        locale: locale === "en" ? "en" : "zh",
        items: targets.map((entity) => ({
          targetType: entity.kind,
          targetId: entity.id,
        })),
      });
      if (result.count < targets.length) {
        const skipped = targets.length - result.count;
        toast.warning(en ? "Skipped " + skipped + " assets with active design tasks." : "已有其他设计任务，跳过 " + skipped + " 个资产。");
      }
      if (result.count) toast.success(copy.batchVisualDesignSubmitted.replace("{count}", String(result.count)));
      setOpen(false);
      await onCompleted();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog onOpenChange={next => { if (!isSubmitting) { setIncludeExisting(false); setOpen(next); } }} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="rounded-lg sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.batchVisualDesign}</DialogTitle>
          <DialogDescription>
            {copy.batchVisualDesignDescription.replace(
              "{count}",
              String(targets.length),
            )}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {effect}
        </p>
        {targets.length > 50 && <p className="text-sm text-destructive">
          {en ? "Select up to 50 assets per batch." : "每次最多设计 50 个资产，请减少选择数量。"}
        </p>}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={includeExisting} disabled={isSubmitting} onCheckedChange={setIncludeExisting} />
          {locale === "en" ? "Redesign existing profiles as well" : "同时重新设计已有资产（可选）"}
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          {copy.analysisModel}
          <ModelSelect
            disabled={isSubmitting}
            models={models}
            onChange={setModelId}
            placeholder={copy.analysisModel}
            value={modelId}
          />
          {!models.length ? (
            <span className="text-xs font-normal text-destructive">
              {copy.noAnalysisModels}
            </span>
          ) : null}
        </label>
        <DialogFooter className="rounded-b-lg">
          <Button
            disabled={isSubmitting}
            onClick={() => setOpen(false)}
            type="button"
            variant="outline"
          >
            {copy.cancel}
          </Button>
          <Button
            disabled={isSubmitting || !modelId || !targets.length || targets.length > 50}
            onClick={() => void submit()}
            type="button"
          >
            {isSubmitting ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-4" />
            )}
            {isSubmitting ? copy.generating : copy.batchVisualDesign}
          </Button>
        </DialogFooter>
      </DialogContent>
      {confirmationDialog}
    </Dialog>
  );
}
