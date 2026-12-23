"use client";

import type { SpatialAudit } from "@/lib/media/visual-review-contract";
import type { StudioLocale } from "../types";

export function ShotSpatialAudit({ audit, locale }: { audit?: SpatialAudit; locale: StudioLocale }) {
  const en = locale === "en";
  if (!audit) return <p className="text-sm text-muted-foreground">{en ? "To get spatial details, generate a prompt with selected keyframes and a model that accepts images." : "选用关键帧后，可使用支持图片输入的模型生成提示词和空间信息。"}</p>;
  return <>
    <p className="wrap-break-word text-xs text-muted-foreground">{en ? "Reference versions: " : "使用的参考版本："}{audit.referenceAssetIds.join(" · ")}</p>
    <PromptList empty="—" values={audit.observations} />
    <h4 className="text-sm font-medium">{en ? "Feasible motion" : "可行路径与运镜"}</h4>
    <PromptList empty="—" values={audit.allowedMotion} />
    <h4 className="text-sm font-medium">{en ? "Unsupported additions / conflicts" : "禁止新增与冲突"}</h4>
    <PromptList empty={en ? "None reported" : "未报告"} values={[...audit.forbiddenAdditions, ...audit.conflicts]} />
    <p className="text-sm leading-6">{audit.timeBudget}</p>
  </>;
}

export function PromptList({ empty, values }: { empty: string; values: string[] }) {
  if (!values.length) return <p className="py-6 text-sm text-muted-foreground">{empty}</p>;
  return <ol className="divide-y border-y">{values.map((value, index) => <li className="grid gap-2 py-3 sm:grid-cols-[2rem_minmax(0,1fr)]" key={`${index}-${value}`}>
    <span className="font-mono text-xs text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
    <span className="wrap-break-word text-sm leading-6">{value}</span>
  </li>)}</ol>;
}
