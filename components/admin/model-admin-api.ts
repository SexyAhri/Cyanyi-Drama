export async function modelAdminApi<T>(path: string, options?: { method?: "PUT" | "DELETE" | "PATCH" | "POST"; body?: unknown; signal?: AbortSignal }) {
  const response = await fetch(path, {
    cache: "no-store", signal: options?.signal, method: options?.method,
    ...(options?.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "请求失败，请稍后重试。");
  return data as T;
}

export function requestError(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : "连接失败，请检查网络后重试。";
}
