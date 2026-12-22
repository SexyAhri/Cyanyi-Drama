"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PromptTextarea } from "../writing/script-editor";
import type { StudioLocale } from "../types";

export function AddShotDialog({
  disabled,
  locale,
  onAdd,
  sceneNumber,
}: {
  disabled: boolean;
  locale: StudioLocale;
  onAdd: (prompt: string, seconds: number) => Promise<void>;
  sceneNumber?: number;
}) {
  const en = locale === "en";
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [seconds, setSeconds] = useState("10");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (saving) return;
        setOpen(value);
        setError("");
      }}
    >
      <DialogTrigger
        render={<Button variant="outline" size="sm" />}
        disabled={disabled}
      >
        <Plus />
        {sceneNumber ? en ? "Add shot to scene " + sceneNumber : "给第 " + sceneNumber + " 场加镜头"
          : en ? "Add shot" : "手动加镜头"}
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {sceneNumber ? en ? "New shot · Scene " + sceneNumber : "添加镜头 · 第 " + sceneNumber + " 场"
              : en ? "New shot" : "添加镜头"}
          </DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (saving || disabled || !prompt.trim()) return;
            setSaving(true);
            setError("");
            try {
              await onAdd(prompt.trim(), Number(seconds));
              setPrompt("");
              setOpen(false);
            } catch (cause) {
              setError(
                cause instanceof Error
                  ? cause.message
                  : en
                    ? "Could not save"
                    : "保存失败",
              );
            } finally {
              setSaving(false);
            }
          }}
        >
          <label className="grid gap-2 text-sm">
            {en ? "Shot description and video prompt" : "画面描述与视频提示词"}
            <PromptTextarea
              rows={5}
              className="min-h-32"
              required
              value={prompt}
              disabled={saving}
              placeholder={
                en
                  ? "Describe the action and camera movement"
                  : "例如，雨中的站台，女孩回头看向列车，镜头缓慢推进。"
              }
              onChange={(event) => setPrompt(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-3 text-sm">
            {en ? "Duration (seconds)" : "时长（秒）"}
            <Input
              type="number"
              className="w-24"
              min="0.1"
              step="0.1"
              required
              value={seconds}
              disabled={saving}
              onChange={(event) => setSeconds(event.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setOpen(false)}
            >
              {en ? "Cancel" : "取消"}
            </Button>
            <Button
              type="submit"
              disabled={saving || disabled || !prompt.trim()}
            >
              {en ? "Add shot" : "添加镜头"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
