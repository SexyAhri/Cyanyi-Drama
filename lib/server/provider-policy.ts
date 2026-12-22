import { channelBaseUrl, isChannelTransport, isCredentialTransportAllowed, providerDestinationChanged } from "@/lib/providers/endpoint";

export class ProviderEndpointError extends Error {}

function includesOrigin(list: string | undefined, origin: string) {
  return list?.split(",").some(value => channelBaseUrl(value) === origin);
}

function assertAllowedOrigin(url: URL) {
  if (!isCredentialTransportAllowed(url) &&
      !includesOrigin(process.env.PROVIDER_DEV_HTTP_ORIGINS, url.origin)) {
    throw new ProviderEndpointError("请使用 HTTPS，或在本地开发配置 PROVIDER_DEV_HTTP_ORIGINS 中允许该 HTTP 来源");
  }
  const configured = process.env.PROVIDER_ALLOWED_ORIGINS?.trim();
  if (configured && !includesOrigin(configured, url.origin)) {
    throw new ProviderEndpointError("渠道地址不在服务器允许的来源列表中");
  }
}

export function requireProviderBaseUrl(value: string) {
  const normalized = channelBaseUrl(value);
  if (!normalized) throw new ProviderEndpointError(
    process.env.NODE_ENV === "production"
      ? "请使用 HTTPS 渠道地址，不要包含账号、密码、查询参数或片段"
      : "请使用 HTTP 或 HTTPS 渠道地址，不要包含账号、密码、查询参数或片段",
  );
  assertAllowedOrigin(new URL(normalized));
  return normalized;
}

export function assertStoredKeyDestination(stored: string, proposed: string) {
  if (providerDestinationChanged(stored, proposed)) {
    throw new ProviderEndpointError("渠道地址已变化，请重新填写该地址的 API Key");
  }
}

export function boundProviderBaseUrl(current: string, frozen?: string) {
  if (frozen !== undefined && providerDestinationChanged(current, frozen)) {
    throw new ProviderEndpointError("任务绑定的渠道地址已变更，请重新创建任务");
  }
  return requireProviderBaseUrl(frozen ?? current);
}

export function assertProviderDestination(target: string | URL, baseUrl?: string) {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    throw new ProviderEndpointError("模型请求地址无效");
  }
  if (!isChannelTransport(url) || hasCredentialQuery(url) ||
      (url.protocol === "https:" && process.env.NODE_TLS_REJECT_UNAUTHORIZED?.trim() === "0") ||
      (baseUrl !== undefined && url.origin !== new URL(requireProviderBaseUrl(baseUrl)).origin)) {
    throw new ProviderEndpointError("已阻止向未授权的地址发送模型请求");
  }
  assertAllowedOrigin(url);
}

export function hasCredentialQuery(url: URL) {
  return [...url.searchParams.keys()].some(name =>
    /^(?:key|api[_-]?key|access[_-]?token|token|authorization|auth|password|secret|client[_-]?secret)$/i.test(name));
}
