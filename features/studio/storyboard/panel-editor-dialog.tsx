"use client";

import { LoaderCircle, Pencil, Save } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  SuggestedInput,
  type SuggestedInputOption,
} from "@/components/ui/suggested-input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PromptTextarea } from "../writing/script-editor";

import { getStudioCopy } from "../i18n";
import type { StudioLocale, StudioStoryboardPanel } from "../types";
import { applyPanelDraft, toDraft } from "./panel-editor-draft";
import { sourceSpeechLines } from "./storyboard-view-model";
import { getPanelEditorGuidance } from "./panel-editor-guidance";

export function PanelEditorDialog({
  locale,
  onSave,
  panel,
  open: controlledOpen,
  onOpenChange,
  showTrigger = true,
}: {
  locale: StudioLocale;
  onSave: (panel: StudioStoryboardPanel) => Promise<unknown> | void;
  panel: StudioStoryboardPanel;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showTrigger?: boolean;
}) {
  const copy = getStudioCopy(locale);
  const guidance = getPanelEditorGuidance(locale);
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  function setOpen(next: boolean) {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  }
  const [draft, setDraft] = useState(() => toDraft(panel));
  const lines = sourceSpeechLines(panel);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const latestPanel = useRef(panel);
  const openedPanel = useRef(panel);
  useLayoutEffect(() => { latestPanel.current = panel; }, [panel]);

  useEffect(() => {
    if (open) {
      setSaveError("");
      openedPanel.current = latestPanel.current;
      setDraft(toDraft(latestPanel.current));
    }
  }, [open, panel.id]);

  async function save() {
    setIsSaving(true);
    setSaveError("");
    try {
      await onSave(applyPanelDraft(openedPanel.current, draft));
      setOpen(false);
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : copy.actionFailed);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      {showTrigger && (
        <DialogTrigger
          render={<Button size="icon-sm" title={copy.edit} variant="outline" />}
        >
          <Pencil className="size-4" />
          <span className="sr-only">{copy.edit}</span>
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[calc(100dvh-1rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden rounded-lg sm:max-h-[min(92dvh,52rem)] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {copy.editPanel} · {String(panel.panelIndex + 1).padStart(2, "0")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {copy.panelDescription}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto pr-1">
          <Accordion defaultValue={["basics"]} multiple>
            <AccordionItem value="basics">
              <AccordionTrigger className="py-2">
                <SectionTitle {...guidance.sections.basics} />
              </AccordionTrigger>
              <AccordionContent className="grid gap-3 px-1 sm:grid-cols-2">
                <Field className="sm:col-span-2" label={copy.panelDescription}>
                  <Textarea
                    className="studio-manuscript h-20 resize-y overflow-y-auto field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={4_000}
                    onChange={(event) =>
                      setDraft({ ...draft, description: event.target.value })
                    }
                    value={draft.description}
                  />
                </Field>
                <SuggestionField
                  disabled={isSaving}
                  label={copy.shotType}
                  onChange={(shotType) => setDraft({ ...draft, shotType })}
                  options={guidance.suggestions.shotType}
                  placeholder={guidance.placeholders.shotType}
                  suggestionsLabel={guidance.suggestionsLabel}
                  value={draft.shotType}
                />
                <SuggestionField
                  disabled={isSaving}
                  label={copy.cameraMove}
                  onChange={(cameraMove) => setDraft({ ...draft, cameraMove })}
                  options={guidance.suggestions.cameraMove}
                  placeholder={guidance.placeholders.cameraMove}
                  suggestionsLabel={guidance.suggestionsLabel}
                  value={draft.cameraMove}
                />
                <Field label={copy.location}>
                  <Input
                    disabled={isSaving}
                    maxLength={160}
                    onChange={(event) =>
                      setDraft({ ...draft, locationName: event.target.value })
                    }
                    placeholder={guidance.placeholders.location}
                    value={draft.locationName}
                  />
                </Field>
                <Field label={`${copy.duration} (${copy.seconds})`}>
                  <Input
                    disabled={isSaving}
                    inputMode="decimal"
                    min="0.1"
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        durationSeconds: event.target.value,
                      })
                    }
                    placeholder={guidance.placeholders.duration}
                    step="0.1"
                    type="number"
                    value={draft.durationSeconds}
                  />
                </Field>
                <Field
                  label={
                    locale === "zh-CN" ? "场次（从 1 开始）" : "Scene (from 1)"
                  }
                >
                  <Input
                    disabled={isSaving}
                    inputMode="numeric"
                    min="1"
                    onChange={(event) =>
                      setDraft({ ...draft, sceneNumber: event.target.value })
                    }
                    type="number"
                    value={draft.sceneNumber}
                  />
                </Field>
                <Field label={copy.cast}>
                  <Input
                    disabled={isSaving}
                    maxLength={1_000}
                    onChange={(event) =>
                      setDraft({ ...draft, characters: event.target.value })
                    }
                    placeholder={guidance.placeholders.cast}
                    value={draft.characters}
                  />
                </Field>
                <Field label={copy.propAssets}>
                  <Input
                    disabled={isSaving}
                    maxLength={1_000}
                    onChange={(event) =>
                      setDraft({ ...draft, props: event.target.value })
                    }
                    placeholder={guidance.placeholders.props}
                    value={draft.props}
                  />
                </Field>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="photography">
              <AccordionTrigger className="py-2">
                <SectionTitle {...guidance.sections.photography} />
              </AccordionTrigger>
              <AccordionContent className="grid gap-3 px-1 sm:grid-cols-2">
                {(
                  [
                    ["cameraAngle", copy.cameraAngle],
                    ["cameraPosition", copy.cameraPosition],
                    ["focalLength", copy.focalLength],
                    ["lighting", copy.lighting],
                    ["composition", copy.composition],
                    ["depthOfField", copy.depthOfField],
                    ["colorTone", copy.colorTone],
                  ] as const
                ).map(([key, label]) => (
                  <SuggestionField
                    className={
                      key === "colorTone" ? "sm:col-span-2" : undefined
                    }
                    disabled={isSaving}
                    key={key}
                    label={label}
                    onChange={(value) => setDraft({ ...draft, [key]: value })}
                    options={guidance.suggestions[key]}
                    placeholder={guidance.placeholders[key]}
                    suggestionsLabel={guidance.suggestionsLabel}
                    value={draft[key]}
                  />
                ))}
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="performance">
              <AccordionTrigger className="py-2">
                <SectionTitle {...guidance.sections.performance} />
              </AccordionTrigger>
              <AccordionContent className="space-y-4 px-1">
                {panel.characters.map((character) => (
                  <div className="grid gap-3 sm:grid-cols-3" key={character}>
                    <p className="text-sm font-semibold sm:col-span-3">
                      {character}
                    </p>
                    {(["emotion", "action", "expression"] as const).map(
                      (key) => (
                        <SuggestionField
                          disabled={isSaving}
                          key={key}
                          label={copy[key]}
                          onChange={(value) =>
                            setDraft({
                              ...draft,
                              actingDirections: {
                                ...draft.actingDirections,
                                [character]: {
                                  ...draft.actingDirections[character],
                                  [key]: value,
                                },
                              },
                            })
                          }
                          options={guidance.suggestions[key]}
                          placeholder={guidance.placeholders[key]}
                          suggestionsLabel={guidance.suggestionsLabel}
                          value={draft.actingDirections[character]?.[key] ?? ""}
                        />
                      ),
                    )}
                  </div>
                ))}
                <Field label={copy.subtitle}>
                  <Textarea
                    className="studio-manuscript h-20 resize-y overflow-y-auto field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={2_000}
                    onChange={(event) =>
                      setDraft({ ...draft, subtitleText: event.target.value })
                    }
                    value={draft.subtitleText}
                  />
                </Field>
                {lines.length ? (
                  <div className="grid gap-2">
                    <p className="text-sm font-medium">
                      {locale === "en" ? "Script lines" : "剧本台词"}
                    </p>
                    <ol className="divide-y rounded-md border px-3 text-sm">
                      {lines.map((line, index) => (
                        <li className="grid gap-1 py-2 sm:grid-cols-[8rem_1fr] sm:gap-3" key={index}>
                          <span className="break-words font-medium">
                            {line.speaker}
                            <span className="ml-1 text-xs font-normal text-muted-foreground">
                              {line.delivery === "voiceover"
                                ? locale === "en" ? "Voice-over" : "旁白"
                                : line.delivery === "inner_monologue"
                                  ? locale === "en" ? "Inner voice" : "心声"
                                  : locale === "en" ? "Dialogue" : "对白"}
                            </span>
                          </span>
                          <span className="min-w-0 whitespace-pre-wrap break-words">{line.content}</span>
                        </li>
                      ))}
                    </ol>
                    <p className="text-xs text-muted-foreground">
                      {locale === "en"
                        ? "Subtitles change only the text on screen. To change a line or speaker, edit the script and regenerate the shots."
                        : "字幕只影响画面文字。要更换说话人或修改台词，请在剧本中调整后重新拆镜。"}
                    </p>
                  </div>
                ) : (
                  <>
                    <Field
                      label={locale === "zh-CN" ? "口型角色" : "Lip-sync speaker"}
                    >
                      <Input
                        disabled={isSaving}
                        maxLength={160}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            speakingCharacter: event.target.value,
                          })
                        }
                        value={draft.speakingCharacter}
                      />
                    </Field>
                    <Field
                      label={locale === "zh-CN" ? "口型文本" : "Lip-sync text"}
                    >
                      <Textarea
                        className="studio-manuscript h-20 resize-y overflow-y-auto field-sizing-fixed"
                        disabled={isSaving}
                        maxLength={2_000}
                        onChange={(event) =>
                          setDraft({ ...draft, lipSyncText: event.target.value })
                        }
                        value={draft.lipSyncText}
                      />
                    </Field>
                    <Field label={locale === "zh-CN" ? "画外音" : "Voice-over"}>
                      <Textarea
                        className="studio-manuscript h-20 resize-y overflow-y-auto field-sizing-fixed"
                        disabled={isSaving}
                        maxLength={2_000}
                        onChange={(event) =>
                          setDraft({ ...draft, voiceoverText: event.target.value })
                        }
                        value={draft.voiceoverText}
                      />
                    </Field>
                  </>
                )}
                <label className="flex items-center justify-between gap-4 border-y py-3 text-sm font-medium">
                  {copy.linkedShot}
                  <Switch
                    checked={draft.linkedToNextPanel}
                    disabled={isSaving}
                    onCheckedChange={(checked) =>
                      setDraft({ ...draft, linkedToNextPanel: checked })
                    }
                  />
                </label>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="continuity">
              <AccordionTrigger className="py-2">
                <SectionTitle
                  description={
                    locale === "zh-CN"
                      ? "校对首尾姿态、手部、视线、运动方向和关键动作节拍"
                      : "Review start/end blocking and key motion beats"
                  }
                  title={locale === "zh-CN" ? "连续状态" : "Continuity states"}
                />
              </AccordionTrigger>
              <AccordionContent className="grid gap-3 px-1 sm:grid-cols-2">
                {(
                  [
                    [
                      "startBody",
                      locale === "zh-CN" ? "开始 · 姿态" : "Start · Body",
                    ],
                    [
                      "startHands",
                      locale === "zh-CN" ? "开始 · 手部" : "Start · Hands",
                    ],
                    [
                      "startGaze",
                      locale === "zh-CN" ? "开始 · 视线" : "Start · Gaze",
                    ],
                    [
                      "startScreenDirection",
                      locale === "zh-CN"
                        ? "开始 · 画面方向"
                        : "Start · Screen direction",
                    ],
                    [
                      "startProps",
                      locale === "zh-CN" ? "开始 · 道具状态" : "Start · Props",
                    ],
                    [
                      "endBody",
                      locale === "zh-CN" ? "结束 · 姿态" : "End · Body",
                    ],
                    [
                      "endHands",
                      locale === "zh-CN" ? "结束 · 手部" : "End · Hands",
                    ],
                    [
                      "endGaze",
                      locale === "zh-CN" ? "结束 · 视线" : "End · Gaze",
                    ],
                    [
                      "endScreenDirection",
                      locale === "zh-CN"
                        ? "结束 · 画面方向"
                        : "End · Screen direction",
                    ],
                    [
                      "endProps",
                      locale === "zh-CN" ? "结束 · 道具状态" : "End · Props",
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <Field key={key} label={label}>
                    <Input
                      disabled={isSaving}
                      maxLength={500}
                      onChange={(event) =>
                        setDraft({ ...draft, [key]: event.target.value })
                      }
                      value={draft[key]}
                    />
                  </Field>
                ))}
                <Field
                  className="sm:col-span-2"
                  label={
                    locale === "zh-CN"
                      ? "关键动作节拍（JSON）"
                      : "Key motion beats (JSON)"
                  }
                >
                  <Textarea
                    className="studio-manuscript h-32 resize-y overflow-y-auto font-mono text-xs field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={8_000}
                    onChange={(event) =>
                      setDraft({ ...draft, motionBeats: event.target.value })
                    }
                    value={draft.motionBeats}
                  />
                </Field>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="action-cues">
              <AccordionTrigger className="py-2">
                <SectionTitle
                  description={
                    locale === "zh-CN"
                      ? "境界与功法约束、技能特效和动作音效时间点"
                      : "Realm and technique constraints with timed VFX and action sound"
                  }
                  title={
                    locale === "zh-CN"
                      ? "世界观与动作特效"
                      : "World and action effects"
                  }
                />
              </AccordionTrigger>
              <AccordionContent className="grid gap-3 px-1 sm:grid-cols-2">
                {(
                  [
                    [
                      "worldRealm",
                      locale === "zh-CN" ? "当前境界" : "Current realm",
                    ],
                    [
                      "worldTechnique",
                      locale === "zh-CN" ? "功法 / 招式" : "Technique / skill",
                    ],
                    [
                      "worldPowerRule",
                      locale === "zh-CN"
                        ? "威力与限制"
                        : "Power rule and limit",
                    ],
                    [
                      "environmentScale",
                      locale === "zh-CN" ? "场景尺度" : "Environment scale",
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <Field key={key} label={label}>
                    <Input
                      disabled={isSaving}
                      maxLength={1_000}
                      onChange={(event) =>
                        setDraft({ ...draft, [key]: event.target.value })
                      }
                      value={draft[key]}
                    />
                  </Field>
                ))}
                <Field
                  className="sm:col-span-2"
                  label={
                    locale === "zh-CN" ? "设定依据" : "World-rule evidence"
                  }
                >
                  <Textarea
                    className="studio-manuscript h-20 resize-y overflow-y-auto field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={4_000}
                    onChange={(event) =>
                      setDraft({ ...draft, worldEvidence: event.target.value })
                    }
                    value={draft.worldEvidence}
                  />
                </Field>
                <Field
                  className="sm:col-span-2"
                  label={
                    locale === "zh-CN"
                      ? "VFX 时间点（JSON）"
                      : "Timed VFX cues (JSON)"
                  }
                >
                  <Textarea
                    className="studio-manuscript h-36 resize-y overflow-y-auto font-mono text-xs field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={12_000}
                    onChange={(event) =>
                      setDraft({ ...draft, vfxCues: event.target.value })
                    }
                    value={draft.vfxCues}
                  />
                </Field>
                <Field
                  className="sm:col-span-2"
                  label={
                    locale === "zh-CN"
                      ? "SFX / Foley 时间点（JSON）"
                      : "Timed SFX / Foley cues (JSON)"
                  }
                >
                  <Textarea
                    className="studio-manuscript h-36 resize-y overflow-y-auto font-mono text-xs field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={12_000}
                    onChange={(event) =>
                      setDraft({ ...draft, sfxCues: event.target.value })
                    }
                    value={draft.sfxCues}
                  />
                </Field>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="prompts">
              <AccordionTrigger className="py-2">
                <SectionTitle {...guidance.sections.prompts} />
              </AccordionTrigger>
              <AccordionContent className="grid gap-3 px-1">
                <Field label={copy.imagePrompt}>
                  <PromptTextarea
                    className="h-24 resize-y overflow-y-auto field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={4_000}
                    onChange={(event) =>
                      setDraft({ ...draft, imagePrompt: event.target.value })
                    }
                    value={draft.imagePrompt}
                  />
                </Field>
                <Field label={copy.videoPrompt}>
                  <PromptTextarea
                    className="h-24 resize-y overflow-y-auto field-sizing-fixed"
                    disabled={isSaving}
                    maxLength={4_000}
                    onChange={(event) =>
                      setDraft({ ...draft, videoPrompt: event.target.value })
                    }
                    value={draft.videoPrompt}
                  />
                </Field>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </div>
        <DialogFooter className="rounded-b-lg p-3">
          {saveError && <p role="alert" className="mr-auto text-sm text-destructive">{saveError}</p>}
          <Button
            disabled={isSaving}
            onClick={() => setOpen(false)}
            type="button"
            variant="outline"
          >
            {copy.cancel}
          </Button>
          <Button disabled={isSaving} onClick={() => void save()} type="button">
            {isSaving ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Save className="size-4" />
            )}
            {isSaving ? copy.saving : copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  children,
  className,
  label,
}: {
  children: React.ReactNode;
  className?: string;
  label: string;
}) {
  return (
    <label className={`grid gap-1.5 text-sm font-medium ${className ?? ""}`}>
      {label}
      {children}
    </label>
  );
}

function SectionTitle({
  description,
  title,
}: {
  description: string;
  title: string;
}) {
  return (
    <span className="min-w-0">
      <span className="block font-semibold">{title}</span>
      <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
        {description}
      </span>
    </span>
  );
}

function SuggestionField({
  className,
  disabled,
  label,
  onChange,
  options,
  placeholder,
  suggestionsLabel,
  value,
}: {
  className?: string;
  disabled: boolean;
  label: string;
  onChange: (value: string) => void;
  options: SuggestedInputOption[];
  placeholder: string;
  suggestionsLabel: string;
  value: string;
}) {
  return (
    <Field className={className} label={label}>
      <SuggestedInput
        ariaLabel={label}
        disabled={disabled}
        maxLength={500}
        onChange={onChange}
        options={options}
        placeholder={placeholder}
        suggestionsLabel={`${label} · ${suggestionsLabel}`}
        value={value}
      />
    </Field>
  );
}
