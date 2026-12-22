import { afterEach, describe, expect, it, vi } from "vitest";
import { generateVisualCandidate, loadVisualVersions, saveVisualRevision } from "./visual-design-api";

afterEach(() => vi.unstubAllGlobals());

describe("studio visual revisions", () => {
  it("keeps generation and adoption separate and sends the opening revision on both requests", async () => {
    const target = { targetType: "location" as const, targetId: "room" };
    const revision = { ...target, expectedUpdatedAt: "2026-05-20T10:00:00.000Z" };
    const profile = {
      source: "model", updatedAt: "2026-05-21T09:00:00.000Z",
      spec: { visualIdentity: "客栈", shapeAndStructure: "", colorPalette: "木色", surfaceAndStyling: "",
        lightingAndPresentation: "", consistencyRules: [], signatureDetails: [], inferenceNotes: [], negativePrompt: "" },
    };
    const generate = { ...revision, model: "m", channelId: "c", instruction: "调整配色", locale: "zh" as const };
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response([
        JSON.stringify({ type: "started", workflowId: "w" }),
        JSON.stringify({ type: "completed", profile, target: { type: "location", id: "room", name: "客栈" } }),
        "",
      ].join("\n")))
      .mockResolvedValueOnce(Response.json({ profile }))
      .mockResolvedValueOnce(Response.json({ updatedAt: profile.updatedAt, candidates: [], history: [profile] }));
    vi.stubGlobal("fetch", fetchMock);
    const candidate = await generateVisualCandidate("project 1", generate);
    expect(candidate.workflowId).toBe("w");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(generate);
    const adoption = { ...revision, candidateWorkflowId: candidate.workflowId, spec: candidate.profile.spec };
    await saveVisualRevision("project 1", adoption);
    expect(fetchMock.mock.calls[1][1]?.method).toBe("PUT");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual(adoption);
    const versions = await loadVisualVersions("project 1", target, new AbortController().signal);
    expect(versions.history[0].spec.visualIdentity).toBe("客栈");
    expect(fetchMock.mock.calls[2][0]).toBe("/api/projects/project%201/assets/visual-design?targetType=location&targetId=room");
    expect(fetchMock.mock.calls[2][1]?.cache).toBe("no-store");
  });
});
