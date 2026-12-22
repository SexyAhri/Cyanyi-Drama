"use client";

import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { estimateSpeechDurationSeconds } from "@/lib/episodes/speech-duration";
import { loadStudioStoryboard } from "../api";
import { useStudioCacheRevision } from "../hooks/use-studio-cache-revision";
import { shotDurationChange } from "../shots/shot-view-model";
import { sourceSpeechLines } from "../storyboard/storyboard-view-model";
import type { StudioModelOption, StudioStoryboardPanel } from "../types";
import type { DirectorToolProps } from "./director-tool-props";

type Props = Pick<DirectorToolProps,"snapshot" | "context" | "locale" | "onLocate"> & { videoModel?: StudioModelOption };
type Finding = { text: string; panelId?: string; stage: "assets" | "storyboard" | "audio" | "shots" | "delivery" };

export function directorChecks({ context, locale, snapshot, videoModel }: Omit<Props, "onLocate">, panels: StudioStoryboardPanel[]) {
  const en = locale === "en";
  const issues: Finding[] = [];
  const ready = snapshot.readiness?.episodes[context.episodeId ?? ""];
  const { stageId } = context;
  const assets = snapshot.readiness?.assets;
  if (stageId === "assets" && assets && assets.total > assets.adopted) {
    const count = assets.total - assets.adopted;
    issues.push({ stage: "assets", text: en ? count + " project assets need a selected image" : "项目中有 " + count + " 个资产未选定参考图" });
  }
  if (ready && (stageId === "delivery" || stageId === "audio") && ready.voiceLines > ready.generatedVoices) {
    const n = ready.voiceLines - ready.generatedVoices;
    issues.push({ stage: "audio", text: en ? n + " lines without voice audio" : n + " 句台词还没有配音素材" });
  }
  if (ready && stageId === "delivery" && ready.adoptedVideos < ready.panels) {
    const n = ready.panels - ready.adoptedVideos;
    issues.push({ stage: "shots", text: en ? n + " shots without selected video" : n + " 个镜头尚未选用视频" });
  }
  if (ready?.storyboard && !ready.storyboardApproved && ["shots","delivery"].includes(stageId)) {
    issues.push({ stage: "storyboard", text: en ? "Review the board before generating" : "分镜有待复核内容，请确认后再生成" });
  }
  const selected = context.selection?.kind === "panel" ? context.selection.id : undefined;
  for (const [i, p] of panels.entries()) {
    if (selected && p.id !== selected) continue;
    const add = (text: string) => issues.push({ stage: "storyboard", panelId: p.id,
      text: (en ? "Shot " : "镜头 ") + (p.panelIndex + 1) + " · " + text });
    const speech = sourceSpeechLines(p).map(line => line.content).join(" ") || [p.lipSyncText,p.voiceoverText].filter(Boolean).join(" ");
    if (speech && p.durationSeconds) {
      const need = estimateSpeechDurationSeconds(speech);
      if (need > p.durationSeconds) add(en ? "Speech needs ~" + need + "s in " + p.durationSeconds + "s"
        : "台词预计需 " + need + " 秒，当前仅 " + p.durationSeconds + " 秒");
    }
    const prev = panels[i-1];
    if (prev && prev.locationName && prev.locationName === p.locationName && prev.sceneNumber === p.sceneNumber) {
      if (p.shotType && p.shotType === prev.shotType && p.cameraMove && p.cameraMove === prev.cameraMove)
        add(en ? "Same framing and move as previous shot" : "与上一镜景别、运镜相同，核对剪辑节奏");
      if (prev.endState?.props && p.startState?.props && typeof prev.endState.props === "string" &&
        typeof p.startState.props === "string" && prev.endState.props.trim() !== p.startState.props.trim())
        add(en ? "Prop state differs from the previous ending" : "道具状态与上镜结尾不同，请核对衔接");
    }
    const durations = shotDurationChange(p.durationSeconds, videoModel);
    if (durations?.length) add(en ? "Project video model uses " + durations.join(" + ") + "s" :
      "项目视频模型会按 " + durations.join(" + ") + " 秒处理");
    if (videoModel?.requiresReference && !p.imageAssetId && stageId === "shots")
      issues.push({ stage: "shots", panelId: p.id, text: en ? "Project video model requires a reference frame" : "项目视频模型需要参考图，此镜尚未选帧" });
  }
  return issues;
}

export function DirectorWarnings(props: Props) {
  const { context, snapshot, locale, onLocate } = props;
  const [result, setResult] = useState<{ key: string; panels: StudioStoryboardPanel[] }>();
  const revision = useStudioCacheRevision();
  const project = snapshot.project.id;
  const episode = context.episodeId;
  const key = project + "/" + episode + "/" + revision;
  const inspect = ["storyboard", "shots", "audio", "delivery"].includes(context.stageId);
  useEffect(() => {
    if (!inspect || !episode) return;
    const controller = new AbortController();
    void loadStudioStoryboard(project, episode, controller.signal)
      .then(({ storyboard }) => { if (!controller.signal.aborted) setResult({ key, panels: storyboard?.panels ?? [] }); })
      .catch(() => { if (!controller.signal.aborted) setResult(undefined); });
    return () => controller.abort();
  }, [episode, project, key, inspect]);
  if (!episode) return null;
  const issues = directorChecks(props, inspect && result?.key === key ? result.panels : []);
  if (!issues.length) return null;
  return <details className="mt-1 text-xs">
    <summary className="flex cursor-pointer items-center gap-1.5 rounded-md py-1 text-muted-foreground">
      <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"/>
      <span className="truncate">{issues[0].text}</span>
      <span className="ml-auto shrink-0 text-primary">{locale === "en" ? "View" : "查看"} ({issues.length})</span>
    </summary>
    <div className="max-h-28 overflow-auto overscroll-contain">
      {issues.map((issue, i) => <button type="button" key={i} className="block w-full rounded px-1 py-1.5 text-left leading-5 hover:bg-muted"
        onClick={() => onLocate(episode, issue.panelId, issue.stage)}>{issue.text} ↗</button>)}
    </div>
  </details>;
}
