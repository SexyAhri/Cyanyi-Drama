"use client";

import { formatAmount } from "@/lib/billing/display";
import { ArrowUpRight, Check, Circle, CircleDot, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  chooseProductionTier, productionGoals, requestedGoal, type ProductionChoice, type ProductionGoal,
  type ProductionPlan, type ProductionPreview, type ProductionResult, type ProductionTier,
} from "@/lib/studio/director-production-contract";
import { controlStudioMediaTask, controlStudioWorkflow } from "../api";
import { invalidateStudioCache } from "../request-cache";
import type { DirectorToolProps } from "./director-tool-props";

const stageCopy = {
  source: ["保存正文", "Save script"], script: ["整理分场与资产", "Break down script"],
  board: ["生成分镜", "Storyboard"], assets: ["补齐参考图", "Reference images"],
  image: ["生成分镜图", "Shot images"], video: ["生成视频", "Video"],
};
const tiers: Record<ProductionTier, string[]> = {
  economy: ["经济", "Economy"], balanced: ["均衡", "Balanced"], quality: ["高质量", "Quality"],
};

async function request<T>(endpoint: string, input: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "HTTP " + response.status);
  return data;
}

function charge(choice: Pick<ProductionChoice, "amount" | "free">, en: boolean) {
  if (choice.amount === null) return en ? "Unpriced" : "未定价";
  if (choice.free) return en ? "Free" : "免费";
  return "¥" + formatAmount(choice.amount);
}

export function DirectorProduction(props: DirectorToolProps) {
  const { snapshot, context, locale } = props;
  const en = locale === "en";
  const episodes = snapshot.project.episodes;
  const episodeId = context.episodeId;
  if (!episodeId || !episodes.some(ep => ep.id === episodeId)) return <div className="space-y-1">
    <p>{en ? "Select an episode first." : "请先选择制作剧集。"}</p>
    {episodes.map(episode => <Button key={episode.id} variant="link" size="xs"
      onClick={() => props.onLocate(episode.id, undefined, "writing")}>{episode.episodeNumber} · {episode.name}</Button>)}
  </div>;
  return <ProductionSteps key={episodeId + ":" + props.instruction} {...props} episodeId={episodeId} />;
}

