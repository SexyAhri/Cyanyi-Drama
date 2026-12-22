"use client";

import { Check, Images, LoaderCircle, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatStudioDate, getStudioCopy } from "../i18n";
import type { StudioLocale, StudioStoryboardPanel } from "../types";
import type { ShotMediaCandidate } from "./shot-view-model";

export function ShotFramePicker({
  panel, locale, candidates, busy, onUpload, onSelect, onEdit, onClose,
}: {
  panel: StudioStoryboardPanel;
  locale: StudioLocale;
  candidates: ShotMediaCandidate[];
  busy: boolean;
  onUpload: () => void;
  onSelect: (candidate: ShotMediaCandidate) => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const copy = getStudioCopy(locale);
  const frames = candidates.filter(frame => frame.url && frame.assetId);
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent className={`max-h-[calc(100dvh-2rem)] overflow-y-auto ${frames.length ? "sm:max-w-xl" : "sm:max-w-sm"}`} showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="pr-6 leading-6">
            {copy.panel} {String(panel.panelIndex + 1).padStart(2, "0")} · {panel.imageAssetId ? copy.changeShotFrame : copy.chooseShotFrame}
          </DialogTitle>
        </DialogHeader>
        {frames.length > 0 && (
          <ul className="grid max-h-[55dvh] grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-3">
            {frames.map(frame => (
              <li key={frame.id} className="min-w-0">
                <button type="button"
                  className="grid w-full gap-1.5 rounded-lg text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={busy || frame.selected}
                  onClick={() => onSelect(frame)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="aspect-[4/3] w-full rounded-md border bg-muted object-contain" src={frame.url!} loading="lazy" alt="" />
                  <span className="inline-flex items-center gap-1 px-1 font-medium">
                    {frame.selected && <Check className="size-3.5" />}
                    {frame.selected ? copy.selectedAsset : copy.shotUseFrame}
                  </span>
                  <span className="px-1 pb-1 text-muted-foreground">{formatStudioDate(locale, frame.createdAt)}</span>
                  {frame.configurationStale && (
                    <span className="px-1 text-status-warning">{copy.shotOlderFrame}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button className="h-10 flex-1" disabled={busy} onClick={onUpload}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Upload />}{copy.uploadImage}
          </Button>
          <Button className="h-10 flex-1" variant="outline" disabled={busy} onClick={onEdit}>
            <Images />{copy.shotOpenFrames}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
