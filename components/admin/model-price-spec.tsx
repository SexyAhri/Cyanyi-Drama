"use client";

import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pricePresets } from "@/lib/billing/price-presets";
import { normalizePriceSpec } from "@/lib/model-catalog/specification";
import { draftForRates, rateSummary, type ModelPricePlan, type PriceDraft } from "./model-price-plan";

const fields = [
  { key: "resolution", label: "分辨率", example: "1080p" },
  { key: "duration", label: "时长（秒）", example: "6" },
  { key: "quality", label: "画质", example: "high" },
  { key: "ratio", label: "宽高比", example: "16:9" },
  { key: "videoMode", label: "视频模式", example: "reference" },
  { key: "audioMode", label: "音频模式", example: "none" },
];

export function specLabel(spec: string) {
  if (spec === "default") return "默认规格";
  return spec.split("&").map(part => {
    const [key, val] = part.split("=");
    if (key === "duration") return val + " 秒";
    return (fields.find(field => field.key === key)?.label ?? key) + " " + val;
  }).join(" · ");
}

export function priceSource(plan: ModelPricePlan) {
  if (plan.disabled) return "已停用";
  if (!plan.prices.length) return "未配置";
  if (plan.legacy) return "旧方案";
  if (!plan.prices[0].preset) return "手动定价";
  const preset = pricePresets(plan.model, plan.capability).find(value => value.specKey === plan.specKey);
  return preset?.estimated ? "参考估算" : "官方参考";
}

export function specFromFields(values: Record<string, string>) {
  const conditions = fields.flatMap(({ key }) => {
    const value = values[key]?.trim();
    if (!value) return [];
    if (!/^[a-zA-Z0-9._:/-]{1,80}$/.test(value)) throw new Error("条件值最多 80 个字符，请直接填写参数值，例如 1080p。");
    return [key + "=" + value];
  });
  if (!conditions.length) throw new Error("请至少填写一个规格条件。");
  return normalizePriceSpec(conditions.join("&"));
}

export function ModelPriceSpec({ plan, siblings, creating, values, disabled, onValues, onDraft }: {
  plan: ModelPricePlan; siblings: ModelPricePlan[]; creating: boolean;
  values: Record<string, string>; disabled: boolean;
  onValues: (values: Record<string, string>) => void; onDraft: (draft: PriceDraft) => void;
}) {
  const presets = pricePresets(plan.model, plan.capability);
  const available = creating ? presets.filter(preset => !siblings.some(sibling => normalizePriceSpec(sibling.specKey) === preset.specKey)) : [];
  let spec = "";
  try { spec = creating ? specFromFields(values) : normalizePriceSpec(plan.specKey); }
  catch { /* An incomplete field is validated on save. */ }
  const match = presets.find(preset => preset.specKey === spec);
  const defaultRemovesSpecs = !creating && spec === "default" && siblings.some(sibling => sibling.specKey !== "default" && sibling.prices[0]?.preset);
  return <>
    {creating ? <fieldset className="grid min-w-0 gap-2" disabled={disabled}>
      <legend className="mb-2 font-medium">规格条件</legend>
      {available.length > 0 ? <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground">快速填入</span>
        {available.map(preset => <Button key={preset.specKey} variant="outline" size="sm" disabled={disabled} onClick={() => {
          onValues(Object.fromEntries(preset.specKey.split("&").map(part => part.split("="))));
          onDraft(draftForRates(plan.capability, preset.rates));
        }}>{specLabel(preset.specKey)}</Button>)}
      </div> : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {fields.filter(field => plan.capability === "video" || (field.key !== "duration" && !field.key.endsWith("Mode"))).map(({key, label, example}) =>
          <div className="grid min-w-0 gap-1.5" key={key}>
            <Label htmlFor={"price-" + key}>{label}</Label>
            <Input id={"price-" + key} maxLength={80} placeholder={key === "resolution" && plan.capability === "image" ? "例如 2k" : "例如 " + example}
              value={values[key] ?? ""} onChange={event => onValues({ ...values, [key]: event.target.value })} />
          </div>)}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">至少填一项，留空表示不限。按请求参数匹配，符合条件最多的规格优先。</p>
    </fieldset> : null}
    {match ? <div className="grid min-w-0 gap-1 rounded-md bg-muted/50 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <a href={match.source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4">
          {match.estimated ? "参考估算" : "官方参考价"}<ExternalLink className="size-3" />
        </a>
        <span className="text-xs tabular-nums">{rateSummary(plan.capability, match.rates)}</span>
        <Button disabled={disabled} variant="outline" size="sm" className="ml-auto" onClick={() => onDraft(draftForRates(plan.capability, match.rates))}>填入参考价</Button>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{match.note}</p>
    </div> : null}
    {defaultRemovesSpecs ? <p className="text-xs leading-5 text-amber-800 dark:text-amber-300">手动保存默认价会替代该能力的全部自动规格。已手动配置的规格保留。</p> : null}
  </>;
}