function ProductionSteps({ episodeId, snapshot, instruction, locale, onTasks, onLocate, beforeSend, onRefresh }:
  DirectorToolProps & { episodeId: string }) {
  const en = locale === "en";
  const lang = en ? 1 : 0;
  const endpoint = "/api/projects/" + encodeURIComponent(snapshot.project.id) + "/director-production";
  const [goal, setGoal] = useState<ProductionGoal>(() => requestedGoal(instruction));
  const [plan, setPlan] = useState<ProductionPlan>();
  const [tier] = useState<ProductionTier>(() => /便宜|省钱|经济|性价比|cheap|budget/i.test(instruction ?? "") ? "economy" :
    /高质量|高清|quality/i.test(instruction ?? "") ? "quality" : "balanced");
  const [choiceId, setChoiceId] = useState("");
  const [preview, setPreview] = useState<ProductionPreview>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelIds, setCancelIds] = useState("");
  const [cycle, setCycle] = useState(0);
  const [loading, setLoading] = useState(true);
  const running = useRef(false);
  const base = { episodeId, locale: en ? "en" : "zh", goal };

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      if (running.current) { timer = setTimeout(read, 2500); return; }
      try {
        const result = await request<ProductionPlan>(endpoint, {
          episodeId, locale: en ? "en" : "zh", goal, action: "plan",
        }, controller.signal);
        if (controller.signal.aborted || running.current) return;
        setPlan(result);
        setError("");
        if (result.activity) timer = setTimeout(read, 4000);
      } catch (e) {
        if (!controller.signal.aborted) {
          setPlan(undefined);
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [cycle, episodeId, en, goal, endpoint]);

  function reload() {
    setLoading(true); setPreview(undefined); setCancelIds(""); setChoiceId(""); setError("");
    setCycle(value => value + 1);
  }
  const selected = plan?.choices.find(row => row.id === choiceId) ??
    chooseProductionTier(plan?.choices ?? [], tier) ?? plan?.choices[0];
  const next = plan?.next;
  const activity = plan?.activity;
  const activityIds = activity?.ids.join("|");
  const confirmCancel = !!cancelIds && cancelIds === activityIds && activity?.canCancel;
  const text = next === "script" || next === "board";
  const disabled = loading || busy;

  async function act(action: "preview" | "submit" | "pause" | "resume" | "cancel") {
    if (!plan || disabled || running.current) return;
    running.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      if (beforeSend && !(await beforeSend())) return;
      if (action === "preview" || action === "submit") {
        if (!selected) return;
        const input = { ...base, revision: plan.revision, choiceId: selected.id, action };
        if (action === "preview") {
          setPreview(await request<ProductionPreview>(endpoint, input));
          return;
        }
        if (!preview || preview.blockers.length) return;
        const result = await request<ProductionResult>(endpoint, { ...input, approval: preview.approval });
        const summary = result.reused ? en ? "Using the existing workflow." : "已复用进行中的任务。"
          : en ? "Submitted " + result.submitted + " tasks." : "已提交 " + result.submitted + " 项任务。";
        setNotice([summary, ...result.failures].join(" "));
      } else if (activity) {
        if (action === "cancel" ? !confirmCancel : !activity.canPause) return;
        if (activity.type === "workflow") await controlStudioWorkflow(activity.ids[0], action);
        else if (action === "cancel") {
          const results = await Promise.allSettled(activity.ids.map(id => controlStudioMediaTask(id, "cancel")));
          if (results.some(row => row.status === "rejected")) setNotice(en ? "Check remaining tasks." : "部分任务未能取消，请在任务栏核对。");
        }
      }
      invalidateStudioCache(endpoint);
      reload();
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPreview(undefined); setCancelIds("");
    } finally { running.current = false; setBusy(false); }
  }
  const inspect = (stage: keyof typeof stageCopy, id?: string) => onLocate(episodeId,
    stage === "image" || stage === "video" ? id : undefined,
    stage === "source" || stage === "script" ? "writing" : stage === "board" ? "storyboard" : stage === "assets" ? "assets" : "shots",
    stage === "assets" ? { assetId: id } : stage === "image" || stage === "video" ? { media: stage } : undefined);
  return <div className="space-y-3">
    <div className="flex items-center gap-2">
      <span className="shrink-0 text-muted-foreground">{en ? "Stop after" : "制作到"}</span>
      <div className="min-w-0 flex-1">
        <NativeSelect size="sm" aria-label={en ? "Stop after" : "制作到"} value={goal} disabled={busy}
          onChange={e => { setPlan(undefined); setGoal(e.target.value as ProductionGoal); setNotice(""); reload(); }}>
          {productionGoals.map(goal => <NativeSelectOption key={goal} value={goal}>{stageCopy[goal][lang]}</NativeSelectOption>)}
        </NativeSelect>
      </div>
      <Button variant="ghost" size="icon-sm" disabled={disabled} onClick={reload} aria-label={en ? "Reload" : "刷新计划"}>
        <RefreshCw className={disabled ? "animate-spin" : ""} />
      </Button>
    </div>
    {loading && <p role="status">{en ? "Checking saved work…" : "正在核对已保存的内容…"}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {plan && !loading && <>
      <ol className="divide-y border-y">
        {plan.steps.map(step => {
          const current = step === plan.steps.find(s => !s.done);
          const Icon = step.done ? Check : current ? CircleDot : Circle;
          return <li key={step.stage} className="flex flex-wrap items-center gap-1.5 py-1.5">
            <Icon className={current || step.done ? "size-3.5 text-primary" : "size-3.5 text-muted-foreground"} />
            <span className={current ? "font-medium" : ""}>{stageCopy[step.stage][lang]}</span>
            {!!step.total && <span className="tabular-nums text-muted-foreground">{step.count}/{step.total}</span>}
            <span className="ml-auto text-muted-foreground">
              {step.done ? en ? "Ready" : "已就绪" : step.pending ? (en ? "Review " : "待采用 ") + step.pending :
                current ? en ? "Current" : "当前步骤" : en ? "Pending" : "待处理"}
            </span>
            {(!!step.pending || step.stage === "source" && !step.done || current && !!plan.reviewOnly) &&
              <Button variant="outline" size="xs" disabled={busy} onClick={() => inspect(step.stage, step.reviewId)}>
                {en ? "Open" : "查看"}<ArrowUpRight /></Button>}
          </li>;
        })}
      </ol>
      {!plan.reviewOnly && plan.steps.every(step => step.done) && <p role="status">{en ? "Everything through this stage is ready." : "已达到所选制作目标。"}</p>}
      {!plan.steps[0].done && <p>{en ? "Save the episode script to begin." : "本集还没有正文，请先保存生产稿。"}</p>}
      {plan.reviewOnly && <p role="alert">{plan.reviewOnly === "disabled"
        ? en ? "This action is disabled." : "当前导演助手已停用该操作。"
        : plan.reviewOnly === "recovery"
        ? en ? "A previous job may already have reached the provider. Recover it in Tasks first." : "此前有失败请求可能已提交到上游，请先在任务栏核对或恢复，避免再次计费。"
        : <>{en ? "Review existing or outdated shots before continuing." : "已有分镜或素材需要复核。"}
            <Button size="xs" variant="link" onClick={() => inspect("board")}>{en ? "Review storyboard" : "检查分镜设计"}<ArrowUpRight /></Button>
          </>}</p>}
      {next === "assets" && plan.missingAssets.length > 0 && <p className="text-muted-foreground">
        {en ? "Missing references · " : "待补参考图 · "}{plan.missingAssets.join("、")}</p>}
      {activity && <div className="space-y-2">
        <p role="status">{activity.status === "paused" ? en ? "Paused" : "已暂停"
          : activity.status === "canceling" ? en ? "Canceling" : "取消中"
          : activity.status === "queued" ? en ? "Queued" : "排队中" : en ? "Running" : "制作中"}
          {" · "}{activity.ids.length}{en ? " tasks" : " 项"} · {activity.progress}%</p>
        {activity.status !== "canceling" && !confirmCancel && <div className="flex flex-wrap gap-2">
          {activity.canPause && <Button size="xs" variant="outline" disabled={busy}
            onClick={() => act(activity.status === "paused" ? "resume" : "pause")}>
            {activity.status === "paused" ? en ? "Resume" : "恢复任务" : en ? "Pause" : "暂停任务"}</Button>}
          {activity.canCancel && <Button size="xs" variant="outline" disabled={busy} onClick={() => setCancelIds(activityIds ?? "")}>
            {en ? "Cancel tasks" : "取消任务"}</Button>}
        </div>}
        {confirmCancel && <div className="space-y-1.5">
          <p>{en ? "Cancel these tasks? Charges already incurred may remain." : "确认取消以上任务？已发出的请求可能产生费用。"}</p>
          <div className="flex gap-2"><Button size="xs" variant="outline" disabled={busy} onClick={() => setCancelIds("")}>{en ? "Keep" : "继续制作"}</Button>
            <Button size="xs" variant="destructive" disabled={busy} onClick={() => act("cancel")}>{en ? "Confirm" : "确认取消"}</Button></div>
        </div>}
      </div>}
      {(activity || plan.failedCount > 0 || notice || snapshot.workflows.some(w => w.episodeId === episodeId && ["failed", "blocked"].includes(w.status))) &&
        <Button size="xs" variant="outline" onClick={() => onTasks(episodeId)}>{en ? "Inspect or retry tasks" : "查看任务与重试"}<ArrowUpRight /></Button>}
      {!activity && !plan.reviewOnly && next && plan.targets.length > 0 && <div className="space-y-2.5">
        <div className="font-medium">{en ? "Next · " : "本次仅执行 · "}{stageCopy[next][lang]}</div>
        {!text && <p>{next === "assets" ? "" : en ? "Shots " : "镜头 "}{plan.targetLabels.join("、")}</p>}
        {!plan.choices.length && <p className="text-muted-foreground">{en ? "No configured model supports this step." : "暂无可用于本步的渠道模型，请检查渠道和项目规格。"}</p>}
        {selected && <>
          <ModelChoices plan={plan} selected={selected} en={en} disabled={busy}
            onChange={value => { setPreview(undefined); setError(""); setChoiceId(value); }} />
          <p className="text-muted-foreground">{en ? "Available " : "可用余额 "}¥{formatAmount(plan.available)}
            {!text && plan.budget !== null && (en ? " · Media budget left ¥" : " · 媒体预算剩余 ¥") + formatAmount(plan.budget)}</p>
          {text && <p className="text-muted-foreground">{en ? "Estimated from the script and 4,096 output tokens per request. Actual usage and retries can vary."
            : "按稿件篇幅及每次输出 4,096 Token 估算。实际调用次数、重试和用量以任务记录为准。"}</p>}
          {!preview && <Button size="sm" variant="outline" className="w-full" disabled={busy || selected.amount === null} onClick={() => act("preview")}>
            {en ? "Review and price this step" : "预检并核价"}</Button>}
          {preview && <div className="space-y-2 border-t pt-2">
            <p className="font-medium">{en ? "Estimate " : "本步预计 "}{preview.requests}{en ? " requests" : " 次调用"}
              {preview.seconds > 0 && " · " + preview.seconds + (en ? "s" : " 秒")} · {charge({ amount: preview.amount, free: preview.amount === "0" && selected.free }, en)}</p>
            {preview.warnings.map((msg, i) => <p key={i}>{msg}</p>)}
            {preview.blockers.map((msg, i) => <p role="alert" className="text-destructive" key={i}>{msg}</p>)}
            {!preview.blockers.length && <Button size="sm" className="h-auto w-full whitespace-normal" disabled={busy}
              onClick={() => act("submit")}>{(en ? "Confirm · " : "确认执行 · ") + stageCopy[next][lang]}</Button>}
          </div>}
        </>}
      </div>}
    </>}
  </div>;
}

