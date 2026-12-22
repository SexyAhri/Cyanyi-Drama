"use client";

import {
  Ban,
  Pause,
  Play,
  Settings2,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusIndicator } from "../components/status-indicator";
import { ModelSelect } from "../components/model-select";
import { getStudioCopy } from "../i18n";
import { runtimeStatusToStageStatus } from "../stage-state";
import type {
  StudioLocale,
  StudioModelOption,
  WorkflowRunSummary,
} from "../types";

type WorkflowAction = "cancel" | "continue" | "pause" | "resume";

export function WritingFlowPanel({
  onConfigure,
  hasStructuredScript,
  isPackageSource,
  onReusePackage,
  canReusePackage,
  analysisModelId,
  models,
  onAnalysisModelChange,
  controllableWorkflow,
  canStartPlacement,
  isActing,
  locale,
  onControl,
  onStartPlacement,
  workflowActive,
  hasShots,
  hasText,
  editing,
}: {
  onConfigure: () => void;
  hasStructuredScript: boolean;
  isPackageSource: boolean;
  onReusePackage: () => void;
  canReusePackage: boolean;
  analysisModelId: string;
  models: StudioModelOption[];
  onAnalysisModelChange: (value: string) => void;
  controllableWorkflow?: WorkflowRunSummary;
  canStartPlacement: boolean;
  isActing: boolean;
  locale: StudioLocale;
  onControl: (runId: string, action: WorkflowAction) => void;
  onStartPlacement: () => void;
  workflowActive: boolean;
  hasShots: boolean;
  hasText: boolean;
  editing: boolean;
}) {
  const en = locale === "en";
  return (
    <>
      {models.length ? (
        <ModelSelect
          size="sm"
          className="w-40 sm:w-52"
          models={models}
          value={analysisModelId}
          onChange={onAnalysisModelChange}
          placeholder={en ? "Text model" : "文本模型"}
          disabled={isActing || workflowActive}
        />
      ) : (
        <Button size="sm" variant="outline" onClick={onConfigure}>
          <Settings2 />
          {en ? "Configure models" : "配置模型"}
        </Button>
      )}
      {controllableWorkflow && (
        <>
          {workflowActive && <StatusIndicator
            locale={locale}
            status={runtimeStatusToStageStatus(controllableWorkflow.status)}
          />}
          <WorkflowActions
            disabled={isActing || (editing && !workflowActive)}
            locale={locale}
            onAction={(action) => onControl(controllableWorkflow.id, action)}
            status={controllableWorkflow.status}
          />
        </>
      )}
      {!workflowActive && isPackageSource && !hasStructuredScript && (
        <Button
          size="sm"
          variant="outline"
          disabled={isActing || !canReusePackage}
          onClick={onReusePackage}
        >
          {en ? "Sync from package" : "同步策划内容"}
        </Button>
      )}
      {!controllableWorkflow && hasText && models.length > 0 && (
        <Button
          size="sm"
          variant="ghost"
          disabled={isActing || !canStartPlacement}
          onClick={onStartPlacement}
        >
          <UsersRound />
          {hasStructuredScript || hasShots
            ? en
              ? "Refresh scenes & assets"
              : "重新整理场次与资产"
            : en
              ? "Extract only"
              : "仅提取场次与资产"}
        </Button>
      )}
    </>
  );
}

function WorkflowActions({
  disabled,
  locale,
  onAction,
  status,
}: {
  disabled: boolean;
  locale: StudioLocale;
  onAction: (action: WorkflowAction) => void;
  status?: string;
}) {
  const copy = getStudioCopy(locale);
  if (!status) return null;
  if (status === "failed" || status === "blocked") {
    return (
      <Button disabled={disabled} onClick={() => onAction("continue")} type="button" size="sm">
        <Play className="size-4" />
        {copy.continueWorkflow}
      </Button>
    );
  }
  if (!["queued", "running", "canceling", "paused"].includes(status))
    return null;
  return (
    <div className="flex gap-2">
      {status === "running" ? (
        <Button
          className="flex-1"
          disabled={disabled}
          onClick={() => onAction("pause")}
          type="button"
          variant="outline"
        >
          <Pause className="size-4" />
          {copy.pauseWorkflow}
        </Button>
      ) : status === "paused" ? (
        <Button
          className="flex-1"
          disabled={disabled}
          onClick={() => onAction("resume")}
          type="button"
          variant="outline"
        >
          <Play className="size-4" />
          {copy.resumeWorkflow}
        </Button>
      ) : null}
      <Button
        className="flex-1"
        disabled={disabled || status === "canceling"}
        onClick={() => onAction("cancel")}
        type="button"
        variant="outline"
      >
        <Ban className="size-4" />
        {copy.cancelWorkflow}
      </Button>
    </div>
  );
}
