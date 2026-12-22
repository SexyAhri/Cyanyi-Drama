"use client";

import { ChannelSettingsPanel } from "@/components/agent/shell/channel-settings-panel";
import { getShellCopy } from "@/components/agent/shell/chat-shell-i18n";

const emptyRuntime = {
  apiKey: "",
  baseUrl: "",
  protocol: "openai-compatible" as const,
  status: "idle" as const,
};

export function ChannelsPage() {
  const copy = getShellCopy("zh-CN");

  return (
    <section aria-label="模型渠道" className="h-full min-h-0 px-3 pt-4 sm:px-6">
      <ChannelSettingsPanel
        copy={copy}
        models={[]}
        onRuntimeConnectionChange={() => undefined}
        onRuntimeConnectionClear={() => undefined}
        runtimeConnection={emptyRuntime}
      />
    </section>
  );
}