function ModelChoices({ plan, selected, en, disabled, onChange }: {
  plan: ProductionPlan; selected: ProductionChoice; en: boolean; disabled: boolean;
  onChange: (value: string) => void;
}) {
  const groups = new Map<string, { row: ProductionChoice; labels: string[] }>();
  for (const mode of Object.keys(tiers) as ProductionTier[]) {
    const row = chooseProductionTier(plan.choices, mode);
    if (!row) continue;
    const group = groups.get(row.id) ?? { row, labels: [] };
    group.labels.push(tiers[mode][en ? 1 : 0]);
    groups.set(row.id, group);
  }
  const route = (row: ProductionChoice) => [
    row.channel, row.model,
    row.channelGroup?.id && row.channelGroup.name + " " + row.channelGroup.multiplier + "×",
  ].filter(Boolean).join(" · ");
  const description = (row: ProductionChoice) => [route(row), row.resolution, charge(row, en)].filter(Boolean).join(" · ");
  return <>
    <div className="grid gap-1.5">
      {Array.from(groups.values()).map(({ row, labels }) => <Button key={row.id} variant="outline" size="sm" type="button"
        disabled={disabled} aria-pressed={selected.id === row.id}
        className="grid h-auto min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-1 whitespace-normal py-1.5 text-left text-xs font-normal aria-pressed:border-primary aria-pressed:bg-primary/5"
        onClick={() => onChange(row.id)}>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <strong className="block font-medium">{labels.join(" / ")}{row.resolution && " · " + row.resolution}</strong>
          <span className="text-muted-foreground">{route(row)}</span>
        </span>
        <span className="max-w-24 tabular-nums [overflow-wrap:anywhere]">{charge(row, en)}</span>
      </Button>)}
    </div>
    <NativeSelect size="sm" aria-label={en ? "Channel and model" : "渠道和模型"} disabled={disabled} value={selected.id}
      onChange={event => onChange(event.target.value)}>
      {plan.choices.map(row => <NativeSelectOption value={row.id} key={row.id} disabled={row.amount === null}>{description(row)}</NativeSelectOption>)}
    </NativeSelect>
    {!groups.has(selected.id) && <p className="text-muted-foreground">{description(selected)}</p>}
  </>;
}
