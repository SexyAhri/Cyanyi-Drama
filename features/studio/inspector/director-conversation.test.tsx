import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentMessage } from "@/lib/agent/types";
import { storySetupSchema } from "@/lib/studio/production-input";
import type { ProductionDeliverableCatalog, StudioAgentContext, WorkspaceSnapshot } from "../types";
import { directorContext } from "./director-context";
import { appendDirectorSuggestion, directorConversation, directorHistory } from "./director-conversation";
import { getDirectorSuggestions } from "./director-assistant-copy";
import { DirectorSetupReview } from "./director-setup-review";
import { adoptedEpisodeSetup, projectStorySetup, readDirectorSetup } from "./use-director-setup";
import { createStudioAgentAdapter } from "./studio-agent-adapter";

const a = storySetupSchema.parse({ storyIdea: "星际种植园", genres: ["科幻冒险"], episodeCount: 6 });
const b = storySetupSchema.parse({ storyIdea: "纸上的城", genres: ["悬疑推理"], episodeCount: 10, pacing: "慢热递进" });
const canvas: StudioAgentContext = {
  view: "canvas", stageId: "shots", episodeId: "first", canvasNodeId: "node",
  selection: { kind: "panel", label: "镜头 2", id: "shot", metadata: { canvasNodeId: "node" } },
};
const writing: StudioAgentContext = { view: "workflow", stageId: "writing", episodeId: "second" };
const history: AgentMessage[] = [
  { id: "one", role: "user", content: "写满 99 集", metadata: { productionOptions: { storySetup: a } } },
  { id: "two", role: "assistant", content: "旧的提议" },
  { id: "three", role: "user", content: "换成小城", metadata: { productionOptions: { storySetup: b }, approvalId: "secret" } },
  { id: "four", role: "tool", content: "secret", toolCall: { approvalId: "stale", status: "denied", name: "tool", id: "4", args: {} } },
  { id: "five", role: "assistant", content: "纸上的小城" },
];

afterEach(() => vi.unstubAllGlobals());

describe("director focus and suggestions", () => {
  it("pins the original episode and node, releases both together, and removes selection in wider scopes", () => {
    expect(directorContext(writing, canvas)).toEqual(canvas);
    expect(directorContext(writing, "follow")).toEqual(writing);
    expect(directorContext(canvas, "episode")).toEqual({ view: "workflow", stageId: "shots", episodeId: "first" });
    expect(directorContext(canvas, "project")).toEqual({ view: "workflow", stageId: "shots" });
  });
  it("offers editable suggestions for each task without replacing work or appending the same text twice", () => {
    const tasks: StudioAgentContext[] = [
      canvas, writing, directorContext(canvas, "project"), { ...writing, stageId: "assets" }, { ...writing, stageId: "audio" },
      { ...writing, stageId: "storyboard" }, { ...writing, stageId: "shots" }, { ...writing, stageId: "delivery" },
      { ...writing, stageId: "assets", selection: { kind: "prop", id: "key", label: "钥匙" } },
      { ...writing, selection: { kind: "clip", id: "scene", label: "第 2 场" } },
    ];
    for (const locale of ["zh-CN", "en"] as const) {
      const groups = tasks.map(context => getDirectorSuggestions(context, locale));
      expect(new Set(groups.map(group => group[0].title)).size).toBe(tasks.length);
      for (const group of groups) {
        expect(group.length).toBeGreaterThanOrEqual(3);
        for (const item of group) {
          expect(item.prompt.length).toBeGreaterThan(12);
          expect(appendDirectorSuggestion("draft", item.prompt)).toBe("draft\n" + item.prompt);
          expect(appendDirectorSuggestion(item.prompt, item.prompt)).toBe(item.prompt);
        }
      }
    }
  });
});

