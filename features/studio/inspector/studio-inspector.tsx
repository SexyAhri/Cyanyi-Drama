"use client";

import { Clapperboard, ListChecks, Maximize2, Minimize2, WalletCards, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DirectorSetup } from "./use-director-setup";

import type {
  StudioAgentContext,
  StudioLocale,
  StudioModelOption,
  StudioSelectionContext,
  WorkspaceSnapshot,
} from "../types";
import { AgentPanel } from "./agent-panel";
import type { DirectorToolProps } from "./director-tool-props";
import { CostsPanel } from "./costs-panel";
import { OperationsPanel } from "./operations-panel";
import { TraceDialog } from "./trace-dialog";

const copy = {
  "zh-CN": { agent: "导演助手", costs: "费用", operations: "任务" },
  en: { agent: "Director", costs: "Costs", operations: "Tasks" },
} as const;

export type InspectorTab = "agent" | "operations" | "costs";

export function StudioInspector({
  visible,
  videoModel,
  activeTab,
  expanded,
  onTabChange,
  onExpand,
  onClose,
  director,
  analysisModelId,
  context,
  locale,
  onRefresh,
  models,
  onAnalysisModelChange,
  snapshot,
  selections,
  onSelectContext,
  onLocate,
  onEditContext,
  beforeSend,
  beforeTool,
  focusOperationId,
}: {
  activeTab: InspectorTab;
  visible: boolean;
  videoModel?: StudioModelOption;
  expanded: boolean;
  onTabChange: (tab: InspectorTab) => void;
  onExpand: () => void;
  onClose: () => void;
  director: DirectorSetup;
  analysisModelId: string;
  context: StudioAgentContext;
  locale: StudioLocale;
  onRefresh: () => Promise<unknown> | void;
  models: StudioModelOption[];
  onAnalysisModelChange: (modelId: string) => void;
  snapshot: WorkspaceSnapshot;
  selections?: StudioSelectionContext[];
  onSelectContext?: (selection: StudioSelectionContext) => void;
  onLocate: DirectorToolProps["onLocate"];
  onEditContext?: (selection: StudioSelectionContext) => void;
  beforeSend?: () => Promise<boolean>;
  beforeTool?: DirectorToolProps["beforeSend"];
  focusOperationId?: string;
}) {
  const text = copy[locale];
  const [traceId, setTraceId] = useState("");
  const [taskOverride, setTaskOverride] = useState<{ source?: string; id: string }>();
  const taskEpisode = taskOverride && taskOverride.source === context.episodeId && !focusOperationId
    ? snapshot.project.episodes.find(ep => ep.id === taskOverride.id) : undefined;
  const en = locale === "en";
  const resize = expanded ? en ? "Restore width" : "恢复宽度" : en ? "Widen panel" : "加宽侧栏";
  return (
    <>
      <Tabs
        className="h-full min-h-0 min-w-0 gap-0 overflow-hidden bg-background"
        onValueChange={(value) => {
          setTaskOverride(undefined);
          onTabChange(value as InspectorTab);
        }}
        value={activeTab}
      >
        <div className="flex shrink-0 items-center gap-1 px-2 pt-1">
          <TabsList className="mr-auto h-11 min-w-0 gap-0.5" variant="line">
            <TabsTrigger value="agent" className="gap-1 px-2">
              <Clapperboard className="size-3.5" />{text.agent}
            </TabsTrigger>
            <TabsTrigger value="operations" className="gap-1 px-2">
              <ListChecks className="size-3.5" />{text.operations}
            </TabsTrigger>
            <TabsTrigger value="costs" className="gap-1 px-2">
              <WalletCards className="size-3.5" />{text.costs}
            </TabsTrigger>
          </TabsList>
          <Button type="button" className="hidden lg:inline-flex" aria-label={resize} title={resize}
            size="icon-sm" variant="ghost" onClick={onExpand}>
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" onClick={onClose}
            aria-label={en ? "Close panel" : "关闭侧栏"}><X /></Button>
        </div>
        <TabsContent
          keepMounted
          className="min-h-0 overflow-hidden data-hidden:hidden"
          value="agent"
        >
          <AgentPanel
            videoModel={videoModel}
            active={visible && activeTab === "agent"}
            director={director}
            analysisModelId={analysisModelId}
            context={context}
            locale={locale}
            models={models}
            onAnalysisModelChange={onAnalysisModelChange}
            onRefresh={onRefresh}
            snapshot={snapshot}
            selections={selections}
            onSelectContext={onSelectContext}
            onLocate={onLocate}
            onTasks={episodeId => {
              setTaskOverride(episodeId && episodeId !== context.episodeId
                ? { source: context.episodeId, id: episodeId } : undefined);
              onTabChange("operations");
            }}
            onEditContext={onEditContext}
            beforeSend={beforeSend}
            beforeTool={beforeTool}
          />
        </TabsContent>
        <TabsContent className="flex min-h-0 flex-col border-t data-hidden:hidden" value="operations">
          {taskEpisode && <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 text-xs">
            <span className="truncate">{en ? "Ep. " : "第 "}{taskEpisode.episodeNumber}{en ? "" : " 集"}</span>
            <Button size="xs" variant="ghost" onClick={() => setTaskOverride(undefined)}>{en ? "Current episode" : "回到当前集"}</Button>
          </div>}
          <OperationsPanel
            episodeId={taskEpisode?.id ?? context.episodeId}
            focusOperationId={focusOperationId}
            locale={locale}
            onLocate={onLocate}
            onRefresh={onRefresh}
            onTrace={setTraceId}
            snapshot={snapshot}
          />
        </TabsContent>
        <TabsContent className="min-h-0 border-t" value="costs">
          {activeTab === "costs" ? (
            <CostsPanel locale={locale} projectId={snapshot.project.id} />
          ) : null}
        </TabsContent>
      </Tabs>
      <TraceDialog
        locale={locale}
        onOpenChange={(open) => {
          if (!open) setTraceId("");
        }}
        traceId={traceId}
      />
    </>
  );
}
