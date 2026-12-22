"use client";

import { History, LoaderCircle, LockKeyhole, Save, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AssetVisualProfile, AssetVisualProfileSpec } from "@/lib/assets/visual-profile";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import { ModelSelect } from "../components/model-select";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import { getStudioCopy } from "../i18n";
import type { StudioLocale, StudioModelOption } from "../types";
import { AssetImpact } from "./asset-impact";
import type { StudioAssetEntity } from "./asset-view-model";
import {
  generateVisualCandidate, loadVisualVersions, saveVisualRevision, type VisualVersions,
} from "./visual-design-api";

const sections = [
  { name: "visualAppearance", fields: ["visualIdentity", "shapeAndStructure", "surfaceAndStyling", "colorPalette"] },
  { name: "visualGenerationRules", fields: ["lightingAndPresentation", "signatureDetails", "consistencyRules", "negativePrompt"] },
  { name: "visualInferenceRecord", fields: ["inferenceNotes"] },
] as const;

const emptySpec: AssetVisualProfileSpec = {
  visualIdentity: "", shapeAndStructure: "", surfaceAndStyling: "", colorPalette: "",
  lightingAndPresentation: "", signatureDetails: [], consistencyRules: [], negativePrompt: "", inferenceNotes: [],
};

function text(value: string | string[]) {
  return Array.isArray(value) ? value.join("\n") : value;
}

type Version = { id: string; spec: AssetVisualProfileSpec; label: string; workflowId?: string };

