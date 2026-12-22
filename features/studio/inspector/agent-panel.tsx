"use client";
import type { StudioProductionOptions } from "@/lib/studio/production-input";
import { AlertCircle, ArrowDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { MessageList } from "@/components/agent/message";
import { removeMessageGroup, trimMessagesForRegeneration } from "@/components/agent/chat/chat-utils";
import type { ToolRegistry } from "@/components/agent/tool/tool-registry";
import { Button } from "@/components/ui/button";
import type { AgentMessage } from "@/lib/agent/types";
import { useAgent } from "@/hooks/use-agent";
import { directorIntent, isProjectQuestion, requestedEpisode, type DirectorTool } from "@/lib/studio/director-intent";
import { DirectorTools, DirectorWorkbench } from "./director-tools";
import type { DirectorToolProps } from "./director-tool-props";
import { toast } from "sonner";

import type {
  StudioAgentContext,
  StudioLocale,
  StudioModelOption,
  StudioSelectionContext,
  WorkspaceSnapshot,
} from "../types";
import { createStudioAgentAdapter } from "./studio-agent-adapter";
import { directorAssistantCopy } from "./director-assistant-copy";
import { DirectorPromptReview } from "./director-prompt-review";
import { DirectorSetupReview } from "./director-setup-review";
import { DirectorContextBar, DirectorIdeas, directorContext, type DirectorFocus } from "./director-context";
import { DirectorComposer } from "./director-composer";
import { appendDirectorSuggestion, directorConversation, directorHistory, storedProductionOptions } from "./director-conversation";
import { describeSetup } from "./script-setup-data";
import type { DirectorSetup } from "./use-director-setup";

const operations = [
  "cancel_media_task",
  "cancel_workflow",
  "pause_workflow",
  "resume_workflow",
  "revise_screenplay",
  "retry_media_task",
  "retry_workflow",
  "update_canvas_prompt",
  "start_script_organization",
  "start_storyboard_generation",
  "start_voice_analysis",
  "start_voice_design",
  "start_episode_adaptation",
  "start_asset_visual_design",
  "start_story_package_generation",
  "start_episode_preproduction",
  "start_manuscript_analysis",
  "start_original_episode_generation",
] as const;

function createStudioToolRegistry(locale: StudioLocale): ToolRegistry {
  const labels =
    locale === "en"
      ? [
          "Cancel media task",
          "Cancel workflow",
          "Pause workflow",
          "Resume workflow",
          "Revise screenplay",
          "Retry media task",
          "Retry workflow",
          "Update canvas prompt",
          "Organize scenes and assets",
          "Generate storyboard",
          "Analyze dialogue",
          "Design voice performance",
          "Adapt episode faithfully",
          "Design asset appearance",
          "Generate complete story package",
          "Continue episode preproduction",
          "Build source adaptation dossier",
          "Continue original episode",
        ]
      : [
          "取消媒体任务",
          "取消工作流",
          "暂停工作流",
          "恢复工作流",
          "修改剧本",
          "重试媒体任务",
          "重试工作流",
          "修改画布提示词草稿",
          "AI 场次与资产整理",
          "分镜生成",
          "台词分析",
          "配音表演设计",
          "忠实剧本改编",
          "资产视觉设计",
          "生成完整策划包",
          "继续本集前期制作",
          "建立原著改编资料",
          "续写原创本集正文",
        ];
  const description =
    locale === "en"
      ? "Requires your approval before changing production state."
      : "更改制作状态前需要你的批准。";
  return Object.fromEntries(
    operations.map((name, index) => [
      name,
      {
        label: labels[index],
        name,
        description:
          name === "start_story_package_generation"
            ? locale === "en"
              ? "Generate the complete story package and episode one from the current setup."
              : "根据当前设定生成完整策划包和第一集正文。"
            : description,
        showArgs:
          name === "revise_screenplay" || name === "update_canvas_prompt",
        ...(name.startsWith("start_")
          ? {
              hideProcessDetails: true,
              renderResult: () => (
                <p className="text-xs text-muted-foreground">
                  {locale === "en"
                      ? "Submitted. Follow progress and results in Tasks."
                      : "已提交，可在任务栏查看进度与结果。"}
                </p>
              ),
            }
          : {}),
        ...(name === "start_story_package_generation"
          ? {
              renderReview: (value: unknown) => <DirectorSetupReview value={value} locale={locale} />,
              progressLabel:
                locale === "en" ? "Live package output" : "策划包实时输出",
              renderProgress: ({ text }: { text: string }) => (
                <div className="space-y-2">
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-anywhere rounded-md bg-muted/60 p-3 font-mono text-[11px] leading-relaxed">
                    {text}
                  </pre>
                </div>
              ),
            }
          : {}),
        ...(name === "update_canvas_prompt"
          ? {
              renderArgs: (value: unknown) => (
                <DirectorPromptReview value={value} locale={locale} />
              ),
              renderResult: (value: unknown) => (
                <DirectorPromptReview value={value} locale={locale} completed />
              ),
            }
          : {}),
      },
    ]),
  );
}

export function AgentPanel({
  active = true,
  videoModel,
  onLocate,
  onTasks,
  beforeTool,
  analysisModelId,
  context: current,
  director,
  locale,
  models,
  onAnalysisModelChange,
  onRefresh,
  snapshot,
  selections,
  onSelectContext,
  onEditContext,
  beforeSend,
}: {
  analysisModelId: string;
  context: StudioAgentContext;
  director?: DirectorSetup;
  locale: StudioLocale;
  models: StudioModelOption[];
  onAnalysisModelChange: (modelId: string) => void;
  onRefresh: () => Promise<unknown> | void;
  snapshot: WorkspaceSnapshot;
  selections?: StudioSelectionContext[];
  onSelectContext?: (selection: StudioSelectionContext) => void;
  onEditContext?: (selection: StudioSelectionContext) => void;
  beforeSend?: () => Promise<boolean>;
  active?: boolean;
  videoModel?: StudioModelOption;
  beforeTool?: DirectorToolProps["beforeSend"];
  onLocate?: DirectorToolProps["onLocate"];
  onTasks?: DirectorToolProps["onTasks"];
}) {
  const text = directorAssistantCopy[locale];
  const [input, setInput] = useState("");
  const [localOptions, setLocalOptions] = useState<StudioProductionOptions>({});
  const options = director?.options ?? localOptions;
  const changeOptions = director?.changeOptions ?? setLocalOptions;
  const [includeHistory, setIncludeHistory] = useState(true);
  const [focus, setFocus] = useState<DirectorFocus>("follow");
  const context = directorContext(current, focus);
  const [workbench, setWorkbench] = useState<{ tool: DirectorTool; target: StudioAgentContext; instruction?: string; projectId: string }>();
  const [preparing, setPreparing] = useState(false);
  const submitting = useRef(false);
  const failed = useRef(false);
  const [showJump, setShowJump] = useState(false);
  const scrollPane = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const followTail = useRef(true);
  const adapter = useMemo(() => createStudioAgentAdapter(snapshot.project.id), [snapshot.project.id]);
  const registry = useMemo(() => createStudioToolRegistry(locale), [locale]);
  const agent = useAgent({
    adapter,
    threadId: "studio:" + snapshot.project.id,
    onEvent: event => {
      if (event.type === "tool.done") void onRefresh();
    },
    onError: () => { failed.current = true; },
  });
  const { reset, loadMessages } = agent;
  const [loadedKey, setLoadedKey] = useState<string>();
  const busy = preparing || agent.isLoading || agent.isStreaming;
  const awaitingApproval = agent.messages.some(message => message.toolCall?.status === "pending");
  const contextKey = director?.key ?? "studio:chat:" + snapshot.project.id;
  const historyKey = contextKey + ":messages";
  const draftKey = contextKey + ":draft";
  const discussion = director?.discussion;
  const source = director?.sourceFor(context.episodeId);

  useEffect(() => {
    reset();
    let draft = "";
    try {
      const saved = localStorage.getItem(historyKey) ?? localStorage.getItem("studio:chat:" + snapshot.project.id);
      loadMessages(directorHistory(JSON.parse(saved ?? "[]")));
    } catch { /* History is optional. */ }
    try { draft = sessionStorage.getItem(draftKey) ?? ""; } catch { /* Session storage may be disabled. */ }
    setInput(draft);
    setLoadedKey(contextKey);
    setIncludeHistory(true);
    setFocus("follow");
    setWorkbench(undefined);
    followTail.current = true;
    setShowJump(false);
  }, [contextKey, historyKey, draftKey, snapshot.project.id, reset, loadMessages]);

  useEffect(() => {
    if (loadedKey !== contextKey) return;
    try {
      if (input) sessionStorage.setItem(draftKey, input);
      else sessionStorage.removeItem(draftKey);
    } catch { /* The in-memory draft remains available. */ }
  }, [contextKey, draftKey, input, loadedKey]);

  useEffect(() => {
    if (loadedKey !== contextKey || busy) return;
    try { localStorage.setItem(historyKey, JSON.stringify(directorHistory(agent.messages))); }
    catch { /* Keep chatting when storage is unavailable. */ }
  }, [agent.messages, busy, contextKey, historyKey, loadedKey]);

  useEffect(() => {
    if (!discussion) return;
    setWorkbench(undefined);
    setFocus("follow");
    followTail.current = true;
    if (discussion.quote) {
      const prompt = discussion.quote;
      setInput(value => appendDirectorSuggestion(value, prompt));
    }
    const id = requestAnimationFrame(() => composer.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [discussion]);

  useEffect(() => {
    const pane = scrollPane.current;
    if (!pane) return;
    const scroll = () => {
      if (!agent.messages.length && !agent.error) pane.scrollTop = 0;
      else if (followTail.current) pane.scrollTop = pane.scrollHeight;
    };
    scroll();
    const resize = new ResizeObserver(scroll);
    resize.observe(pane);
    return () => resize.disconnect();
  }, [agent.messages, agent.error, busy]);

  function setComposerDraft(prompt: string) {
    setInput(value => appendDirectorSuggestion(value, prompt));
    requestAnimationFrame(() => {
      const field = composer.current;
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    });
  }

  function handleEditMessage(message: AgentMessage) {
    if (message.role !== "user" || busy) return;
    const original = agent.messages.find(item => item.id === message.id) ?? message;
    setInput(original.content);
    changeOptions(storedProductionOptions(original.metadata?.productionOptions) ?? {});
    composer.current?.focus();
  }

  function handleDeleteMessage(messageId: string) {
    if (!busy) loadMessages(removeMessageGroup(agent.messages, messageId));
  }

  function openTool(tool: DirectorTool, instruction?: string) {
    let target = context;
    if (tool === "production") {
      const number = requestedEpisode(instruction ?? "");
      const episodeId = number === undefined ? context.episodeId ?? current.episodeId :
        snapshot.project.episodes.find(ep => ep.episodeNumber === number)?.id;
      if (!episodeId) {
        toast.error(locale === "en" ? "Select an existing episode first." : "请选择已存在的剧集后再安排制作。");
        return;
      }
      target = { stageId: context.stageId, episodeId };
    }
    if (tool === "extension" || tool === "continuity") target = directorContext(current, "project");
    setWorkbench({ tool, target, instruction, projectId: snapshot.project.id });
  }

  function toolForMessage(message: string) {
    if (onLocate && onTasks && !options.discussionOnly && !awaitingApproval)
      return directorIntent(message, context.selection?.kind === "panel");
  }

  async function send(message: string, previous?: AgentMessage) {
    if (!message || message.length > 8000 || busy || submitting.current) return;
    const intent = previous ? undefined : toolForMessage(message);
    if (intent) {
      openTool(intent, message);
      return;
    }
    const projectQuestion = isProjectQuestion(message);
    const model = models.find(item => item.id === analysisModelId);
    if (!model && (models.length > 0 || snapshot.project.config.analysisModel)) return;
    submitting.current = true;
    setPreparing(true);
    try {
      if (beforeSend && !(await beforeSend())) return;
      const productionOptions = previous
        ? storedProductionOptions(previous.metadata?.productionOptions) ?? {}
        : options;
      const history = previous ? trimMessagesForRegeneration(agent.messages, previous.id) : agent.messages;
      if (previous) loadMessages(history);
      failed.current = false;
      followTail.current = true;
      setShowJump(false);
      await agent.sendMessage(message, {
        metadata: {
          locale,
          studioContext: projectQuestion ? directorContext(current, "project") : context,
          productionOptions,
          conversation: directorConversation(history, productionOptions, includeHistory),
          studioAgentModel: model ? { channelId: model.channelId, model: model.modelId } : undefined,
        },
      });
      if (failed.current) {
        if (previous && !input) { setInput(message); changeOptions(productionOptions); }
      } else if (!previous) {
        setInput(value => value.trim() === message ? "" : value);
      }
    } finally {
      submitting.current = false;
      setPreparing(false);
    }
  }

  async function handleRegenerateMessage(messageId: string) {
    const previous = findPreviousUserMessage(agent.messages, messageId);
    if (previous) await send(previous.content, previous);
  }

  const displayedMessages = useMemo(() => agent.messages.map(message => {
    if (message.role !== "user") return message;
    const setup = storedProductionOptions(message.metadata?.productionOptions)?.storySetup;
    if (!setup) return message;
    return { ...message, content: (locale === "en" ? "Setup · " : "剧本设定 · ") + describeSetup(setup, locale) + "\n\n" + message.content };
  }), [agent.messages, locale]);

  const closeTool = () => setWorkbench(undefined);
  if (workbench?.projectId === snapshot.project.id && onLocate && onTasks) {
    return <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <DirectorWorkbench tool={workbench.tool} close={closeTool}
        snapshot={snapshot} locale={locale} context={workbench.target}
        models={models} model={models.find(item => item.id === analysisModelId)}
        instruction={workbench.instruction} beforeSend={beforeTool ?? beforeSend}
        onRefresh={onRefresh} onLocate={onLocate} onTasks={onTasks}
        onDraft={value => { closeTool(); setInput(value); requestAnimationFrame(() => composer.current?.focus()); }}
      />
    </div>;
  }
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <DirectorContextBar context={context} current={current} focus={focus} onFocus={setFocus} locale={locale}
        snapshot={snapshot} selections={selections} onSelect={onSelectContext} onEdit={onEditContext} busy={busy} />
      {onLocate && onTasks && !options.discussionOnly && <DirectorTools
        {...{ context, snapshot, locale, onLocate, active, videoModel }} busy={busy || awaitingApproval} onOpen={openTool} />}

      <div
        ref={scrollPane}
        aria-busy={agent.isLoading || agent.isStreaming}
        aria-label={text.messages}
        aria-live="polite"
        aria-relevant="additions text"
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-2"
        role="log"
        onScroll={(event) => {
          const pane = event.currentTarget;
          const nearBottom =
            pane.scrollHeight - pane.scrollTop - pane.clientHeight < 96;
          followTail.current = nearBottom;
          setShowJump(!nearBottom);
        }}
      >
        {agent.isLoading || agent.isStreaming ? (
          <span className="sr-only" role="status">
            {text.working}
          </span>
        ) : null}
        {agent.messages.length ? (
          <MessageList
            locale={locale}
            messages={displayedMessages}
            onApprove={async (approvalId) => {
              if (busy || submitting.current) return;
              submitting.current = true;
              setPreparing(true);
              try {
                if (beforeSend && !(await beforeSend())) return;
                await agent.approveToolCall(approvalId);
              } finally {
                submitting.current = false;
                setPreparing(false);
              }
            }}
            onDeny={agent.denyToolCall}
            onDeleteMessage={handleDeleteMessage}
            onEditMessage={handleEditMessage}
            onRegenerateMessage={handleRegenerateMessage}
            pendingApprovalIds={agent.pendingApprovalIds}
            registry={registry}
            isThinking={busy}
          />
        ) : (
          <DirectorIdeas context={context} locale={locale} snapshot={snapshot} onPick={setComposerDraft} busy={busy} />
        )}
        {agent.error ? (
          <div
            className="mt-4 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-xs"
            role="alert"
          >
            <p className="flex items-center gap-2 font-medium">
              <AlertCircle className="size-3.5 text-destructive" aria-hidden="true" />
              {text.errorTitle}
            </p>
            <p className="mt-1.5 leading-5 text-muted-foreground">
              {text.errorRecovery}
            </p>
            <details className="mt-2">
              <summary className="cursor-pointer text-muted-foreground">
                {text.errorDetails}
              </summary>
              <p className="mt-2 max-h-28 overflow-y-auto whitespace-pre-wrap break-anywhere leading-5 text-muted-foreground">
                {agent.error.message}
              </p>
            </details>
          </div>
        ) : null}
      </div>
      {showJump && agent.messages.length > 0 && (
        <div className="flex shrink-0 justify-center pb-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-full text-xs shadow-sm"
            onClick={() => {
              followTail.current = true;
              setShowJump(false);
              if (scrollPane.current)
                scrollPane.current.scrollTop = scrollPane.current.scrollHeight;
            }}
          >
            <ArrowDown className="size-3" />
            {text.jump}
          </Button>
        </div>
      )}

      <DirectorComposer
        opensTool={Boolean(toolForMessage(input))}
        locale={locale} context={context} snapshot={snapshot} models={models}
        analysisModelId={analysisModelId} onAnalysisModelChange={onAnalysisModelChange} onRefresh={onRefresh}
        busy={busy} awaitingApproval={awaitingApproval} composer={composer} input={input} setInput={setInput}
        onPick={setComposerDraft} submit={() => send(input.trim())} initialSetup={source?.setup}
        adoptedSetup={source?.adopted} originalIdea={director?.originalIdea}
        options={options} onOptions={changeOptions} hasHistory={agent.messages.length > 0}
        includeHistory={includeHistory} onHistory={setIncludeHistory}
        onApply={value => {
          if (director) director.apply(value, "attach");
          else changeOptions({ ...options, storySetup: value });
          requestAnimationFrame(() => composer.current?.focus());
        }}
      />
    </div>
  );
}

function findPreviousUserMessage(messages: AgentMessage[], messageId: string) {
  const targetIndex = messages.findIndex((message) => message.id === messageId);
  if (targetIndex < 0) return null;
  for (let index = targetIndex - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") return messages[index] ?? null;
  }
  return null;
}
