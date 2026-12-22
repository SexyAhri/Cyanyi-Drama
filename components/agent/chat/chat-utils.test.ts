import { describe, expect, it } from "vitest";

import type { AgentMessage } from "@/lib/agent/types";

import { canEditComposerAfterMediaToolComplete, getThreadTitle } from "./chat-utils";

describe("conversation titles", () => {
  it("preserves a custom title when restoring, editing and switching language", () => {
    const saved = { title: "雨夜开场", messages: [userMessage("构思第一幕")] };
    expect(getThreadTitle(saved.messages, "New chat", saved)).toBe("雨夜开场");
    expect(getThreadTitle([userMessage("构思第二幕")], "新建会话", saved)).toBe("雨夜开场");
    expect(getThreadTitle([userMessage("第一句")], "New chat", { title: "雨夜开场" })).toBe("雨夜开场");
  });

  it("updates generated names from the first message even after a locale change", () => {
    const messages = [userMessage("  开场  ")];
    expect(getThreadTitle(messages, "New chat", { title: "新建会话" })).toBe("开场");
    expect(getThreadTitle([userMessage("结尾")], "新建会话", { title: "开场", messages })).toBe("结尾");
    expect(getThreadTitle([userMessage("雨".repeat(60))], "New chat")).toBe("雨".repeat(39) + "...");
  });
});

describe("canEditComposerAfterMediaToolComplete", () => {
  it("unlocks composer editing after a media tool completes in the current turn", () => {
    expect(
      canEditComposerAfterMediaToolComplete([
        userMessage("make an image"),
        toolMessage("image_generation", "done"),
        assistantMessage("总结中"),
      ]),
    ).toBe(true);
  });

  it("keeps the composer locked while the current media tool is still running", () => {
    expect(
      canEditComposerAfterMediaToolComplete([
        userMessage("make an image"),
        toolMessage("image_generation", "running"),
      ]),
    ).toBe(false);
  });

  it("ignores completed media tools from earlier turns", () => {
    expect(
      canEditComposerAfterMediaToolComplete([
        userMessage("make an image"),
        toolMessage("image_generation", "done"),
        userMessage("now summarize this"),
        assistantMessage("总结中"),
      ]),
    ).toBe(false);
  });
});

function userMessage(content: string): AgentMessage {
  return {
    id: crypto.randomUUID(),
    role: "user",
    content,
  };
}

function assistantMessage(content: string): AgentMessage {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    content,
  };
}

function toolMessage(
  name: "image_generation" | "video_generation",
  status: "done" | "running",
): AgentMessage {
  return {
    id: crypto.randomUUID(),
    role: "tool",
    content: "",
    toolCall: {
      id: crypto.randomUUID(),
      args: {},
      name,
      status,
    },
  };
}