export function VisualDesignDialog({
  artStyle, entity, locale, models, onCompleted, projectId, trigger,
}: {
  artStyle: string;
  entity: StudioAssetEntity;
  locale: StudioLocale;
  models: StudioModelOption[];
  onCompleted: () => Promise<unknown> | void;
  projectId: string;
  trigger: React.ReactElement;
}) {
  const en = locale === "en";
  const copy = getStudioCopy(locale);
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);
  const [open, setOpen] = useState(false);
  const [modelId, setModelId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [baseline, setBaseline] = useState<AssetVisualProfile>();
  const [versions, setVersions] = useState<VisualVersions>();
  const [versionsError, setVersionsError] = useState(false);
  const [selection, setSelection] = useState("current");
  const [spec, setSpec] = useState<AssetVisualProfileSpec>(emptySpec);
  const [section, setSection] = useState<string>(sections[0].name);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const busy = isGenerating || isSaving;
  const model = models.find((item) => item.id === modelId) ?? models[0];
  const original = baseline?.spec ?? emptySpec;
  const expectedUpdatedAt = baseline?.updatedAt ?? null;
  const stale = expectedUpdatedAt !== (entity.visualProfile?.updatedAt ?? null) ||
    (versions && versions.updatedAt !== expectedUpdatedAt);
  const target = { targetType: entity.kind, targetId: entity.id };
  const changed = (key: keyof AssetVisualProfileSpec) => text(original[key]).trim() !== text(spec[key]).trim();
  const hasChanges = sections.some(group => group.fields.some(changed));
  const hasContent = Object.values(spec).some(value => text(value).trim());
  const timestamp = (profile: AssetVisualProfile) => new Date(profile.updatedAt).toLocaleString(locale);
  const choices: Version[] = [
    { id: "current", spec: original, label: en ? "Current design" : "当前设定" },
    ...(versions?.candidates ?? []).map(({ workflowId, profile }) => ({
      id: workflowId, workflowId, spec: profile.spec,
      label: [en ? "Candidate" : "候选稿", timestamp(profile), profile.model].filter(Boolean).join(" · "),
    })),
    ...(versions?.history ?? []).map((profile, index) => ({
      id: "history-" + index, spec: profile.spec,
      label: [en ? "History" : "历史版本", timestamp(profile), profile.model || copy.manuallyEdited].join(" · "),
    })),
  ];
  const selected = choices.find(item => item.id === selection) ?? choices[0];
  const edited = sections.some(group => group.fields.some(key => text(selected.spec[key]) !== text(spec[key])));

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    loadVisualVersions(projectId, { targetType: entity.kind, targetId: entity.id }, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setVersions(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setVersionsError(true);
      });
    return () => controller.abort();
  }, [open, projectId, entity.kind, entity.id]);

  async function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setBaseline(entity.visualProfile);
      setSpec(entity.visualProfile?.spec ?? emptySpec);
      setSelection("current");
      setInstruction("");
      setSection(sections[0].name);
      setVersions(undefined);
      setVersionsError(false);
    } else {
      if (isSaving) return;
      if (edited && !await discardChanges()) return;
    }
    setOpen(nextOpen);
  }

  function discardChanges() {
    return confirm({
      title: en ? "Discard unsaved edits?" : "放弃未保存的修改？",
      description: en ? "Manual edits to this draft will be lost." : "本次对草稿的手动修改将丢失。",
      confirmLabel: en ? "Discard" : "放弃修改",
      destructive: true,
    });
  }

  function preview(id: string, draft: AssetVisualProfileSpec) {
    setSelection(id);
    setSpec(draft);
    const first = sections.find(group => group.fields.some(key => text(draft[key]) !== text(original[key])));
    setSection(first?.name ?? sections[0].name);
  }

  async function chooseVersion(id: string) {
    const choice = choices.find(item => item.id === id);
    if (!choice || (edited && !await discardChanges())) return;
    preview(choice.id, choice.spec);
  }

  const generateLabel = en ? "Generate candidate" : "生成候选稿";
  async function generate() {
    if (!model || busy || stale) return;
    const confirmed = await confirm({
      title: copy.visualDesignRegenerateTitle,
      description: [
        model.modelId,
        copy.visualDesignRegenerateDescription,
        edited && (en ? "Generating a new candidate will replace your unsaved draft." : "生成成功后将替换当前未保存的草稿。"),
      ].filter(Boolean).join("\n\n"),
      confirmLabel: generateLabel,
    });
    if (!confirmed) return;
    setIsGenerating(true);
    try {
      const candidate = await generateVisualCandidate(projectId, {
        ...target, expectedUpdatedAt, instruction: instruction.trim(),
        channelId: model.channelId, model: model.modelId, locale: en ? "en" : "zh",
      });
      setVersions(current => ({
        updatedAt: current ? current.updatedAt : expectedUpdatedAt,
        history: current?.history ?? [],
        candidates: [candidate, ...(current?.candidates ?? []).filter(item => item.workflowId !== candidate.workflowId)],
      }));
      preview(candidate.workflowId, candidate.profile.spec);
      toast.success(copy.visualDesignGenerated);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsGenerating(false);
    }
  }

  async function save() {
    if (busy || stale || !hasContent || !hasChanges) return;
    setIsSaving(true);
    try {
      await saveVisualRevision(projectId, {
        ...target, expectedUpdatedAt, spec, candidateWorkflowId: selected.workflowId,
      });
      toast.success(copy.visualDesignSaved);
      setOpen(false);
      await onCompleted();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="h-[calc(100dvh-1rem)] max-h-[54rem] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-lg p-0 sm:h-[min(92dvh,54rem)] sm:max-w-4xl">
        <DialogHeader className="min-w-0 border-b px-4 py-3 sm:px-5">
          <DialogTitle className="truncate pr-6">{copy.visualDesign} · {entity.name}</DialogTitle>
          <DialogDescription className="line-clamp-2">{entity.description ?? copy.noStoryFacts}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <LockKeyhole className="size-3.5" aria-hidden />
            {copy.projectArtStyle} · {getProjectArtStyleLabel(artStyle, locale)}
          </div>
          <div className="grid gap-2 border-b py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Textarea
              className="studio-manuscript min-h-16 field-sizing-fixed sm:col-span-2"
              aria-label={en ? "Design direction" : "调整要求"}
              placeholder={en ? "Optional changes, e.g. adjust the colors and keep the original silhouette" : "调整要求（可选），例如只改配色，保留原有轮廓和材质"}
              value={instruction} maxLength={1200} disabled={busy}
              onChange={event => setInstruction(event.target.value)}
            />
            <ModelSelect disabled={busy} models={models} onChange={setModelId}
              placeholder={copy.analysisModel} value={model?.id ?? ""} />
            <Button disabled={busy || !model || stale || (!versions && !versionsError)}
              onClick={() => void generate()} type="button" variant="outline">
              {isGenerating ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {generateLabel}
            </Button>
            {!model && <p className="text-xs text-destructive">{copy.noAnalysisModels}</p>}
          </div>

          <div className="flex min-w-0 items-center gap-2 pt-3">
            <History className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <Select disabled={busy || choices.length === 1} value={selected.id}
              onValueChange={id => id && void chooseVersion(id)}>
              <SelectTrigger className="w-full min-w-0 flex-1" aria-label={en ? "Compare versions" : "对照版本"}>
                <SelectValue><span className="truncate">{selected.label}</span></SelectValue>
              </SelectTrigger>
              <SelectContent>
                {choices.map(choice => (
                  <SelectItem key={choice.id} value={choice.id} label={choice.label}>{choice.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {Boolean(versions?.candidates.length) && selected.id === "current" && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void chooseVersion(choices[1].id)}>
                {en ? "Candidates" : "查看候选稿"} · {versions?.candidates.length}
              </Button>
            )}
          </div>
          {versionsError && <p role="alert" className="mt-2 text-xs text-destructive">
            {en ? "Could not load past versions. Reopen to retry." : "版本加载失败，请重新打开后重试。"}
          </p>}
          <Tabs className="gap-0 pt-2" onValueChange={setSection} value={section}>
            <TabsList className="sticky top-0 z-10 w-full justify-start overflow-x-auto border-b bg-background pt-2" variant="line">
              {sections.map(group => {
                const count = group.fields.filter(changed).length;
                return (
                  <TabsTrigger key={group.name} className="flex-none px-2 sm:px-3" value={group.name}>
                    {copy[group.name]}{count > 0 && <span className="text-xs text-primary">{count}</span>}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {sections.map(group => (
              <TabsContent key={group.name} className="grid min-w-0 gap-4 py-4" value={group.name}>
                {group.fields.map(key => {
                  const compare = changed(key);
                  return (
                    <div key={key} className="grid min-w-0 gap-1.5">
                      <div className="flex min-h-7 items-center justify-between gap-2 text-sm font-medium">
                        {copy[key]}
                        {compare && <Button type="button" variant="ghost" size="sm" disabled={busy}
                          onClick={() => setSpec({ ...spec, [key]: original[key] })}>
                          <Undo2 className="size-3.5" />{en ? "Revert field" : "还原此项"}
                        </Button>}
                      </div>
                      <div className={compare && baseline ? "grid gap-2 sm:grid-cols-2" : "grid"}>
                        {compare && baseline && (
                          <div className="grid min-w-0 gap-1 text-xs text-muted-foreground">
                            {en ? "Saved" : "已保存"}
                            <div className="studio-manuscript max-h-32 min-h-14 overflow-y-auto rounded-md border bg-muted/40 p-2 text-sm whitespace-pre-wrap wrap-anywhere sm:h-32">
                              {text(original[key]) || "—"}
                            </div>
                          </div>
                        )}
                        <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
                          {compare && baseline && (en ? "Draft" : "待采用")}
                          <Textarea
                            aria-label={copy[key]}
                            className="studio-manuscript h-32 min-h-24 resize-y text-foreground field-sizing-fixed"
                            disabled={busy}
                            maxLength={2000}
                            onChange={event => {
                              const value = event.target.value;
                              setSpec({ ...spec, [key]: Array.isArray(spec[key]) ? value.split("\n") : value });
                            }}
                            value={text(spec[key])}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </TabsContent>
            ))}
          </Tabs>
          {open && <AssetImpact key={entity.visualProfile?.updatedAt} projectId={projectId}
            kind={entity.kind} assetId={entity.id} locale={locale} />}
        </div>
        <DialogFooter className="m-0 flex-row flex-wrap items-center justify-end rounded-none border-t bg-background px-4 py-3 sm:px-5">
          {stale && <span role="alert" className="mr-auto text-xs text-destructive">
            {en ? "The saved version changed. Reopen to compare." : "设定已更新，请重新打开后对照最新版本。"}
          </span>}
          <Button disabled={isSaving} onClick={() => void handleOpenChange(false)} type="button" variant="outline">
            {isGenerating ? en ? "Run in background" : "后台继续" : copy.cancel}
          </Button>
          <Button disabled={busy || stale || !hasContent || !hasChanges} onClick={() => void save()} type="button">
            {isSaving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
            {selected.id === "current" ? copy.saveVisualDesign : en ? "Adopt and save" : "采用并保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {confirmationDialog}
    </Dialog>
  );
}
