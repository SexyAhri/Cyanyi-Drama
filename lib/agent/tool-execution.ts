import { createHash } from "node:crypto";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/** One server-owned chat turn. Never inferred from client-supplied tool history. */
export function createToolExecutionGuard() {
  const calls = new Map<string, string>();
  const operations = new Map<string, Promise<unknown>>();
  let queue: Promise<unknown> = Promise.resolve();
  let failed = false;
  return {
    run<T>(name: string, input: unknown, callId: string, execute: () => Promise<T>): Promise<T> {
      const key = createHash("sha256").update(`${name}:${canonical(input)}`).digest("hex");
      if (!callId || (calls.has(callId) && calls.get(callId) !== key)) return Promise.reject(new Error("TOOL_CALL_ID_CONFLICT: 工具调用标识重复且参数不一致，已停止执行。"));
      calls.set(callId, key);
      const previous = operations.get(key);
      if (previous) return previous as Promise<T>;
      const operation = queue.then(async () => {
        if (failed) throw new Error("TOOL_EXECUTION_STOPPED: 本轮已有工具失败或结果未确认，请检查现有任务后再决定是否重新提交。");
        try { return await execute(); }
        catch (error) { failed = true; throw error; }
      });
      operations.set(key, operation);
      queue = operation.catch(() => undefined);
      return operation;
    },
  };
}
