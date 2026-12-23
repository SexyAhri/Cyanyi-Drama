"use client";

import { useState } from "react";
import { FilePlus2, LoaderCircle, Sparkles, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { EpisodeRecord } from "@/lib/projects/types";
import type { StorySetup } from "@/lib/studio/production-input";
import { ModelPriceLine, ModelSelect } from "../components/model-select";
import {
  DEFAULT_SETUP,
  ScriptSetupDialog,
} from "../inspector/script-setup-dialog";
import { describeSetup } from "../inspector/script-setup-data";
import { ProjectLook } from "../inspector/script-preset-library";
import { controlStudioWorkflow, generateStudioStoryPackage } from "../api";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import { SplitNovelDialog } from "./split-novel-dialog";
import { useScriptExcerpt } from "./use-script-excerpt";
import { StoryResults, storySectionText, useStoryProgress, WritingFailure } from "./story-progress";
import type {
  StudioLocale,
  StudioModelOption,
  WorkspaceSnapshot,
} from "../types";

export type ProjectDraft = {
  name?: string;
  text?: string;
  idea?: string;
  setup?: StorySetup;
  original?: boolean;
};

export function ProjectStart({
  draft,
  savedSetup,
  onSaveSetup,
  onDiscuss,
  onDiscussText,
  onDraft,
  locale,
  snapshot,
  models,
  modelId,
  onModelChange,
  createEpisode,
  onCreated,
  onRefresh,
  onActivity,
  onConfigure,
}: {
  draft: ProjectDraft;
  savedSetup?: StorySetup;
  onSaveSetup: (setup: StorySetup) => void;
  onDiscuss: (brief: string, setup: StorySetup) => void;
  onDiscussText: (text: string) => void;
  onDraft: (value: ProjectDraft) => void;
  locale: StudioLocale;
  snapshot: WorkspaceSnapshot;
  models: StudioModelOption[];
  modelId: string;
  onModelChange: (id: string) => void;
  createEpisode: (draft: {
    name: string;
    novelText?: string;
  }) => Promise<EpisodeRecord>;
  onCreated: (episode: EpisodeRecord) => void;
  onRefresh: () => Promise<WorkspaceSnapshot | null>;
  onActivity: (runId: string) => void;
  onConfigure: () => void;
}) {
  const en = locale === "en";
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);
  const previous = snapshot.workflows.find(
    (run) => run.workflowType === "story-package-generation",
  );
  const {
    name = "",
    text = "",
    idea = savedSetup?.storyIdea ?? previous?.storySetup?.storyIdea ?? "",
    setup = savedSetup ?? previous?.storySetup,
    original = Boolean(previous?.storySetup || previous?.storyPhaseCount),
  } = draft;
  const excerpt = useScriptExcerpt(text, "new", locale, onDiscussText);
  const inProgress =
    previous &&
    ["queued", "running", "paused", "canceling"].includes(previous.status);
  const failed =
    original && previous && ["failed", "blocked"].includes(previous.status);
  const hasWriting = original && Boolean(previous?.storyPhaseCount);
  const progress = useStoryProgress(hasWriting || failed ? previous : undefined, locale);
  const generated = progress.sections.find(section => section.id === "episode");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const model = models.find((item) => item.id === modelId);
  const defaultName = en ? "Episode 1" : "第 1 集";
  const project = snapshot.project;
  async function continueWriting() {
    if (!previous || busy) return;
    setBusy(true);
    setError("");
    try {
      await controlStudioWorkflow(previous.id, "continue");
      await onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : en ? "Could not continue" : "续跑失败");
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (busy) return;
    if (original && previous && inProgress) {
      onActivity(previous.id);
      return;
    }
    if (original && (failed || hasWriting) && !(await confirm({
      title: en ? "Start a separate writing run?" : "从头生成一份新策划？",
      description: en
        ? "This starts a new paid request using the current idea and settings. Saved results remain in Tasks."
        : "将用当前创意和设置重新请求模型并消耗额度。旧结果仍可在任务中查看。",
      confirmLabel: en ? "Start from scratch" : "从头生成",
    }))) return;
    setError("");
    setBusy(true);
    try {
      if (!original) {
        const created = await createEpisode({
          name: name.trim() || defaultName,
          novelText: text.trim() || undefined,
        });
        onDraft({});
        onCreated(created);
      } else if (model && (idea.trim() || setup)) {
        const submitted = await generateStudioStoryPackage(project.id, {
          channelId: model.channelId,
          model: model.modelId,
          locale: en ? "en" : "zh",
          setup: {
            ...(setup ?? DEFAULT_SETUP),
            artStyle: project.config.artStyle,
            storyIdea: idea.trim(),
          },
        });
        const refreshed = await onRefresh();
        if (
          refreshed?.workflows.some(
            (run) => run.id === submitted.workflowId && run.storySetup,
          )
        ) {
          onDraft({ ...draft, idea: undefined, setup: undefined });
        }
        if (
          !refreshed?.workflows.some((run) => run.id === submitted.workflowId)
        ) {
          onActivity(submitted.workflowId);
        }
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : en
            ? "Could not start"
            : "创建失败",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className={
        hasWriting
          ? "mx-auto flex h-full min-h-0 max-w-6xl flex-col gap-2 px-4 py-3 sm:gap-3 sm:px-8 sm:py-5"
          : "mx-auto flex h-full min-h-0 max-w-5xl flex-col gap-4 px-4 py-5 sm:px-8 sm:py-8"
      }
    >
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b pb-2">
        <Button
          type="button"
          aria-pressed={!original}
          variant={original ? "ghost" : "secondary"}
          disabled={busy}
          onClick={() => {
            onDraft({ ...draft, original: false });
            setError("");
          }}
        >
          <FilePlus2 />
          {en ? "Write" : "写剧本"}
        </Button>
        <Button
          type="button"
          aria-pressed={original}
          variant={original ? "secondary" : "ghost"}
          disabled={busy}
          onClick={() => {
            onDraft({ ...draft, original: true });
            setError("");
          }}
        >
          <Sparkles />
          {en ? "Original" : "AI 原创"}
        </Button>
        <SplitNovelDialog
          locale={locale}
          models={models}
          projectId={project.id}
          onCompleted={onRefresh}
          trigger={
            <Button
              type="button"
              disabled={busy}
              variant="outline"
              className="ml-auto"
            >
              <Upload />
              {en ? "Import" : "导入小说"}
            </Button>
          }
        />
      </div>
      {original ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <ScriptSetupDialog
              key={previous?.id}
              previewIdeas={!hasWriting && !inProgress && !setup?.genres.length}
              initialSetup={{ ...(setup ?? DEFAULT_SETUP), storyIdea: idea, artStyle: project.config.artStyle }}
              applyLabel={en ? "Apply settings" : "应用设定"}
              locale={locale}
              projectArtStyle={project.config.artStyle}
              projectSeconds={project.config.episodeTargetDurationSeconds}
              onApply={(_, value) => onSaveSetup(value)}
              onDiscuss={onDiscuss}
            />
            <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">
              {setup
                ? describeSetup(setup, locale)
                : en
                  ? `Auto genre · ${DEFAULT_SETUP.episodeCount} episodes`
                  : `自动匹配题材 · ${DEFAULT_SETUP.episodeCount} 集`}
            </span>
            {!hasWriting && (
              <span className="ml-auto flex min-w-0 max-w-[45%] items-center">
                <ProjectLook artStyle={project.config.artStyle} locale={locale} />
              </span>
            )}
          </div>
          <Textarea
            aria-label={en ? "Story idea" : "故事创意"}
            maxLength={4000}
            className={
              hasWriting
                ? "studio-manuscript h-16 min-h-14 shrink-0 resize-y overflow-y-auto px-3 py-2 leading-6 field-sizing-fixed sm:h-20"
                : "studio-manuscript min-h-32 flex-1 resize-none overflow-y-auto p-5 leading-8 field-sizing-fixed"
            }
            value={idea}
            onChange={(event) =>
              onDraft({ ...draft, idea: event.target.value })
            }
            disabled={busy}
            placeholder={
              en
                ? "Describe the protagonist, setting and conflict…"
                : "写下主角、背景和想讲的故事…"
            }
          />
        </>
      ) : (
        <>
          <Input
            className="h-11 shrink-0 border-0 bg-transparent px-1 text-lg font-semibold shadow-none md:text-lg dark:bg-transparent"
            maxLength={160}
            value={name}
            onChange={(event) =>
              onDraft({ ...draft, name: event.target.value })
            }
            aria-label={en ? "Episode title" : "剧集名称"}
            disabled={busy}
            placeholder={defaultName}
          />
          <Textarea
            aria-label={en ? "Episode text" : "本集正文"}
            onSelect={excerpt.capture}
            value={text}
            disabled={busy}
            onChange={(event) =>
              onDraft({ ...draft, text: event.target.value })
            }
            placeholder={
              en
                ? "Write or paste a script or novel excerpt…"
                : "从这里开始写，或粘贴本集剧本、小说原文…"
            }
            className="studio-manuscript min-h-32 flex-1 resize-none overflow-y-auto p-5 text-base leading-8 field-sizing-fixed sm:p-7 md:text-base"
          />
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {failed && <WritingFailure run={previous} locale={locale} phase={progress.failedPhase} onActivity={onActivity} />}
      {confirmationDialog}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {original ? (
          models.length ? (
            <div className="grid min-w-0 gap-1 max-sm:w-full sm:w-72">
              <ModelSelect
                size="sm"
                models={models}
                onChange={onModelChange}
                value={modelId}
                showChannelInTrigger
                placeholder={en ? "Writing model" : "创作模型"}
              />
              <ModelPriceLine model={model} en={en} />
            </div>
          ) : (
            <Button type="button" variant="outline" onClick={onConfigure}>
              {en ? "Configure models" : "配置模型"}
            </Button>
          )
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{text.length} {en ? "characters" : "字"}</span>
            {excerpt.action}
          </div>
        )}
          {failed && generated && !text.trim() && (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onDraft({
              ...draft, original: false, text: storySectionText({ ...generated, label: "" }),
            })}>
              {en ? "Edit as draft" : "用作编辑草稿"}
            </Button>
          )}
        {failed && (
          <Button
            className="ml-auto"
            type="button"
            disabled={busy}
            onClick={() => void continueWriting()}
          >
            {en ? "Continue with original settings" : "按原设置继续"}
          </Button>
        )}
        <Button
          className={original && !hasWriting ? "max-sm:w-full" : undefined}
          variant={failed ? "outline" : "default"}
          type="button"
          onClick={() => void submit()}
          disabled={
            busy ||
            (original && !inProgress && (!model || (!setup && !idea.trim())))
          }
        >
          {busy && <LoaderCircle className="animate-spin" />}
          {!original
            ? en
              ? "Create episode"
              : "创建剧集"
            : inProgress
              ? en
                ? "View progress"
                : "查看生成进度"
              : failed || hasWriting
                ? en
                  ? "Generate from scratch"
                  : "从头生成"
                : en
                  ? "Generate story package"
                  : "生成原创策划"}
        </Button>
      </div>
      {hasWriting && previous && (
        <StoryResults key={previous.id} progress={progress} locale={locale} />
      )}
    </div>
  );
}
