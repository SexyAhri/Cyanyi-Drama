"use client";

import { ArrowUp, CheckCheck, History, MessageCircle, MessagesSquare, PencilLine, SendHorizonal, X } from "lucide-react";
import { useId, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { storyPackageRequest, type StorySetup, type StudioProductionOptions } from "@/lib/studio/production-input";
import { cn } from "@/lib/utils";
import type { StudioAgentContext, StudioLocale, StudioModelOption, WorkspaceSnapshot } from "../types";
import { ModelPriceLine, ModelSelect } from "../components/model-select";
import { SplitNovelDialog } from "../writing/split-novel-dialog";
import { directorAssistantCopy, getDirectorComposerCopy } from "./director-assistant-copy";
import { DirectorShortcuts } from "./director-context";
import { ScriptSetupDialog } from "./script-setup-dialog";
import { describeSetup, setupBrief } from "./script-setup-data";

export function DirectorComposer({
  analysisModelId, context, locale, models, onAnalysisModelChange, onRefresh, snapshot,
  busy, awaitingApproval, input, setInput, onPick, submit, composer, initialSetup, adoptedSetup, onApply, options, onOptions,
  includeHistory, onHistory, hasHistory, originalIdea, opensTool,
}: {
  analysisModelId: string;
  context: StudioAgentContext;
  locale: StudioLocale;
  models: StudioModelOption[];
  onAnalysisModelChange: (modelId: string) => void;
  onRefresh: () => Promise<unknown> | void;
  snapshot: WorkspaceSnapshot;
  busy: boolean;
  awaitingApproval: boolean;
  input: string;
  setInput: (input: string) => void;
  onPick: (prompt: string) => void;
  submit: () => Promise<void>;
  composer: RefObject<HTMLTextAreaElement | null>;
  initialSetup?: StorySetup;
  adoptedSetup?: StorySetup;
  originalIdea?: string;
  onApply: (value: StorySetup) => void;
  options: StudioProductionOptions;
  onOptions: (options: StudioProductionOptions) => void;
  includeHistory: boolean;
  onHistory: (include: boolean) => void;
  hasHistory: boolean;
  opensTool?: boolean;
}) {
  const en = locale === "en";
  const selectedModel = models.find(model => model.id === analysisModelId);
  const needsModel = !opensTool && !selectedModel && (models.length > 0 || !!snapshot.project.config.analysisModel);
  const text = directorAssistantCopy[locale];
  const copy = getDirectorComposerCopy(context, locale, options.discussionOnly);
  const hintId = useId();
  const attached = options.storySetup;
  const editedIdea = originalIdea !== undefined && attached && originalIdea !== attached.storyIdea
    ? { ...attached, storyIdea: originalIdea } : undefined;
  const discussion = !!options.discussionOnly;
  const mode = discussion ? en ? "Discuss" : "仅讨论" : en ? "Propose" : "可提议操作";
  const modeHint = discussion
    ? en ? "Discussion only. Click to allow proposals for review." : "只给建议，点击允许提出需审批的操作"
    : en ? "Changes require approval. Click for discussion only." : "修改需先审批，点击切换为仅讨论";
  const historyLabel = includeHistory ? en ? "Use previous turns" : "参考前文" : en ? "Ignore previous turns" : "不带前文";
  const detach = en ? "Remove setup from chat" : "移除本次设定";
  const edit = en ? "Edit attached setup" : "编辑所附设定";
  const tooLong = input.trim().length > 8000;
  return (
    <form className="max-h-[65%] shrink-0 space-y-2 overflow-y-auto overscroll-contain px-3 pb-3"
      onSubmit={event => { event.preventDefault(); if (!needsModel) void submit(); }}>
      {awaitingApproval && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <CheckCheck className="size-3.5" />{text.needsApproval}
        </p>
      )}
      <div className="flex min-w-0 items-center gap-0.5">
        <ScriptSetupDialog
          locale={locale}
          initialSetup={editedIdea ?? attached ?? initialSetup}
          adoptedSetup={adoptedSetup}
          projectArtStyle={snapshot.project.config.artStyle || "realistic"}
          projectSeconds={snapshot.project.config.episodeTargetDurationSeconds}
          applyLabel={attached ? en ? "Update setup" : "更新设定" : undefined}
          onApply={(_, setup) => onApply(setup)}
          trigger={attached ? (
            <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={edit} title={edit}
              className="h-7 gap-1.5 px-2 text-xs">
              <PencilLine className="size-3.5" />{en ? "Edit setup" : "编辑设定"}
            </Button>
          ) : undefined}
        />
        <SplitNovelDialog locale={locale} models={models} onCompleted={onRefresh} projectId={snapshot.project.id}
          trigger={<Button type="button" size="sm" variant="ghost" disabled={busy} className="h-7 px-1.5 text-xs">
            {en ? "Import novel" : "上传小说"}
          </Button>} />
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {hasHistory && <>
            <Tooltip>
              <TooltipTrigger render={<Button type="button" variant={includeHistory ? "ghost" : "secondary"} size="icon-sm"
                disabled={busy} aria-label={historyLabel} aria-pressed={includeHistory} onClick={() => onHistory(!includeHistory)} />}>
                <History className={cn("size-4", !includeHistory && "text-primary")} />
              </TooltipTrigger>
              <TooltipContent>{historyLabel}</TooltipContent>
            </Tooltip>
            <DirectorShortcuts context={context} locale={locale} onPick={onPick} busy={busy} />
          </>}
        </div>
      </div>
      <div className="rounded-2xl bg-card p-1.5 ring-1 ring-border transition-shadow focus-within:ring-2 focus-within:ring-primary/65">
        {attached && (
          <div className="space-y-1 rounded-xl bg-background/80 p-1.5 text-xs">
            <div className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 flex-1 truncate pl-1 font-medium" title={setupBrief(attached, locale)}>
                {describeSetup(attached, locale)}
              </span>
              <Button type="button" size="icon-xs" variant="ghost" disabled={busy} aria-label={detach} title={detach}
                onClick={() => {
                  if (Object.values(storyPackageRequest).some(prompt => input.trim() === prompt)) setInput("");
                  onOptions({ ...options, storySetup: undefined });
                }}><X /></Button>
            </div>
            {editedIdea && (
              <Button type="button" size="xs" variant="ghost" className="text-primary" disabled={busy}
                onClick={() => onApply(editedIdea)}>
                <PencilLine />{en ? "Use the latest original idea" : "同步最新原创草稿"}
              </Button>
            )}
            <div className="flex flex-wrap gap-1">
              <Button type="button" size="xs" variant="secondary" disabled={busy}
                onClick={() => {
                  onOptions({ ...options, discussionOnly: true });
                  onPick(en ? "Draft a strong opening from the attached setup, with action and dialogue." : "请按所附设定试写一个有吸引力的开场，包含动作和对白。");
                }}>
                <MessageCircle />{en ? "Try an opening" : "试写开场"}
              </Button>
              <Button type="button" size="xs" variant="ghost" disabled={busy}
                onClick={() => {
                  onOptions({ ...options, discussionOnly: false });
                  onPick(storyPackageRequest[locale]);
                }}>
                <SendHorizonal />{en ? "Plan series" : "生成策划"}
              </Button>
            </div>
          </div>
        )}
        <Textarea
          ref={composer}
          aria-label={copy.placeholder}
          aria-describedby={copy.hint ? hintId : undefined}
          className="max-h-36 min-h-[4.75rem] resize-none rounded-xl border-0 bg-transparent px-2.5 py-2.5 text-sm leading-6 shadow-none focus-visible:ring-0 dark:bg-transparent [@media(max-height:640px)]:max-h-16 [@media(max-height:640px)]:min-h-12 [@media(max-height:640px)]:py-1.5"
          disabled={busy}
          onChange={event => setInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              if (!needsModel) void submit();
            }
          }}
          placeholder={copy.placeholder}
          value={input}
        />
        <div className="flex min-w-0 items-center gap-1 px-1 pb-0.5">
          <div className="min-w-0 flex-1">
            <ModelSelect ariaLabel={text.model} className="h-7 border-transparent bg-transparent px-1.5 text-[11px] shadow-none hover:bg-muted"
              disabled={busy} models={models} onChange={onAnalysisModelChange}
              placeholder={text.noModel} size="sm" value={analysisModelId} />
          </div>
          <Tooltip>
            <TooltipTrigger render={<Button type="button" disabled={busy} aria-pressed={discussion}
              onClick={() => onOptions({ ...options, discussionOnly: !discussion })}
              className={cn("h-7 gap-1 px-1.5 text-[11px] font-normal", discussion ? "bg-primary/10 text-primary" : "text-muted-foreground")}
              variant="ghost" size="xs" />}>
              <MessagesSquare className="size-3.5" />{mode}
            </TooltipTrigger>
            <TooltipContent>{modeHint}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger render={<Button aria-label={text.send} className="size-8 shrink-0 rounded-full"
              disabled={!input.trim() || tooLong || busy || needsModel} size="icon-sm" type="submit" />}>
              {busy ? <span className="size-2 rounded-full bg-current motion-safe:animate-pulse" aria-hidden /> : <ArrowUp />}
            </TooltipTrigger>
            <TooltipContent>{text.inputHint}</TooltipContent>
          </Tooltip>
        </div>
        {needsModel ? (
          <p role="status" className="px-2 text-xs text-destructive">
            {en ? "The saved model is unavailable. Choose another model." : "原模型不可用，请重新选择。"}
          </p>
        ) : <ModelPriceLine model={selectedModel} en={en} />}
      </div>
      {tooLong && <p role="status" className="text-xs text-destructive">{en ? "Limit each message to 8,000 characters." : "单条消息最多 8000 字。"}</p>}
      {copy.hint && <p id={hintId} className="px-1 text-[11px] leading-5 text-muted-foreground">{copy.hint}</p>}
      {hasHistory && !includeHistory && <button type="button" className="px-1 text-xs text-muted-foreground hover:underline"
        onClick={() => onHistory(true)}>{en ? "History off · Use previous turns" : "当前不带前文 · 恢复参考"}</button>}
    </form>
  );
}
