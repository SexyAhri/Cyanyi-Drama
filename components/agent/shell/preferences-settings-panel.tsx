"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ProjectArtStylePicker } from "@/components/projects/project-art-style-picker";
import { ModelChoiceLabel } from "@/components/model-choice-label";
import { modelOptionHint } from "@/lib/model-catalog/quote-hints";
import { groupCatalogChoices, projectModelKey, resolveProjectModel } from "@/lib/model-catalog/choices";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { ProjectConfig } from "@/lib/projects/types";
import { loadCreativeDefaults, saveCreativeDefaults } from "@/lib/settings/creative-client";
import {
  modelCapabilities, modelFields, preferenceChanges, preferenceFields, supportsPreference,
  systemPreferences, type Preferences, type ModelField,
} from "@/lib/settings/creative-preferences";
import { runtimeSettingsSchema } from "@/lib/settings/runtime-contract";
import { updateStudioProjectConfig } from "@/features/studio/api";
import type { ShellCopy } from "./chat-shell-i18n";
import type { ModelOption } from "./chat-shell-types";

const modelLabels = {
  analysisModel: "settingsAnalysisModel", characterModel: "settingsCharacterModel",
  locationModel: "settingsLocationModel", storyboardModel: "settingsStoryboardModel",
  editModel: "settingsEditModel", videoModel: "settingsVideoModel",
  audioModel: "settingsAudioModel", lipSyncModel: "settingsLipSyncModel",
} as const satisfies Record<ModelField, keyof ShellCopy>;

export const PREFERENCES_FORM_ID = "creative-preferences";
export type PreferenceStatus = { busy: boolean; dirty: boolean; ready: boolean };
export type ProjectPreferences = {
  id: string;
  name: string;
  config: ProjectConfig;
  refresh: () => void | Promise<unknown>;
};

function projectValues(config: ProjectConfig) {
  return Object.fromEntries(preferenceFields.map(key => [key, config[key] ?? systemPreferences[key]])) as Preferences;
}

