/** Isolated API/PostgreSQL/BullMQ verification. Never contacts an external model provider. */
import { config } from "dotenv";
config({ path: ".env.local" });
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { prisma } from "../lib/server/prisma";
import { creditUserBalance } from "../lib/billing/service";
import { reserveModelRequestCharge, settleModelRequestCharge, releaseExpiredModelRequestCharges } from "../lib/billing/model-charge";
import { captureBillingSnapshotSet, resolveBillingModel } from "../lib/model-catalog/resolver";
import { withModelBilling } from "../lib/billing/context";
import { applyCatalogMigration, previewCatalogMigration } from "../lib/model-catalog/migration";
import { resolveEpisodeTextProvider } from "../lib/episodes/provider";
import { requestOpenAiText } from "../lib/llm/openai-structured";
import { PROMPT_IDS, renderPrompt } from "../lib/prompts";
import { createMediaTask } from "../lib/media/task-contract";
import { createDatabaseMediaTaskStore } from "../lib/media/task-store";
import { enqueuePersistedMediaTask } from "../lib/media/task-submit";
import { getMediaQueue } from "../lib/queue/media-queue";
import { getRedisConnection } from "../lib/queue/connection";
import { createWorkflowRun } from "../lib/workflow/store";
import { enqueueWorkflowJob, getWorkflowQueue } from "../lib/queue/workflow-queue";
import { resolvePromptDesignProvider } from "../lib/media/storyboard-prompt-design";

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? "http://invalid");
  assert.ok(process.argv.includes("--run") && database.hostname === "127.0.0.1" && database.port === "55432" && database.pathname === "/cyanyi_catalog_verify", "Use --run only with the isolated verification database");
  assert.equal(process.env.REDIS_URL, "redis://127.0.0.1:56379");
  const base = "http://127.0.0.1:3016";
  const responsesMode = process.argv.includes("--responses");
  const anthropicMode = process.argv.includes("--anthropic");
  const geminiMode = process.argv.includes("--gemini");
  const toolsMode = process.argv.includes("--tools");
  assert.ok([responsesMode, anthropicMode, geminiMode, toolsMode].filter(Boolean).length <= 1, "Select one protocol verification mode");
  const nativeProtocol = geminiMode ? "google-gemini" : anthropicMode ? "anthropic" : responsesMode ? "openai-responses" : undefined;
  const nativeEndpoint = geminiMode ? "/v1/models/local-alias-0:generateContent" : anthropicMode ? "/v1/messages" : "/v1/responses";
  const adminId = randomUUID(), userId = randomUUID(), adminToken = randomUUID(), userToken = randomUUID();
  const prefix = `catalog-test-${randomUUID()}`;
  const checks: string[] = [], calls: Array<{ path: string; model: string }> = [];
  const catalogIds: string[] = [], channels: Array<{ id: string; provider: string; alias: string; bindingId: string; bindingVersion: number; protocol: string }> = [];
  const check = (label: string) => { checks.push(label); console.log(`PASS ${label}`); };
  let workflowFixture = false;
  let incompleteGeminiUsage = false;
  let chatToolMode = "", chatToolStep = 0;
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    const geminiAlias = req.url?.match(/\/models\/([^:]+):(?:streamGenerateContent|generateContent)/)?.[1];
    calls.push({ path: req.url ?? "", model: geminiAlias ? decodeURIComponent(geminiAlias) : body.model });
    if (chatToolMode && req.url?.endsWith("/chat/completions")) {
      chatToolStep++;
      if (chatToolStep > (chatToolMode === "repeat" ? 2 : 1)) {
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "local summary failure", type: "rate_limit_error", code: "429" } })); return;
      }
      const input = { prompt: "isolated tool PNG", ...(chatToolMode === "repeat" && chatToolStep === 1 ? {} : { count: chatToolMode === "invalid" ? 1.5 : 1 }) };
      const delta = { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: `tool-${chatToolStep}`, type: "function", function: { name: "image_generation", arguments: JSON.stringify(input) } }] } }] };
      const finish = { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20 } };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(`data: ${JSON.stringify(delta)}\n\n` + (chatToolMode === "missing" ? "" : `data: ${JSON.stringify(finish)}\n\ndata: [DONE]\n\n`)); return;
    }
    if (geminiAlias) {
      const text = workflowFixture ? JSON.stringify({ episodes: [{ number: 1, title: "Fixture", summary: "Local verification", startMarker: "开始", endMarker: "结束" }] }) : "isolated fixture output";
      const response = { candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
        usageMetadata: incompleteGeminiUsage ? { promptTokenCount: 100 } : { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 } };
      const stream = req.url!.includes(":streamGenerateContent");
      res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" });
      res.end(stream ? `data: ${JSON.stringify(response)}\n\n` : JSON.stringify(response));
      return;
    }
    if (req.url?.endsWith("/messages")) {
      const text = workflowFixture ? JSON.stringify({ episodes: [{ number: 1, title: "Fixture", summary: "Local verification", startMarker: "开始", endMarker: "结束" }] }) : "isolated fixture output";
      const jsonTool = Array.isArray(body.tools) && body.tools.some((tool: { name?: string }) => tool.name === "json");
      const content = jsonTool ? { type: "tool_use", id: "json_fixture", name: "json", input: JSON.parse(text) } : { type: "text", text };
      const usage = { input_tokens: 100, output_tokens: 20 };
      const response = { id: "msg_fixture", type: "message", role: "assistant", model: body.model, content: [content], stop_reason: jsonTool ? "tool_use" : "end_turn", stop_sequence: null, usage };
      res.writeHead(200, { "Content-Type": body.stream ? "text/event-stream" : "application/json" });
      res.end(body.stream ? [
        { type: "message_start", message: { ...response, content: [], stop_reason: null } },
        { type: "content_block_start", index: 0, content_block: jsonTool ? { ...content, input: {} } : { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: jsonTool ? { type: "input_json_delta", partial_json: text } : { type: "text_delta", text } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: response.stop_reason, stop_sequence: null }, usage: { output_tokens: 20 } },
        { type: "message_stop" },
      ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("") : JSON.stringify(response));
      return;
    }
    if (req.url?.endsWith("/responses")) {
      assert.equal(body.store, false);
      const text = workflowFixture ? JSON.stringify({ episodes: [{ number: 1, title: "Fixture", summary: "Local verification", startMarker: "开始", endMarker: "结束" }] }) : "isolated fixture output";
      const response = { id: "resp_fixture", status: "completed", created_at: 1, model: body.model,
        output: [{ type: "message", id: "msg_fixture", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }],
        usage: { input_tokens: 100, output_tokens: 20 } };
      res.writeHead(200, { "Content-Type": body.stream ? "text/event-stream" : "application/json" });
      res.end(body.stream ? [
        { type: "response.created", response: { id: "resp_fixture", created_at: 1, model: body.model } },
        { type: "response.output_item.added", output_index: 0, item: { type: "message", id: "msg_fixture" } },
        { type: "response.output_text.delta", item_id: "msg_fixture", delta: text },
        { type: "response.completed", response },
      ].map(event => `data: ${JSON.stringify(event)}\n\n`).join("") : JSON.stringify(response));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(req.url?.includes("images") ? { data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=" }] }
      : { choices: [{ message: { role: "assistant", content: workflowFixture ? JSON.stringify({ episodes: [{ number: 1, title: "Fixture", summary: "Local verification", startMarker: "开始", endMarker: "结束" }] }) : "isolated fixture output" }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20 } }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const upstream = `http://127.0.0.1:${address.port}/v1`;
  async function api(path: string, method = "GET", body?: unknown, token = adminToken) {
    const response = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `cyanyi_session=${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  const rates = [{ unit: "request", unitPrice: "0.25" }];
  async function newCatalog(key: string, capabilities = ["text", "image"]) {
    const response = await api("/api/model-catalog", "PUT", { key: `${prefix}-${key}`, name: "Shared model", capabilities, expectedVersion: 0 });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    catalogIds.push(response.body.model.id); return response.body.model;
  }
  async function price(catalogModelId: string, expectedVersion: number, capability = "text", unitPrice = "0.25") {
    return api("/api/billing/prices", "PUT", { catalogModelId, capability, specKey: "default", expectedVersion, rates: [{ unit: capability === "image" ? "image" : "request", unitPrice }] });
  }
  async function writeChannel(channel: typeof channels[number], catalogModelId: string | null, bindingVersion: number, alias = channel.alias) {
    return api("/api/channels", "PUT", { id: channel.id, name: channel.provider, providerKey: channel.provider, protocol: channel.protocol, baseUrl: upstream, apiKeys: ["isolated-stub-key"],
      modelIds: [channel.bindingId], models: [{ id: channel.bindingId, modelId: alias, name: "upstream display", type: "llm", capabilities: { modalities: ["openai-responses", "anthropic", "google-gemini"].includes(channel.protocol) ? ["text"] : ["text", "image"] }, catalogModelId, bindingVersion }] });
  }
  const ledgerHash = async () => createHash("sha256").update(JSON.stringify(await Promise.all([
    prisma.modelPrice.findMany({ where: { provider: { not: { startsWith: prefix } } }, orderBy: { id: "asc" } }),
    prisma.usageCost.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
    prisma.userBalance.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
    prisma.balanceFreeze.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
    prisma.balanceTransaction.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
  ]))).digest("hex");
  const before = await ledgerHash();
  const existingMediaKeys = new Set((await prisma.mediaHash.findMany({ select: { storageKey: true } })).map(value => value.storageKey));
  try {
    for (const [id, token, role] of [[adminId, adminToken, "ADMIN"], [userId, userToken, "USER"]] as const) {
      await prisma.user.create({ data: { id, displayName: `${prefix}-${role}`, role } });
      await prisma.session.create({ data: { id: createHash("sha256").update(token).digest("hex"), userId: id, expiresAt: new Date(Date.now() + 3600000) } });
    }
    await creditUserBalance({ userId, amount: 100, idempotencyKey: prefix });
    const model = await newCatalog("shared");
    assert.equal((await price(model.id, 0)).status, 200);
    assert.equal((await price(model.id, 0, "image")).status, 200);
    const independent = await newCatalog("independent");
    assert.notEqual(model.id, independent.id);
    assert.equal((await api("/api/model-catalog", "PUT", { key: `${prefix}-forbidden`, name: "forbidden", capabilities: ["text"], expectedVersion: 0 }, userToken)).status, 403);
    assert.equal((await api("/api/billing/prices", "PUT", { catalogModelId: model.id, capability: "text", expectedVersion: 1, rates }, userToken)).status, 403);
    check("real HTTP catalog/price admin guards and same-name independent identities");
    for (let i = 0; i < 3; i++) {
      const channel = { id: randomUUID(), bindingId: randomUUID(), provider: `${prefix}-provider-${i}`, alias: `local-alias-${i}`, bindingVersion: 1, protocol: nativeProtocol && i === 0 ? nativeProtocol : "openai-compatible" };
      channels.push(channel);
      const response = await writeChannel(channel, model.id, 0);
      assert.equal(response.status, 200, JSON.stringify(response.body));
    }
    assert.equal((await writeChannel(channels[0], independent.id, 0)).status, 409);
    const snapshots = await captureBillingSnapshotSet(userId);
    const selectedSnapshots = snapshots.models.filter(value => value.capability === "text" && channels.some(channel => channel.id === value.channelId));
    assert.equal(selectedSnapshots.length, 3);
    assert.equal(new Set(selectedSnapshots.map(value => value.schemeId)).size, 1);
    assert.ok(!JSON.stringify(snapshots).includes(upstream));
    const projectId = randomUUID(), manuscriptId = randomUUID(), workflowId = randomUUID();
    await prisma.project.create({ data: { id: projectId, userId, name: `${prefix}-workflow` } });
    const sourceText = "开始。这是用于隔离工作流验证的本地文本，不包含真实模型内容。结束";
    await prisma.manuscript.create({ data: { id: manuscriptId, projectId, title: "Fixture", sourceText, sourceHash: createHash("sha256").update(sourceText).digest("hex"), charCount: sourceText.length } });
    assert.ok(await createWorkflowRun({ id: workflowId, userId, projectId, workflowType: "catalog-verification", input: { channelId: channels[0].id, model: channels[0].alias, manuscriptId },
      steps: [{ key: "first", type: "plan_episode_split", maxAttempts: 1 }, { key: "second", type: "plan_episode_split", dependsOn: ["first"], maxAttempts: 1 }] }));
    await prisma.workflowRun.update({ where: { id: workflowId }, data: { status: "paused" } });
    for (const channel of channels) {
      const provider = await resolveEpisodeTextProvider({ userId, channelId: channel.id, model: channel.alias });
      const result = await requestOpenAiText({ ...provider, stream: false, prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "fixture", character_library: "[]" } }) });
      assert.equal(result.trace.billing[0].amount, "0.25");
      const cost = await prisma.usageCost.findUniqueOrThrow({ where: { id: result.trace.billing[0].id } });
      assert.equal(JSON.parse(cost.metadata!).billingSnapshot.priceVersion, 1);
    }
    assert.deepEqual(calls.map(value => value.model), channels.map(value => value.alias));
    if (nativeProtocol) assert.deepEqual(calls.map(value => value.path), [nativeEndpoint, "/v1/chat/completions", "/v1/chat/completions"]);
    check("three actual provider HTTP calls use distinct aliases and the same canonical price revision");
    const choices = await Promise.all([price(model.id, 1, "text", "0.5"), price(model.id, 1, "text", "0.75")]);
    assert.deepEqual(choices.map(value => value.status).sort(), [200, 409]);
    assert.equal(await prisma.catalogPriceRevision.count({ where: { scheme: { catalogModelId: model.id, capability: "text" } } }), 2);
    if (nativeProtocol) channels[0].protocol = "openai-compatible";
    const changed = await writeChannel(channels[0], independent.id, 1, "renamed-upstream");
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await api("/api/model-catalog", "PUT", { id: model.id, key: model.key, name: "New display", capabilities: ["text", "image"], enabled: true, expectedVersion: model.version })).status, 200);
    const frozen = await withModelBilling({ userId, billingSnapshots: snapshots }, async () => {
      const provider = await resolveEpisodeTextProvider({ userId, channelId: channels[0].id, model: channels[0].alias });
      return requestOpenAiText({ ...provider, stream: false, prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "frozen", character_library: "[]" } }) });
    });
    assert.equal(frozen.trace.billing[0].amount, "0.25"); assert.equal(calls.at(-1)?.model, channels[0].alias);
    if (nativeProtocol) assert.equal(calls.at(-1)?.path, nativeEndpoint, "Frozen protocol was replaced by the current Chat mapping");
    check("concurrent saves return one 409; frozen execution survives price, alias, binding and name changes");
    const promptProvider = await withModelBilling({ userId, billingSnapshots: snapshots }, () => resolvePromptDesignProvider({ userId, projectId, channelId: channels[0].id, model: channels[0].alias }));
    assert.equal(promptProvider.model, channels[0].alias);
    assert.equal(promptProvider.baseUrl, upstream);
    workflowFixture = true;
    await prisma.workflowRun.update({ where: { id: workflowId }, data: { status: "queued" } });
    const workflowJob = await enqueueWorkflowJob({ runId: workflowId, userId, projectId, maxAttempts: 1 });
    assert.ok(await getWorkflowQueue(1).getJob(workflowJob.id!));
    assert.equal(await getWorkflowQueue().getJob(workflowJob.id!), undefined);
    let workflow = await prisma.workflowRun.findUniqueOrThrow({ where: { id: workflowId } });
    for (let attempt = 0; attempt < 90 && !["succeeded", "failed", "blocked"].includes(workflow.status); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000)); workflow = await prisma.workflowRun.findUniqueOrThrow({ where: { id: workflowId } });
    }
    assert.equal(workflow.status, "succeeded", JSON.stringify(workflow.error));
    const workflowCosts = await prisma.usageCost.findMany({ where: { userId, projectId } });
    assert.equal(workflowCosts.length, 2);
    assert.ok(workflowCosts.every(cost => cost.cost.toString() === "0.25" && JSON.parse(cost.metadata!).billingSnapshot.priceVersion === 1));
    assert.equal(await prisma.workflowStep.count({ where: { runId: workflowId, status: "succeeded" } }), 2);
    workflowFixture = false;
    check("queued two-step workflow uses submission price/alias after edits; producer entry point honors frozen bindings");
    await assert.rejects(resolveBillingModel({ userId, channelId: channels[0].id, model: "renamed-upstream", capability: "text" }), /价格/);
    const callsBeforeMissing = calls.length;
    const missingProvider = await resolveEpisodeTextProvider({ userId, channelId: channels[0].id, model: "renamed-upstream" });
    await assert.rejects(requestOpenAiText({ ...missingProvider, stream: false, prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "missing price", character_library: "[]" } }) }), /价格/);
    assert.equal(calls.length, callsBeforeMissing);
    const legacyWrite = await api("/api/billing/prices", "PUT", { provider: channels[0].provider, model: "renamed-upstream", capability: "text", rates });
    assert.equal(legacyWrite.status, 409);
    assert.equal((await price(independent.id, 0, "text", "0")).status, 200);
    const zeroProvider = await resolveEpisodeTextProvider({ userId, channelId: channels[0].id, model: "renamed-upstream" });
    const zeroResult = await requestOpenAiText({ ...zeroProvider, stream: false, prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "zero price", character_library: "[]" } }) });
    assert.equal(zeroResult.trace.billing[0].amount, "0");
    assert.equal(calls.length, callsBeforeMissing + 1);
    const charge = await reserveModelRequestCharge({ identity: { userId, channelId: channels[0].id }, model: "renamed-upstream", capability: "text", action: "zero", usage: { requests: 1 } });
    const receipts = await Promise.all([settleModelRequestCharge(charge, true), settleModelRequestCharge(charge, true)]);
    assert.ok(receipts.every(value => value?.amount === "0")); assert.equal(receipts[0]!.id, receipts[1]!.id);
    await prisma.channel.update({ where: { id: channels[0].id }, data: { enabled: false } });
    await assert.rejects(resolveBillingModel({ userId, channelId: channels[0].id, model: channels[0].alias, capability: "text", snapshots }), /无权/);
    await prisma.channel.update({ where: { id: channels[0].id }, data: { enabled: true } });
    check("missing price blocks, explicit zero executes, duplicate settlement is idempotent, revocation applies to snapshots");
    const recover = await reserveModelRequestCharge({ identity: { userId, billingSnapshots: snapshots, channelId: channels[1].id }, model: channels[1].alias, capability: "text", action: "recovery", usage: { requests: 1 } });
    const wallet = await prisma.userBalance.findUniqueOrThrow({ where: { userId } });
    await prisma.userBalance.delete({ where: { userId } });
    await assert.rejects(settleModelRequestCharge(recover, true));
    await prisma.userBalance.create({ data: wallet });
    assert.equal(await releaseExpiredModelRequestCharges(new Date(), userId), 1);
    assert.equal((await settleModelRequestCharge(recover, true))?.amount, "0.25");
    check("wallet write failure recovers from persisted provider outcome and frozen price");
    const store = createDatabaseMediaTaskStore(userId);
    const task = createMediaTask({ id: randomUUID(), channelId: channels[1].id, kind: "image", provider: channels[1].provider, protocol: "openai-compatible", model: channels[1].alias, request: { prompt: "local PNG", n: 1 } });
    await store.create(task);
    assert.equal((await price(model.id, 1, "image", "0.99")).status, 200);
    await enqueuePersistedMediaTask(userId, task);
    let completed = await store.get(task.id);
    for (let attempt = 0; attempt < 90 && !["succeeded", "failed"].includes(completed?.status ?? ""); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000)); completed = await store.get(task.id);
    }
    assert.equal(completed?.status, "succeeded", JSON.stringify(completed?.error));
    assert.ok(await getMediaQueue(1).getJob(completed!.queueJobId ?? task.id));
    assert.equal(await getMediaQueue().getJob(completed!.queueJobId ?? task.id), undefined);
    const mediaCharge = await prisma.usageCost.findFirstOrThrow({ where: { userId, sourceId: task.id } });
    assert.equal(mediaCharge.cost.toString(), "0.25");
    assert.equal(JSON.parse(mediaCharge.metadata!).billingSnapshot.priceVersion, 1);
    const savedAsset = await prisma.mediaAsset.findFirstOrThrow({ where: { taskId: task.id } });
    assert.ok(savedAsset.storageKey);
    assert.ok((await prisma.mediaHash.findUniqueOrThrow({ where: { storageKey: savedAsset.storageKey } })).data!.length > 0);
    check("real Redis/BullMQ Worker creates and saves PNG, charging the submitted image price after an edit");
    // Emulate a persisted pre-migration task, then let the same Worker execute it.
    await prisma.modelPrice.create({ data: { provider: channels[1].provider, model: channels[1].alias, capability: "image", unit: "image", unitPrice: "0.37" } });
    const oldTask = createMediaTask({ id: randomUUID(), channelId: channels[1].id, kind: "image", provider: channels[1].provider, protocol: "openai-compatible", model: channels[1].alias, request: { prompt: "legacy local PNG", n: 1 } });
    await store.create(oldTask);
    await prisma.$executeRaw`UPDATE media_tasks SET payload = payload #- '{request,billingSnapshot}' WHERE id = ${oldTask.id}`;
    const oldPersisted = await store.get(oldTask.id);
    assert.ok(oldPersisted);
    await enqueuePersistedMediaTask(userId, oldPersisted);
    let oldCompleted = await store.get(oldTask.id);
    for (let attempt = 0; attempt < 90 && !["succeeded", "failed"].includes(oldCompleted?.status ?? ""); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000)); oldCompleted = await store.get(oldTask.id);
    }
    assert.equal(oldCompleted?.status, "succeeded", JSON.stringify(oldCompleted?.error));
    assert.ok(await getMediaQueue().getJob(oldCompleted!.queueJobId ?? oldTask.id));
    assert.equal(await getMediaQueue(1).getJob(oldCompleted!.queueJobId ?? oldTask.id), undefined);
    const oldCost = await prisma.usageCost.findFirstOrThrow({ where: { userId, sourceId: oldTask.id } });
    assert.equal(oldCost.cost.toString(), "0.37");
    check("one new Worker consumes both queue versions; pre-migration task keeps legacy pricing after binding migration");
    const specInput = { catalogModelId: model.id, capability: "image", specKey: "quality=hd&resolution=2k", expectedVersion: 0, rates: [{ unit: "image", unitPrice: "0.45" }] };
    assert.equal((await api("/api/billing/prices", "PUT", specInput)).status, 200);
    assert.equal((await api("/api/billing/prices", "PUT", { ...specInput, specKey: "quality=hd&ratio=16:9" })).status, 400);
    const specTask = createMediaTask({ id: randomUUID(), channelId: channels[2].id, kind: "image", provider: channels[2].provider, protocol: "openai-compatible", model: channels[2].alias, request: { prompt: "spec PNG", n: 1, resolution: "2k", quality: "hd" } });
    await store.create(specTask);
    assert.equal((await api("/api/billing/prices", "PUT", { ...specInput, expectedVersion: 1, rates: [{ unit: "image", unitPrice: "0.85" }] })).status, 200);
    await enqueuePersistedMediaTask(userId, specTask);
    let specCompleted = await store.get(specTask.id);
    for (let attempt = 0; attempt < 90 && !["succeeded", "failed"].includes(specCompleted?.status ?? ""); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000)); specCompleted = await store.get(specTask.id);
    }
    assert.equal(specCompleted?.status, "succeeded", JSON.stringify(specCompleted?.error));
    const specCost = await prisma.usageCost.findFirstOrThrow({ where: { userId, sourceId: specTask.id } });
    assert.equal(specCost.cost.toString(), "0.45");
    assert.equal(JSON.parse(specCost.metadata!).billingSnapshot.specKey, "quality=hd&resolution=2k");
    assert.equal((await api(`/api/billing/prices?${new URLSearchParams({ catalogModelId: model.id, capability: "image", specKey: specInput.specKey, expectedVersion: "2" })}`, "DELETE")).status, 200);
    await assert.rejects(resolveBillingModel({ userId, channelId: channels[2].id, model: channels[2].alias, capability: "image", parameters: specTask.request }), /价格/);
    assert.equal((await resolveBillingModel({ userId, channelId: channels[2].id, model: channels[2].alias, capability: "image", parameters: { resolution: "1k" } })).specKey, "default");
    check("media specification selects one shared price; later edit preserves task price, disabled spec cannot fall back to default");
    const disable = await api(`/api/billing/prices?${new URLSearchParams({ catalogModelId: independent.id, capability: "text", expectedVersion: "1" })}`, "DELETE");
    assert.equal(disable.status, 200);
    assert.equal((await api(`/api/billing/prices?${new URLSearchParams({ catalogModelId: independent.id, capability: "text", expectedVersion: "1" })}`, "DELETE")).status, 409);
    await assert.rejects(resolveBillingModel({ userId, channelId: channels[0].id, model: "renamed-upstream", capability: "text" }), /价格/);
    check("disable creates an immutable revision and requires expectedVersion");
    // Distinct source identities with conflicting prices must remain distinct, even with identical names.
    const sourceIds: string[] = [];
    for (const [index, channel] of channels.entries()) {
      const bindingId = randomUUID(); sourceIds.push(bindingId);
      await prisma.providerModel.create({ data: { id: bindingId, channelId: channel.id, modelId: "same-legacy-name", name: "Same", modelType: "llm", capabilitiesJson: '{"modalities":["text"]}' } });
      await prisma.modelPrice.create({ data: { provider: channel.provider, model: "same-legacy-name", capability: "text", unit: "request", unitPrice: String(index + 1) } });
    }
    const report = await previewCatalogMigration();
    assert.ok(report.sameNames.find(value => value.model === "same-legacy-name")?.priceConflict);
    const sourcesBefore = await ledgerHash();
    await applyCatalogMigration(report.stateHash);
    const afterFirst = await prisma.providerModel.findMany({ where: { id: { in: sourceIds } } });
    assert.equal(new Set(afterFirst.map(value => value.catalogModelId)).size, 3);
    catalogIds.push(...afterFirst.flatMap(value => value.catalogModelId ?? []));
    const count = await prisma.catalogModel.count();
    await applyCatalogMigration((await previewCatalogMigration()).stateHash);
    assert.equal(await prisma.catalogModel.count(), count);
    assert.equal(await ledgerHash(), sourcesBefore);
    check("migration reports cross-provider price conflicts, retains identities and original references, reruns without duplicates or ledger changes");
    if (geminiMode) {
      const tokenModel = await newCatalog("tokens", ["text"]);
      const tokenRates = ["1m_input_tokens", "1m_output_tokens", "1m_cached_input_tokens"].map(unit => ({ unit, unitPrice: "1" }));
      assert.equal((await api("/api/billing/prices", "PUT", { catalogModelId: tokenModel.id, capability: "text", expectedVersion: 0, rates: tokenRates })).status, 200);
      const tokenChannel = { id: randomUUID(), bindingId: randomUUID(), provider: `${prefix}-tokens`, alias: "token-alias", bindingVersion: 1, protocol: "google-gemini" };
      assert.equal((await writeChannel(tokenChannel, tokenModel.id, 0)).status, 200);
      const provider = await resolveEpisodeTextProvider({ userId, channelId: tokenChannel.id, model: tokenChannel.alias });
      const walletBefore = await prisma.userBalance.findUniqueOrThrow({ where: { userId } });
      const costsBefore = await prisma.usageCost.count({ where: { userId } });
      incompleteGeminiUsage = true;
      for (const stream of [false, true]) {
        await assert.rejects(requestOpenAiText({ ...provider, stream, prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "missing usage", character_library: "[]" } }) }), /Token/);
      }
      assert.equal(await prisma.usageCost.count({ where: { userId } }), costsBefore);
      const walletAfter = await prisma.userBalance.findUniqueOrThrow({ where: { userId } });
      assert.equal(walletAfter.balance.toString(), walletBefore.balance.toString());
      assert.equal(walletAfter.frozenAmount.toString(), walletBefore.frozenAmount.toString());
      assert.equal(await prisma.balanceFreeze.count({ where: { userId, status: "pending" } }), 0);
      check("Gemini missing output usage in JSON and SSE rejects Token settlement, releases reservation and preserves wallet/usage ledger");
    }
    if (toolsMode) {
      const channel = channels[1];
      for (const mode of ["repeat", "missing", "invalid"]) {
        chatToolMode = mode; chatToolStep = 0;
        const tasksBefore = await prisma.mediaTask.findMany({ where: { userId }, select: { id: true } });
        const costCount = await prisma.usageCost.count({ where: { userId } });
        const result = await fetch(`${base}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: `cyanyi_session=${userToken}` }, body: JSON.stringify({ content: "生成一张本地验证图片", model: channel.alias,
          metadata: { channelId: channel.id, composer: { mode: "chat", imageModel: channel.alias }, modelRoutes: { [channel.alias]: { model: channel.alias, channelId: channel.id, protocol: "openai-compatible" } } } }) });
        assert.equal(result.status, 200);
        const events = (await result.text()).trim().split("\n").map(line => JSON.parse(line));
        const createdTasks = await prisma.mediaTask.findMany({ where: { userId, id: { notIn: tasksBefore.map(task => task.id) } } });
        assert.equal(createdTasks.length, mode === "repeat" ? 1 : 0, JSON.stringify(events));
        if (mode === "repeat") {
          assert.equal(createdTasks[0].status, "succeeded");
          const completed = events.filter(event => event.type === "tool.done");
          assert.equal(completed.length, 2, JSON.stringify(events));
          assert.equal(completed[0].result.mediaTaskId, createdTasks[0].id);
          assert.deepEqual(completed[0].result, completed[1].result);
          const asset = await prisma.mediaAsset.findFirstOrThrow({ where: { taskId: createdTasks[0].id } });
          assert.ok((await prisma.mediaHash.findUniqueOrThrow({ where: { storageKey: asset.storageKey! } })).data!.length);
          assert.equal(await prisma.usageCost.count({ where: { userId } }), costCount + 3, "Two text steps and one image charge only");
          assert.equal(chatToolStep, 3, "No retry after failed summary");
          assert.ok(events.some(event => event.type === "message.delta" && event.delta === "图片生成完成。"));
          check("real chat API reuses the persisted media result for duplicate tool inputs; one Worker task/image charge survives summary failure");
        } else {
          assert.ok(events.some(event => event.type === "message.delta" || event.type === "tool.error"));
          assert.equal(chatToolStep, mode === "missing" ? 1 : 2);
          assert.equal(await prisma.usageCost.count({ where: { userId } }), costCount + (mode === "missing" ? 0 : 1));
          check(`real chat API ${mode} tool request creates no media task, no image charge and no implicit replay`);
        }
        assert.equal(await prisma.balanceFreeze.count({ where: { userId, status: "pending" } }), 0);
      }
      chatToolMode = "";
    }
    await writeFile(`artifacts/model-catalog-20261016/${toolsMode ? "tools-integration" : geminiMode ? "gemini-integration" : anthropicMode ? "anthropic-integration" : responsesMode ? "responses-integration" : "integration"}.json`, JSON.stringify({ checks, calls, externalProviderCalls: 0, isolatedDatabase: database.pathname, priceVersions: [1, 2], originalLedgerHash: before }, null, 2));
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const queue of [getMediaQueue(), getMediaQueue(1)])
      for (const job of await queue.getJobs(["completed", "failed", "waiting", "delayed", "prioritized"])) if ([adminId, userId].some(id => id === job.data.userId)) await job.remove();
    for (const queue of [getWorkflowQueue(), getWorkflowQueue(1)])
      for (const job of await queue.getJobs(["completed", "failed", "waiting", "delayed"])) if ([adminId, userId].some(id => id === job.data.userId)) await job.remove();
    const savedAssets = await prisma.mediaAsset.findMany({ where: { task: { userId: { in: [adminId, userId] } } }, select: { storageKey: true } });
    await prisma.user.deleteMany({ where: { id: { in: [adminId, userId] } } });
    for (const { storageKey } of savedAssets) if (storageKey && !existingMediaKeys.has(storageKey) && !await prisma.mediaAsset.count({ where: { storageKey } })) await prisma.mediaHash.deleteMany({ where: { storageKey } });
    await prisma.modelPrice.deleteMany({ where: { provider: { startsWith: prefix } } });
    await prisma.catalogPriceRevision.deleteMany({ where: { scheme: { catalogModelId: { in: catalogIds } } } });
    await prisma.catalogPriceScheme.deleteMany({ where: { catalogModelId: { in: catalogIds } } });
    await prisma.catalogModel.deleteMany({ where: { id: { in: catalogIds } } });
    assert.equal(await ledgerHash(), before, "Unrelated balances, charges or old price rows changed");
    assert.equal(await prisma.user.count({ where: { id: { in: [adminId, userId] } } }), 0);
    await Promise.all([getMediaQueue().close(), getMediaQueue(1).close(), getWorkflowQueue().close(), getWorkflowQueue(1).close()]); await getRedisConnection().quit();
    console.log(`Cleaned random database/queue fixtures. ${checks.length} checks; ${calls.length} LOCAL stub calls; zero external calls.`);
  }
}
main().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exitCode = 1; });