describe("director conversation", () => {
  it("isolates briefs and omits approvals, invalid options and non-conversation events", () => {
    const visible = directorHistory([...history, null, { id: "broken", role: "tool" }]);
    expect(visible).toHaveLength(4);
    expect(JSON.stringify(visible)).not.toMatch(/secret|stale/);
    expect(directorConversation(history, { storySetup: b, discussionOnly: true }, true)).toEqual([
      { role: "user", content: "换成小城" }, { role: "assistant", content: "纸上的小城" },
    ]);
    expect(directorConversation(history, { storySetup: b }, false)).toEqual([]);
    expect(directorConversation(history, { storySetup: a }, true)).toEqual([]);
    expect(directorConversation(history, {}, true)).toEqual([]);
    expect(directorHistory([{ id: "bad", role: "user", content: "text", metadata: { productionOptions: { discussionOnly: "yes" } } }]))
      .toEqual([{ id: "bad", role: "user", content: "text" }]);
  });

  it("prefers hand edits, then saved settings, then the latest workflow with settings, using the current project look", () => {
    const snapshot = { project: { config: { artStyle: "chinese-ink" } }, workflows: [{}, { storySetup: a }] } as unknown as WorkspaceSnapshot;
    expect(projectStorySetup(snapshot)).toEqual({ ...a, artStyle: "chinese-ink" });
    expect(projectStorySetup(snapshot, b, { idea: "写到一半" })).toEqual({ ...b, storyIdea: "写到一半", artStyle: "chinese-ink" });
    expect(projectStorySetup(snapshot, b, { idea: "" })?.storyIdea).toBe("");
    expect(projectStorySetup(null)).toBeUndefined();
    expect(projectStorySetup(null, undefined, { idea: "   " })).toBeUndefined();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => key === "mine"
      ? JSON.stringify({ saved: b, options: { storySetup: a, discussionOnly: true } }) : "invalid" });
    expect(readDirectorSetup("mine")).toEqual({ saved: b, options: { storySetup: a, discussionOnly: true } });
    expect(readDirectorSetup("another")).toEqual({ options: {} });
  });

  it("loads only a valid adopted plan for the focused episode and ignores superseded, draft and unrelated rows", () => {
    const record = (episodeId: string, setup: unknown) => ({
      status: "approved", payload: {
        packageFormat: "cyanyi-story-package-v1", adoption: { episodeIds: [episodeId] }, setup,
      },
    });
    const catalog = { deliverables: [
      { ...record("first", b), supersededAt: "2026-12-18" },
      { ...record("first", b), status: "draft" },
      record("first", { episodeCount: 0 }), record("second", b),
      { ...record("first", { ...a, productionConstraints: {} }), status: "locked" },
    ] } as unknown as ProductionDeliverableCatalog;
    expect(adoptedEpisodeSetup(catalog, directorContext(writing, canvas).episodeId)).toEqual(a);
    expect(adoptedEpisodeSetup(catalog, "first")?.productionConstraints).toBeUndefined();
    expect(adoptedEpisodeSetup(catalog, writing.episodeId)).toEqual(b);
    expect(adoptedEpisodeSetup(catalog, "missing")).toBeUndefined();
    expect(adoptedEpisodeSetup(catalog)).toBeUndefined();
    expect(adoptedEpisodeSetup(null, "first")).toBeUndefined();
  });

  it("discards corrupted setup options from browser storage", () => {
    vi.stubGlobal("sessionStorage", { getItem: () => JSON.stringify({
      saved: { ...a, episodeCount: 101 }, options: { storySetup: { ...a, genres: [""] } },
    }) });
    expect(readDirectorSetup("broken")).toEqual({ options: {} });
  });

  it("displays only the reviewed setup and model, with no approval token or stale options", () => {
    const html = renderToStaticMarkup(<DirectorSetupReview value={{ production: { model: "model-1", storySetup: b }, approvalId: "no-token" }} locale="zh-CN" />);
    for (const text of ["核对本次设定", "纸上的城", "慢热递进", "10 集", "model-1"]) expect(html).toContain(text);
    expect(html).not.toMatch(/no-token|星际种植园/);
  });

  it("sends the bounded conversation only once and never reposts prior tool approvals", async () => {
    const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response("{}", { status: 400 }));
    vi.stubGlobal("fetch", request);
    const metadata = { conversation: directorConversation(history, { storySetup: b }, true) };
    const send = createStudioAgentAdapter("project").sendMessage({ content: "test", metadata, messages: history });
    await expect(send[Symbol.asyncIterator]().next()).rejects.toThrow("400");
    expect(JSON.parse(String(request.mock.calls[0][1].body))).toEqual({ content: "test", metadata });
  });
});
