import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { generateProviderMedia, resumeProviderMedia } from "./registry";
import type { GenerateProviderMediaInput } from "./types";
import type { OpenAiCompatibleMediaTemplate } from "../openai-compatible-media-template";

const closers: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of closers.splice(0)) await close(); });
async function fixture(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const requests: Array<{ method: string; path: string }> = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method!, path: req.url! });
    expect(req.headers.authorization).toBe("Bearer fixture-key");
    handler(req, res);
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  closers.push(() => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("fixture unavailable");
  const template: OpenAiCompatibleMediaTemplate = {
    version: 1, mediaType: "image", mode: "async",
    create: { method: "POST", path: "custom/create", bodyTemplate: { model: "{{model}}", prompt: "{{prompt}}" } },
    status: { method: "GET", path: "custom/status/{{task_id}}" },
    content: { method: "GET", path: "custom/content/{{task_id}}" },
    response: { taskIdPath: "$.job.id", statusPath: "$.state", outputUrlPath: "$.result.url" },
    polling: { intervalMs: 100, timeoutMs: 1000, doneStates: ["complete"], failStates: ["failed"] },
  };
  const input: GenerateProviderMediaInput = {
    protocol: "openai-compatible", providerKey: "custom", baseUrl: `http://127.0.0.1:${address.port}`,
    apiKey: "fixture-key", model: "frozen-alias", kind: "image", request: { prompt: "local fixture only" }, mediaTemplate: template,
  };
  return { input, requests };
}
const json = (res: ServerResponse, body: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
describe("media template recovery over local HTTP", () => {
  it("resumes the saved ID and custom status/content paths after polling failed, with one creation", async () => {
    let failed = false;
    const { input, requests } = await fixture((req, res) => {
      if (req.url === "/custom/create") return json(res, { job: { id: "job-1" } }, 202);
      if (req.url === "/custom/status/job-1" && !failed) { failed = true; return json(res, { error: "local query interrupted" }, 503); }
      if (req.url === "/custom/status/job-1") return json(res, { state: "complete" });
      if (req.url === "/custom/content/job-1") return json(res, { result: { url: "data:image/png;base64,AQID" } });
      return json(res, { error: "unexpected path" }, 404);
    });
    let savedId = "";
    await expect(generateProviderMedia({ ...input, onProviderTaskId: async id => { savedId = id; } })).rejects.toThrow(
      /^OPENAI_COMPAT_TEMPLATE_PROVIDER_FAILED:503:Provider request failed \(503\)\.$/,
    );
    const result = await resumeProviderMedia({ ...input }, savedId);
    expect(result[0]).toMatchObject({ kind: "image", metadata: { providerTaskId: "job-1" } });
    expect(requests).toEqual([
      { method: "POST", path: "/custom/create" }, { method: "GET", path: "/custom/status/job-1" },
      { method: "GET", path: "/custom/status/job-1" }, { method: "GET", path: "/custom/content/job-1" },
    ]);
  });
  it("does not poll if persisting the accepted ID fails", async () => {
    const { input, requests } = await fixture((_req, res) => json(res, { job: { id: "job-1" } }, 202));
    await expect(generateProviderMedia({ ...input, onProviderTaskId: async () => { throw new Error("checkpoint failed"); } })).rejects.toThrow("checkpoint failed");
    expect(requests).toHaveLength(1);
  });
  it("does not create again when the upstream job reports terminal failure", async () => {
    const { input, requests } = await fixture((_req, res) => json(res, { state: "failed", error: "fixture rejected" }));
    await expect(resumeProviderMedia(input, "job-1")).rejects.toThrow(
      /^OPENAI_COMPAT_TEMPLATE_PROVIDER_FAILED:200:Provider reported an error\.$/,
    );
    expect(requests).toEqual([{ method: "GET", path: "/custom/status/job-1" }]);
  });
  it("does not turn a missing completed output into a new generation", async () => {
    const { input, requests } = await fixture((_req, res) => json(res, { state: "complete" }));
    delete input.mediaTemplate!.content;
    await expect(resumeProviderMedia(input, "job-1")).rejects.toThrow("OUTPUT_MISSING");
    expect(requests).toHaveLength(1);
  });
  it("interrupts the polling wait before making a query when canceled", async () => {
    const { input, requests } = await fixture((_req, res) => json(res, {}));
    const abort = new AbortController();
    const pending = resumeProviderMedia({ ...input, signal: abort.signal }, "job-1");
    abort.abort(new Error("fixture canceled"));
    await expect(pending).rejects.toThrow("fixture canceled"); expect(requests).toEqual([]);
  });
  it("rejects synchronous templates and unsupported native image recovery without HTTP", async () => {
    const { input, requests } = await fixture((_req, res) => json(res, {}));
    input.mediaTemplate!.mode = "sync";
    await expect(resumeProviderMedia(input, "job-1")).rejects.toThrow("RESUME_NOT_SUPPORTED");
    await expect(resumeProviderMedia({ ...input, mediaTemplate: undefined }, "job-1")).rejects.toThrow("RESUME_NOT_SUPPORTED");
    await expect(resumeProviderMedia({ ...input, protocol: "volcengine-ark", mediaTemplate: undefined }, "job-1")).rejects.toThrow("RESUME_NOT_SUPPORTED");
    expect(requests).toEqual([]);
  });
});