export function PreferencesSettingsPanel({
  copy, models, project, onStatusChange, admin,
}: {
  copy: ShellCopy;
  models: ModelOption[];
  project?: ProjectPreferences;
  onStatusChange: (status: PreferenceStatus) => void;
  admin: boolean;
}) {
  const en = copy.locale === "en";
  const [defaults, setDefaults] = useState<Preferences>();
  const [retry, setRetry] = useState(0);
  const [failure, setFailure] = useState(false);
  const [saving, setSaving] = useState(false);
  const [initial, setInitial] = useState<Preferences>();
  const [draft, setDraft] = useState<Preferences>();
  const [seconds, setSeconds] = useState("");
  // Workspace polling refreshes config objects while the user is editing.
  const [config] = useState(project?.config);

  useEffect(() => {
    const controller = new AbortController();
    setFailure(false);
    loadCreativeDefaults(controller.signal).then(personal => {
      if (controller.signal.aborted) return;
      const saved = config
        ? projectValues(config)
        : personal;
      setInitial(saved);
      setDraft(saved);
      setSeconds(String(saved.episodeTargetDurationSeconds));
      setDefaults(config ? personal : systemPreferences);
    }).catch(() => { if (!controller.signal.aborted) setFailure(true); });
    return () => controller.abort();
  }, [config, retry]);

  const dirty = !!initial && !!draft && (Number(seconds) !== initial.episodeTargetDurationSeconds ||
    preferenceFields.some(key => initial[key] !== draft[key]));
  useEffect(() => {
    onStatusChange({ dirty, busy: saving, ready: !!draft });
  }, [dirty, draft, saving, onStatusChange]);

  if (failure) return <div role="alert" className="flex items-center gap-3 text-sm">
    {en ? "Could not load preferences" : "偏好设置加载失败"}
    <Button variant="outline" size="sm" onClick={() => setRetry(value => value + 1)}>{en ? "Retry" : "重试"}</Button>
  </div>;
  if (!draft || !defaults || !initial) return <p className="text-sm text-muted-foreground" role="status">{en ? "Loading…" : "正在读取设置…"}</p>;

  const update = (patch: Partial<Preferences>) => setDraft({ ...draft, ...patch });
  const source = project ? (en ? "Personal" : "个人默认") : (en ? "System" : "系统默认");
  const custom = project ? (en ? "Project" : "项目设置") : (en ? "Personal" : "个人设置");
  const changed = (key: keyof Preferences) => key === "episodeTargetDurationSeconds"
    ? Number(seconds) !== defaults[key] : draft[key] !== defaults[key];
  const field = (key: keyof Preferences, label: string, content: ReactNode) => {
    const action = (en ? "Restore " : "恢复") + source + " · " + label;
    return <div key={key} className="grid min-w-0 content-start gap-1">
      <div className="flex h-6 items-center justify-between gap-1">
        <Label className="min-w-0 truncate text-xs" title={label}>{label}</Label>
        {changed(key) ? (
          <button className="inline-flex h-6 shrink-0 items-center gap-1 text-[11px] text-primary hover:underline"
            type="button" title={action} aria-label={action}
            onClick={() => {
              if (key === "episodeTargetDurationSeconds") setSeconds(String(defaults[key]));
              else update({ [key]: defaults[key] });
            }}>{custom}<RotateCcw className="size-3" /></button>
        ) : <span className="shrink-0 text-[11px] text-muted-foreground">{source}</span>}
      </div>
      {content}
    </div>;
  }
  return <form id={PREFERENCES_FORM_ID} onSubmit={async event => {
    event.preventDefault();
    if (!dirty || saving) return;
    const changes = preferenceChanges(initial, { ...draft, episodeTargetDurationSeconds: Number(seconds) });
    setSaving(true);
    try {
      if (project) {
        const { config: saved } = await updateStudioProjectConfig(project.id, changes);
        const next = projectValues(saved);
        setInitial(next);
        setDraft(next);
        await project.refresh();
      } else {
        const saved = await saveCreativeDefaults(changes);
        setInitial(saved);
        setDraft(saved);
      }
      toast.success(project ? (en ? "Project settings saved" : "项目设置已更新") : (en ? "Personal defaults saved" : "个人默认已保存"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : (en ? "Save failed" : "设置保存失败"));
    } finally { setSaving(false); }
  }}>
    <fieldset disabled={saving} className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{project ? (en ? "Current project · " : "当前项目 · ") + project.name : (en ? "Personal defaults" : "个人默认")}</p>
          <p className="text-xs leading-5 text-muted-foreground">{project
            ? en ? "Only this project changes. Restore a field to copy your current personal default." : "仅修改当前项目。恢复时使用此刻的个人默认值。"
            : en ? "Copied into new projects. Video format is shared with runtime settings." : "新项目创建时采用。视频比例与分辨率和运行设置同步。"}</p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={!preferenceFields.some(changed)} onClick={() => {
          setDraft(defaults);
          setSeconds(String(defaults.episodeTargetDurationSeconds));
        }}><RotateCcw />{en ? "Restore " + source.toLowerCase() + " defaults" : "恢复" + source}</Button>
      </div>

      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{copy.settingsWorkflowModels}</h3>
          {admin && <a className="text-xs text-primary hover:underline" href="/admin/channels" target="_blank" rel="noreferrer">{en ? "Manage channels ↗" : "管理渠道 ↗"}</a>}
        </div>
        {!models.length && !admin && <p className="text-xs text-muted-foreground">{en ? "Ask an administrator to enable models for this account." : "当前账号暂无可用模型，请联系管理员开通。"}</p>}
        <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
          {modelFields.map(key => field(key, copy[modelLabels[key]], <ModelPicker
            label={copy[modelLabels[key]]} models={models.filter(model => supportsPreference(model, key))}
            capability={modelCapabilities[key]} en={en} value={draft[key]} onChange={value => update({ [key]: value })} />))}
        </div>
        <p className="text-xs text-muted-foreground">{en ? "The edit model applies to canvas image nodes with a reference image." : "修图模型用于画布中接入参考图的图片节点。"}</p>
      </section>

      <section className="grid gap-2 border-t pt-4">
        <h3 className="text-sm font-medium">{copy.settingsCreativeDefaults}</h3>
        <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
          {field("videoRatio", copy.settingsVideoRatio, <Choice label={copy.settingsVideoRatio} value={draft.videoRatio}
            options={runtimeSettingsSchema.shape.videoGenerationRatio.options} onChange={videoRatio => update({ videoRatio })} />)}
          {field("videoResolution", copy.settingsGenerationResolution, <Choice label={copy.settingsGenerationResolution} value={draft.videoResolution}
            options={runtimeSettingsSchema.shape.videoGenerationResolution.options} onChange={videoResolution => update({ videoResolution })} />)}
          {field("episodeTargetDurationSeconds", copy.settingsEpisodeTargetDuration, <Input aria-label={copy.settingsEpisodeTargetDuration}
            className="h-9" required min={60} max={180} step={1} type="number" value={seconds} onChange={event => setSeconds(event.target.value)} />)}
          {field("artStyle", copy.settingsArtStyle, <ProjectArtStylePicker locale={copy.locale} value={draft.artStyle}
            onChange={artStyle => update({ artStyle })} trigger={<Button type="button" className="h-9 w-full justify-between overflow-hidden" variant="outline">
              <span className="truncate">{getProjectArtStyleLabel(draft.artStyle, copy.locale)}</span><ChevronDown /></Button>} />)}
          {field("visualEra", copy.settingsVisualEra, <Choice label={copy.settingsVisualEra} value={draft.visualEra}
            options={["source","premodern","contemporary","custom"] as const}
            labels={[copy.settingsVisualEraSource,copy.settingsVisualEraPremodern,copy.settingsVisualEraContemporary,copy.settingsVisualEraCustom]}
            onChange={visualEra => update({ visualEra })} />)}
          {field("ttsRate", copy.settingsTtsRate, <Choice label={copy.settingsTtsRate} value={draft.ttsRate}
            options={["+0%","+20%","+50%","+100%"] as const}
            labels={[copy.settingsTtsRateNormal,copy.settingsTtsRateSlightlyFast,copy.settingsTtsRateFast,copy.settingsTtsRateVeryFast]}
            onChange={ttsRate => update({ ttsRate })} />)}
        </div>
        <p className="text-xs leading-5 text-muted-foreground">{en ? "Episode length is 60–180 seconds. Speed applies to compatible speech models." : "单集时长为 60–180 秒。语速仅用于支持该参数的配音模型。"}</p>
        {draft.visualEra === "custom" && field("visualEraCustom",copy.settingsVisualEraCustomPrompt,
          <Textarea maxLength={2000} aria-label={copy.settingsVisualEraCustomPrompt} value={draft.visualEraCustom ?? ""}
            placeholder={copy.settingsVisualEraCustomPlaceholder} onChange={event => update({ visualEraCustom: event.target.value || null })} />)}
      </section>
    </fieldset>
  </form>;
}

function Choice<T extends string>({ label, options, value, onChange, labels }: {
  label: string; options: readonly T[]; value: T; onChange: (value: T) => void; labels?: string[];
}) {
  return <Select value={value} onValueChange={next => next && onChange(next as T)}>
    <SelectTrigger aria-label={label} className="h-9 w-full"><SelectValue>{labels?.[options.indexOf(value)] ?? value}</SelectValue></SelectTrigger>
    <SelectContent>{options.map((option, i) => <SelectItem key={option} value={option}>{labels?.[i] ?? option}</SelectItem>)}</SelectContent>
  </Select>;
}

function ModelPicker({
  en,
  capability,
  label,
  models,
  onChange,
  value,
}: {
  en: boolean;
  capability: string;
  label: string;
  models: ModelOption[];
  onChange: (value: string | null) => void;
  value: string | null;
}) {
  const [showChannels, setShowChannels] = useState(false);
  const selectedModel = value ? resolveProjectModel(models, value) : undefined;
  const grouped = groupCatalogChoices(models, selectedModel?.id);
  const options = showChannels ? models : grouped;
  const selectedValue = selectedModel?.id ?? (value ? "" : "__auto__");

  return (
    <div className="grid min-w-0 gap-1.5">
      {grouped.length < models.length ? <Button type="button" size="sm" variant="ghost" onClick={() => setShowChannels(current => !current)}>{showChannels ? en ? "Group models" : "按模型聚合" : en ? "Show channels" : "指定渠道"}</Button> : null}
      <Select onValueChange={next => {
        const selected = models.find(model => model.id === next);
        if (next === "__auto__") onChange(null);
        else if (selected) onChange(projectModelKey(selected));
      }} value={selectedValue}>
        <SelectTrigger aria-label={label} className="h-9 w-full text-sm" title={selectedModel && modelOptionHint(selectedModel, en, capability)}>
          <SelectValue>
            {selectedModel ? [getModelDisplayName(selectedModel), selectedModel.channelName,
              selectedModel.channelGroup?.id && selectedModel.channelGroup.name + " " + selectedModel.channelGroup.multiplier + "×",
            ].filter(Boolean).join(" · ") : value ? en ? "Unavailable · choose again" : "原模型不可用，请重选" : en ? "Automatic" : "自动选择"}
          </SelectValue>
        </SelectTrigger>
        <SelectContent className="min-w-[min(19rem,calc(100vw-1rem))]">
          <SelectItem value="__auto__">{en ? "Automatic" : "自动选择"}</SelectItem>
          {options.length > 0 ? (
            options.map((model) => (
              <SelectItem key={model.id || "empty-model"} value={model.id}>
                <ModelChoiceLabel model={model} en={en} name={getModelDisplayName(model)} capability={capability} />
              </SelectItem>
            ))
          ) : (
            <SelectItem disabled value="__no-models__">
              {en ? "No models" : "暂无可用模型"}
            </SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

function getModelDisplayName(model: ModelOption) {
  if (model.catalogModel?.name) return model.catalogModel.name;
  const modelId = model.modelId?.trim();
  if (modelId) {
    const separator = modelId.lastIndexOf("::");
    return separator >= 0 ? modelId.slice(separator + 2) : modelId;
  }

  const name = model.name.trim();
  const channelSeparator = name.indexOf(" · ");
  const withoutChannelName =
    channelSeparator >= 0 ? name.slice(0, channelSeparator) : name;
  const idSeparator = withoutChannelName.lastIndexOf("::");

  return idSeparator >= 0
    ? withoutChannelName.slice(idSeparator + 2)
    : withoutChannelName;
}
