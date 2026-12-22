"use client";

import type { Preferences } from "./creative-preferences";
import { notifyRuntimeSettings, loadRuntimeSettings } from "./runtime-client";

export async function loadCreativeDefaults(signal: AbortSignal): Promise<Preferences> {
  const response = await fetch("/api/settings/preferences", { cache: "no-store", signal });
  if (!response.ok) throw new Error("无法加载个人默认设置");
  return (await response.json()).preferences;
}

export async function saveCreativeDefaults(changes: Partial<Preferences>): Promise<Preferences> {
  const response = await fetch("/api/settings/preferences", {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  const result = await response.json();
  if (!response.ok || !result.preferences) throw new Error(result.message || "无法保存个人默认设置");
  if (changes.videoRatio || changes.videoResolution)
    void loadRuntimeSettings().then(notifyRuntimeSettings).catch(() => {});
  return result.preferences;
}
