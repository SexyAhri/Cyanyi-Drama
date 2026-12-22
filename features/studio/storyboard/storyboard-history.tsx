"use client";

import { History, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { loadStoryboardRevisions, restoreStoryboardRevision, type StudioStoryboardRevision } from "../api";
import type { StudioLocale } from "../types";

export function StoryboardHistory({
  disabled, projectId, episodeId, version, locale, onRestored,
}: {
  disabled: boolean;
  projectId: string;
  episodeId: string;
  version: number;
  locale: StudioLocale;
  onRestored: () => Promise<void>;
}) {
  const en = locale === "en";
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [history, setHistory] = useState<StudioStoryboardRevision[]>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (openedAt === null) return;
    const controller = new AbortController();
    loadStoryboardRevisions(projectId, episodeId, controller.signal).then(({ revisions }) => {
      if (!controller.signal.aborted) setHistory(revisions);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [projectId, episodeId, openedAt]);

  async function restore() {
    if (!selected || openedAt !== version || busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      const { shotCount, missingAssets } = await restoreStoryboardRevision(projectId, episodeId, selected, openedAt);
      setOpenedAt(null);
      toast.success(en ? `Restored ${shotCount} shots` : `已恢复 ${shotCount} 个镜头`);
      if (missingAssets) toast.warning(en ? `${missingAssets} assets are unavailable` : `${missingAssets} 份原素材已不存在，需要重新选择`);
      await onRestored();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : en ? "Restore failed" : "恢复失败");
    } finally {
      setBusy(false);
    }
  }

  const title = en ? "Shot history" : "分镜历史";
  return (
    <>
      <Button variant="ghost" size="sm" disabled={disabled} onClick={() => {
        setHistory(undefined);
        setError("");
        setSelected("");
        setOpenedAt(version);
      }}>
        <History />{title}
      </Button>
      <Dialog open={openedAt !== null} onOpenChange={open => { if (!open && !busy) setOpenedAt(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{en
              ? "Restoring replaces the shots and media selections in this episode. Your current plan is saved first."
              : "恢复会替换本集分镜和已选素材。操作前会保留当前版本。"}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[50dvh] divide-y overflow-y-auto">
            {!history && !error && <LoaderCircle className="mx-auto size-4 animate-spin" />}
            {history?.length === 0 && <p className="py-3 text-sm text-muted-foreground">
              {en ? "Previous plans appear here after replanning." : "重新拆镜后，原版会保留在这里。"}
            </p>}
            {history?.map(item => (
              <label key={item.id} className="flex cursor-pointer items-center gap-3 py-3 text-sm">
                <input type="radio" name="revision" value={item.id} checked={selected === item.id}
                  disabled={busy} onChange={() => setSelected(item.id)} />
                <span className="font-medium">v{item.version}</span>
                {item.shotCount} {en ? "shots" : "镜"}
                <time className="ml-auto text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleString(locale)}</time>
              </label>
            ))}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {openedAt !== version && openedAt !== null && <p role="alert" className="text-sm text-destructive">
            {en ? "The current plan changed. Reopen history to review." : "当前分镜已变更，请重新打开历史核对。"}
          </p>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpenedAt(null)}>{en ? "Close" : "关闭"}</Button>
            {!!history?.length && <Button disabled={!selected || busy || disabled || openedAt !== version} onClick={() => void restore()}>
              {busy && <LoaderCircle className="animate-spin" />}{en ? "Restore selected version" : "恢复所选版本"}
            </Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
