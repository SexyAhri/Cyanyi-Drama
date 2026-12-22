"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription,
  AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";

export function ModelPriceMultiplier({ multiplier, disabled, onSave }: {
  multiplier: string; disabled: boolean; onSave: (value: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(multiplier);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const valid = /^(?:\d{1,4}(?:\.\d{1,6})?|\.\d{1,6})$/.test(draft) && Number(draft) <= 1000;
  const changed = valid && Number(draft) !== Number(multiplier);
  const value = String(Number(draft));
  return <div className="grid gap-1">
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor="price-multiplier">全站统一倍率</Label>
      <div className="relative">
        <Input type="text" inputMode="decimal" id="price-multiplier" className="w-28 pr-6 tabular-nums" disabled={disabled}
          value={draft} onChange={event => { setDraft(event.target.value.trim()); setError(""); }}
          onKeyDown={event => { if (event.key === "Enter" && changed) setConfirm(true); }}
          aria-invalid={!valid} aria-describedby="multiplier-hint" />
        <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground">×</span>
      </div>
      <Button disabled={disabled || !changed} onClick={() => setConfirm(true)}>保存倍率</Button>
      <span id="multiplier-hint" className="text-xs text-muted-foreground">
        {!valid ? "请输入 0 至 1000，最多 6 位小数" : changed ? "当前 " + multiplier + "×，修改待保存" : Number(multiplier) === 0 ? "已定价模型免费" : "设为 0 即免费"}
      </span>
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <AlertDialog open={confirm} onOpenChange={open => !disabled && setConfirm(open)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>全站倍率从 {multiplier}× 调至 {value}×？</AlertDialogTitle>
          <AlertDialogDescription>
            {value === "0" ? "所有已定价模型的新请求都将免费。" : "新请求按基价 × " + value + " × 分组倍率计费，包括自动和手动价格。"}
            已提交的任务保留原价。未配置或已停用的规格仍不可用。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={disabled}>取消</AlertDialogCancel>
          <AlertDialogAction disabled={disabled} onClick={async () => {
            try { await onSave(value); setError(""); }
            catch (failure) { setError(failure instanceof Error ? failure.message : "倍率保存失败，请重试"); }
            finally { setConfirm(false); }
          }}>{disabled ? "正在保存…" : "确认调价"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
