/** Local fixtures only. Requires the isolated Web3016, PostgreSQL55432, Redis56379 and Worker. */
import { config } from "dotenv";
config({ path: ".env.local" });
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { spawn } from "node:child_process";
import { prisma } from "../lib/server/prisma";
import { creditUserBalance, reserveMediaTaskCharge, settleMediaTaskCharge, settleMediaTaskProviderOutput } from "../lib/billing/service";
import { createMediaTask } from "../lib/media/task-contract";
import { createDatabaseMediaTaskStore } from "../lib/media/task-store";
import { reconcileStaleWork } from "../lib/queue/reconcile";
import { getMediaQueue } from "../lib/queue/media-queue";
import { getWorkflowQueue } from "../lib/queue/workflow-queue";
import { getRedisConnection } from "../lib/queue/connection";
import type { OpenAiCompatibleMediaTemplate } from "../lib/providers/openai-compatible-media-template";
import { claimMediaProviderSubmission, prepareMediaProviderExecution } from "../lib/media/provider-execution";
import { providerCapacityKey } from "../lib/queue/provider-capacity";

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? "http://invalid");
  assert.ok(process.argv.includes("--run") && database.hostname === "127.0.0.1" && database.port === "55432" && database.pathname === "/cyanyi_catalog_verify", "Isolated database and --run required");
  assert.equal(process.env.REDIS_URL, "redis://127.0.0.1:56379");
  const executionMode = process.argv.includes("--execution");
  const evidencePrefix = executionMode ? "p3-execution" : "p3";
  const adminId = randomUUID(), userId = randomUUID(), adminToken = randomUUID(), userToken = randomUUID();
  const prefix = `media-recovery-${randomUUID()}`, channelId = randomUUID(), bindingId = randomUUID(), projectId = randomUUID(), episodeId = randomUUID();
  let catalogId = "", createCount = 0, queryFailed = false, downloadFailed = false;
  let bindingVersion = 0, loseNextResponse = false, holdQueries = false;
  const checks: string[] = [], calls: Array<{ method: string; path: string }> = [];
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=", "base64");
  const check = (label: string) => { checks.push(label); console.log(`PASS ${label}`); };
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const chunk of req) raw += chunk;
    calls.push({ method: req.method!, path: req.url! });
    const json = (body: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url?.includes("/custom/")) assert.equal(req.headers.authorization, "Bearer local-fixture-key", "Never query using a replacement account");
    if (req.url === "/v1/custom/create") {
      assert.equal(JSON.parse(raw).model, "frozen-image-alias");
      createCount++;
      if (loseNextResponse) { loseNextResponse = false; req.socket.destroy(); return; }
      return json({ job: { id: `job-${createCount}` } }, 202);
    }
    if (req.url === "/v1/custom/status/job-1" && !queryFailed) { queryFailed = true; return json({ error: "local query interruption" }, 503); }
    if (req.url?.startsWith("/v1/custom/status/")) {
      if (holdQueries) return; // The owned Worker will be killed while this real HTTP query is pending.
      return json({ state: "complete", result: { url: `${upstream}/asset/${req.url.endsWith("job-2") ? "fail-once" : "ok"}.png` } });
    }
    if (req.url === "/v1/asset/fail-once.png" && !downloadFailed) { downloadFailed = true; return json({ error: "local download interruption" }, 503); }
    if (req.url?.startsWith("/v1/asset/")) { res.writeHead(200, { "Content-Type": "image/png" }); res.end(png); return; }
    return json({ error: "unexpected fixture endpoint" }, 404);
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const upstream = `http://127.0.0.1:${address.port}/v1`;
  const template: OpenAiCompatibleMediaTemplate = {
    version: 1, mediaType: "image", mode: "async", create: { method: "POST", path: "custom/create", bodyTemplate: { model: "{{model}}", prompt: "{{prompt}}" } },
    status: { method: "GET", path: "custom/status/{{task_id}}" },
    response: { taskIdPath: "$.job.id", statusPath: "$.state", outputUrlPath: "$.result.url" },
    polling: { intervalMs: 100, timeoutMs: 3000, doneStates: ["complete"], failStates: ["failed"] },
  };
  const queues = [getMediaQueue(), getMediaQueue(1), getWorkflowQueue(), getWorkflowQueue(1)];
  let ownedWorker: ReturnType<typeof spawn> | undefined;
  const workerPids: number[] = [];
  async function startOwnedWorker() {
    assert.equal(process.env.CYANYI_ISOLATED_RUNTIME, "1");
    const log = createWriteStream(`artifacts/model-catalog-20261016/${evidencePrefix}-owned-worker.log`, { flags: "a" });
    ownedWorker = spawn(process.execPath, ["--import", "tsx", "lib/worker/index.ts"], { env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=768" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    ownedWorker.stdout!.pipe(log); ownedWorker.stderr!.pipe(log); ownedWorker.once("exit", () => log.end());
    assert.ok(ownedWorker.pid); workerPids.push(ownedWorker.pid);
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.equal(ownedWorker.exitCode, null, "Owned Worker failed to start");
  }
  async function stopOwnedWorker() {
    const child = ownedWorker; ownedWorker = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit"); child.kill("SIGKILL"); await exited;
  }
  const existingMediaKeys = new Set((await prisma.mediaHash.findMany({ select: { storageKey: true } })).map(row => row.storageKey));
  const ledger = async () => createHash("sha256").update(JSON.stringify(await Promise.all([
    prisma.userBalance.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
    prisma.balanceFreeze.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
    prisma.balanceTransaction.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
    prisma.usageCost.findMany({ where: { userId: { notIn: [adminId, userId] } }, orderBy: { id: "asc" } }),
  ]))).digest("hex");
  const before = await ledger();
  async function api(path: string, method = "GET", body?: unknown, token = userToken) {
    const response = await fetch(`http://127.0.0.1:3016${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `cyanyi_session=${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  async function terminal(id: string, expected: "succeeded" | "failed", timeoutMs = 30_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const row = await prisma.mediaTask.findUniqueOrThrow({ where: { id } });
      if (["succeeded", "failed"].includes(row.status)) { assert.equal(row.status, expected, JSON.stringify(row.error)); return row; }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const latest = await prisma.mediaTask.findUniqueOrThrow({ where: { id } });
    throw new Error(`fixture task timed out: ${id} (${latest.status}/${latest.executionPhase})`);
  }
  async function waitSettlement(id: string) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!await prisma.balanceFreeze.count({ where: { taskId: id, status: "pending" } })) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error("fixture settlement timed out");
  }
  async function assertSaved(id: string, price: string, version: number, timeoutMs?: number) {
    await terminal(id, "succeeded", timeoutMs); await waitSettlement(id);
    const costs = await prisma.usageCost.findMany({ where: { sourceId: id, userId } });
    assert.equal(costs.length, 1); assert.equal(costs[0].cost.toString(), price);
    assert.equal(JSON.parse(costs[0].metadata!).billingSnapshot.priceVersion, version);
    const assets = await prisma.mediaAsset.findMany({ where: { taskId: id } }); assert.equal(assets.length, 1);
    assert.deepEqual(Buffer.from((await prisma.mediaHash.findUniqueOrThrow({ where: { storageKey: assets[0].storageKey! } })).data!), png);
    await Promise.all([settleMediaTaskCharge(userId, id, true), settleMediaTaskCharge(userId, id, true)]);
    assert.equal(await prisma.usageCost.count({ where: { sourceId: id, userId } }), 1);
  }
  async function saveChannel(changed = false, apiKeys = ["local-fixture-key"]) {
    const response = await api("/api/channels", "PUT", { id: channelId, name: "异步媒体恢复验证", providerKey: prefix, protocol: "openai-compatible", baseUrl: changed ? `${upstream}/changed` : upstream, apiKeys, modelIds: [bindingId],
      models: [{ id: bindingId, modelId: changed ? "changed-alias" : "frozen-image-alias", name: "恢复验证图片", type: "image", capabilities: { modalities: ["image"], mediaTemplate: changed ? { ...template, status: { method: "GET", path: "changed/{{task_id}}" } } : template }, catalogModelId: catalogId, bindingVersion }] }, adminToken);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    bindingVersion++;
  }
  try {
    if (executionMode) {
      for (const queue of queues) assert.equal((await queue.getWorkers()).length, 0, "Stop only the isolated Worker before using --execution");
      await startOwnedWorker();
    }
    for (const [id, token, role] of [[adminId, adminToken, "ADMIN"], [userId, userToken, "USER"]] as const) {
      await prisma.user.create({ data: { id, displayName: `${prefix}-${role}`, role, anonymous: false } });
      await prisma.session.create({ data: { id: createHash("sha256").update(token).digest("hex"), userId: id, expiresAt: new Date(Date.now() + 3600000) } });
    }
    await creditUserBalance({ userId, amount: 20, idempotencyKey: prefix });
    await prisma.project.create({ data: { id: projectId, userId, name: "P3 本地恢复验证" } });
    await prisma.episode.create({ data: { id: episodeId, projectId, episodeNumber: 1, name: "恢复测试" } });
    const catalog = await api("/api/model-catalog", "PUT", { key: prefix, name: "异步图片", capabilities: ["image"], expectedVersion: 0 }, adminToken);
    assert.equal(catalog.status, 200); catalogId = catalog.body.model.id;
    assert.equal((await api("/api/billing/prices", "PUT", { catalogModelId: catalogId, capability: "image", expectedVersion: 0, rates: [{ unit: "image", unitPrice: "0.25" }] }, adminToken)).status, 200);
    await saveChannel();
    const submitted = await api("/api/media/tasks", "POST", { kind: "image", channelId, model: "frozen-image-alias", projectId, episodeId, request: { prompt: "local recovery fixture", count: 1 } });
    assert.equal(submitted.status, 202, JSON.stringify(submitted.body)); const firstId = submitted.body.task.id;
    const failed = await terminal(firstId, "failed"); await waitSettlement(firstId);
    assert.equal(failed.providerTaskId, "job-1"); assert.equal(createCount, 1);
    check("real submission persists provider ID before a query failure and releases the unfinished hold");
    assert.equal((await api(`/api/media/tasks/${firstId}`, "POST", { action: "retry" }, adminToken)).status, 404);
    check("another account cannot retry a task");
    if (executionMode) {
      await saveChannel(false, ["replacement-key"]);
      const callCount = calls.length;
      const preview = await api(`/api/media/tasks/${firstId}/retry-preview`);
      assert.equal(preview.status, 200); assert.equal(preview.body.preview.blockers[0].code, "MEDIA_RECOVERY_CREDENTIAL_REVOKED");
      const blocked = await api(`/api/media/tasks/${firstId}`, "POST", { action: "retry" });
      assert.equal(blocked.status, 409); assert.equal(blocked.body.code, "MEDIA_RECOVERY_CREDENTIAL_REVOKED");
      assert.equal(calls.length, callCount);
      check("removed original Key blocks both preview and retry before any replacement-account HTTP call");
    }
    await saveChannel(true, executionMode ? ["replacement-key", "local-fixture-key"] : ["local-fixture-key"]);
    assert.equal((await api("/api/billing/prices", "PUT", { catalogModelId: catalogId, capability: "image", expectedVersion: 1, rates: [{ unit: "image", unitPrice: "0.99" }] }, adminToken)).status, 200);
    if (process.env.P3_BROWSER_DRIVER) {
      await writeFile(".backups/catalog-runtime/p3-browser-state.json", JSON.stringify({ token: userToken, projectId, episodeId, taskId: firstId }));
      const child = spawn(process.execPath, [process.env.P3_BROWSER_DRIVER], { stdio: "inherit" });
      const [code] = await once(child, "exit"); assert.equal(code, 0, "browser verification failed");
    } else assert.equal((await api(`/api/media/tasks/${firstId}`, "POST", { action: "retry" })).status, 202);
    await assertSaved(firstId, "0.25", 1); assert.equal(createCount, 1);
    assert.ok(!calls.some(call => call.path.includes("changed") || call.path.includes("/videos")));
    check("manual continuation queries the original template/endpoint/ID after edits, saves PNG and charges frozen revision once");
    await saveChannel();
    const second = await api("/api/media/tasks", "POST", { kind: "image", channelId, model: "frozen-image-alias", projectId, episodeId, request: { prompt: "local save failure fixture" } });
    assert.equal(second.status, 202, JSON.stringify(second.body)); const secondId = second.body.task.id;
    await terminal(secondId, "failed"); await waitSettlement(secondId);
    assert.equal(await prisma.usageCost.count({ where: { sourceId: secondId, userId } }), 1);
    const queryCount = calls.filter(call => call.path.includes("custom/status")).length;
    if (executionMode) await saveChannel(false, ["replacement-key"]);
    assert.equal((await api(`/api/media/tasks/${secondId}`, "POST", { action: "retry" })).status, 202);
    await assertSaved(secondId, "0.99", 2); assert.equal(createCount, 2);
    assert.equal(calls.filter(call => call.path.includes("custom/status")).length, queryCount);
    check("a paid output survives download failure; retry only saves bytes, without a new query, creation or charge");
    if (executionMode) await saveChannel();
    const store = createDatabaseMediaTaskStore(userId);
    for (const checkpoint of [false, true]) {
      const task = createMediaTask({ id: randomUUID(), projectId, episodeId, channelId, kind: "image", provider: prefix, protocol: "openai-compatible", model: "frozen-image-alias", request: { prompt: "local stale heartbeat fixture" } });
      await store.create(task); await reserveMediaTaskCharge(userId, task);
      const row = await prisma.mediaTask.findUniqueOrThrow({ where: { id: task.id } });
      const output = [{ id: randomUUID(), kind: "image" as const, url: `${upstream}/asset/ok.png` }];
      if (!checkpoint) {
        await prisma.mediaTask.update({ where: { id: task.id }, data: { status: "running" } });
        await prepareMediaProviderExecution({ userId, taskId: task.id, candidate: { channelId, model: task.model, protocol: "openai-compatible", providerKey: prefix, baseUrl: upstream, mediaTemplate: template } });
        await claimMediaProviderSubmission(userId, task.id);
      }
      await prisma.mediaTask.update({ where: { id: task.id }, data: { status: "running", executionPhase: checkpoint ? "saving" : "generating", providerTaskId: checkpoint ? null : "persisted-job", heartbeatAt: new Date(Date.now() - 3600000), payload: { ...row.payload as object, ...(checkpoint ? { providerOutput: output } : {}) } } });
      if (checkpoint) await settleMediaTaskProviderOutput(userId, task.id, output);
      const beforeCalls = calls.length;
      await reconcileStaleWork(); await assertSaved(task.id, "0.99", 2);
      assert.equal(createCount, 2);
      if (checkpoint) assert.ok(calls.slice(beforeCalls).every(call => call.path === "/v1/asset/ok.png"));
      check(checkpoint ? "watchdog recovers paid checkpoint with no provider ID and no generation/query/duplicate charge" : "watchdog recovers a persisted async ID with no new submission");
    }
    if (executionMode) {
      loseNextResponse = true;
      const unknown = await api("/api/media/tasks", "POST", { kind: "image", channelId, model: "frozen-image-alias", projectId, episodeId, request: { prompt: "fixture accepts then drops response" } });
      assert.equal(unknown.status, 202); const unknownId = unknown.body.task.id;
      const unknownTask = await terminal(unknownId, "failed"); await waitSettlement(unknownId);
      assert.equal(unknownTask.providerTaskId, null); assert.equal(createCount, 3);
      const callCount = calls.length;
      const preview = await api(`/api/media/tasks/${unknownId}/retry-preview`);
      assert.equal(preview.body.preview.blockers[0].code, "MEDIA_PROVIDER_SUBMISSION_UNKNOWN");
      assert.equal((await api(`/api/media/tasks/${unknownId}`, "POST", { action: "retry" })).status, 409);
      assert.equal(calls.length, callCount); assert.equal(await prisma.usageCost.count({ where: { sourceId: unknownId } }), 0);
      if (process.env.P3_BLOCKED_BROWSER_DRIVER) {
        await writeFile(".backups/catalog-runtime/p3-browser-state.json", JSON.stringify({ token: userToken, projectId, episodeId, taskId: unknownId }));
        const child = spawn(process.execPath, [process.env.P3_BLOCKED_BROWSER_DRIVER], { stdio: "inherit", windowsHide: true });
        const [code] = await once(child, "exit"); assert.equal(code, 0, "blocked browser verification failed");
      }
      check("accepted request with lost response stays unknown across preview/API/browser and is never resubmitted or falsely charged");
      const publicTask = JSON.stringify((await api(`/api/media/tasks/${unknownId}`)).body);
      for (const privateValue of ["local-fixture-key", "credentialFingerprint", "encryptedContext", "submissionStartedAt"]) assert.ok(!publicTask.includes(privateValue));
      const executionRow = await prisma.mediaProviderExecution.findUniqueOrThrow({ where: { taskId: unknownId } });
      assert.ok(!JSON.stringify(executionRow).includes("local-fixture-key"));
      check("execution context is encrypted, stores no raw Key and is absent from public task responses");

      const raceTask = createMediaTask({ id: randomUUID(), channelId, kind: "image", provider: prefix, protocol: "openai-compatible", model: "frozen-image-alias", request: { prompt: "database submission race fixture" } });
      await store.create(raceTask);
      await prisma.mediaTask.update({ where: { id: raceTask.id }, data: { status: "running" } });
      await Promise.all(Array.from({ length: 3 }, () => prepareMediaProviderExecution({ userId, taskId: raceTask.id,
        candidate: { channelId, model: raceTask.model, protocol: "openai-compatible", providerKey: prefix, baseUrl: upstream, mediaTemplate: template } })));
      assert.equal(await prisma.mediaProviderExecution.count({ where: { taskId: raceTask.id } }), 1);
      const claims = await Promise.allSettled(Array.from({ length: 3 }, () => claimMediaProviderSubmission(userId, raceTask.id)));
      assert.equal(claims.filter(result => result.status === "fulfilled").length, 1);
      assert.equal(claims.filter(result => result.status === "rejected").length, 2);
      await prisma.mediaTask.update({ where: { id: raceTask.id }, data: { status: "failed", executionPhase: "failed" } });
      check("three concurrent database preparations share one execution; only one submission claim succeeds");

      holdQueries = true;
      const crashing = await api("/api/media/tasks", "POST", { kind: "image", channelId, model: "frozen-image-alias", projectId, episodeId, request: { prompt: "fixture process restart" } });
      assert.equal(crashing.status, 202); const crashId = crashing.body.task.id;
      for (let attempt = 0; attempt < 100 && !calls.some(call => call.path === "/v1/custom/status/job-4"); attempt++) await new Promise(resolve => setTimeout(resolve, 100));
      assert.ok(calls.some(call => call.path === "/v1/custom/status/job-4"));
      assert.equal((await prisma.mediaTask.findUniqueOrThrow({ where: { id: crashId } })).providerTaskId, "job-4");
      await stopOwnedWorker(); holdQueries = false;
      await saveChannel(false, ["replacement-key", "local-fixture-key"]);
      // Advance the persisted heartbeat to exercise the production watchdog without waiting 15 minutes.
      await prisma.mediaTask.update({ where: { id: crashId }, data: { heartbeatAt: new Date(Date.now() - 3600000) } });
      await startOwnedWorker();
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const current = await prisma.mediaTask.findUniqueOrThrow({ where: { id: crashId } });
        if (current.executionPhase === "waiting_quota") { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.ok(waiting, "Restarted task must respect the killed Worker's unexpired capacity lease");
      const beforeRevocation = calls.length;
      await saveChannel(false, ["replacement-key"]);
      await terminal(crashId, "failed", 150_000); await waitSettlement(crashId);
      assert.equal(calls.length, beforeRevocation, "Key revoked while waiting must prevent the recovery query");
      await saveChannel(false, ["replacement-key", "local-fixture-key"]);
      assert.equal((await api(`/api/media/tasks/${crashId}`, "POST", { action: "retry" })).status, 202);
      await assertSaved(crashId, "0.99", 2); assert.equal(createCount, 4);
      assert.equal((await api(`/api/media/tasks/${unknownId}`, "POST", { action: "retry" })).status, 409);
      check("SIGKILL/restart respects lease expiry and revocation during capacity wait; restoring original Key recovers original ID once, while unknown submission remains blocked");
    }
    assert.equal(await prisma.balanceFreeze.count({ where: { userId, status: "pending" } }), 0);
    check("all recovered tasks settle once and leave no pending holds");
    await writeFile(`artifacts/model-catalog-20261016/${evidencePrefix}-integration.json`, JSON.stringify({ at: new Date().toISOString(), checks, calls, createCount, workerPids, externalCalls: 0, browser: Boolean(process.env.P3_BROWSER_DRIVER || process.env.P3_BLOCKED_BROWSER_DRIVER) }, null, 2));
  } finally {
    await stopOwnedWorker();
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    for (const queue of queues) for (const job of await queue.getJobs(["completed", "failed", "waiting", "delayed", "prioritized", "active"])) if ([adminId, userId].some(id => id === job.data.userId)) {
      // Only this script's fixtures, after its owned Worker has exited. Release the killed job's stale lock.
      if (executionMode) await getRedisConnection().del(`${queue.toKey(job.id!)}:lock`);
      await job.remove();
    }
    const capacityKey = providerCapacityKey({ channelId, model: "frozen-image-alias", providerKey: prefix, protocol: "openai-compatible" });
    await getRedisConnection().del(...["active", "requests", "adaptive"].map(suffix => `media-provider-capacity:${capacityKey}:${suffix}`));
    const assets = await prisma.mediaAsset.findMany({ where: { task: { userId: { in: [adminId, userId] } } }, select: { storageKey: true } });
    await prisma.user.deleteMany({ where: { id: { in: [adminId, userId] } } });
    for (const { storageKey } of assets) if (storageKey && !existingMediaKeys.has(storageKey) && !await prisma.mediaAsset.count({ where: { storageKey } })) await prisma.mediaHash.deleteMany({ where: { storageKey } });
    if (catalogId) {
      await prisma.catalogPriceRevision.deleteMany({ where: { scheme: { catalogModelId: catalogId } } });
      await prisma.catalogPriceScheme.deleteMany({ where: { catalogModelId: catalogId } });
      await prisma.catalogModel.deleteMany({ where: { id: catalogId } });
    }
    await writeFile(".backups/catalog-runtime/p3-browser-state.json", JSON.stringify({ cleaned: true }));
    assert.equal(await ledger(), before, "Unrelated ledger changed");
    await Promise.all(queues.map(queue => queue.close())); await getRedisConnection().quit();
    console.log(`Cleaned random fixtures; ${checks.length} checks; ${calls.length} local requests; zero external requests.`);
  }
}
main().finally(() => prisma.$disconnect()).catch(error => { console.error(error); process.exitCode = 1; });
