function normalizeBaseUrl(value: string, transport: (url: URL) => boolean) {
  const trimmed = value.trim();
  if (!/^https?:\/\/[^/]/i.test(trimmed) || /[?#\\\s*]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (!transport(url)) return null;
    return url.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function providerBaseUrl(value: string) {
  return normalizeBaseUrl(value, isCredentialTransportAllowed);
}

/** Format check only. The server authorizes individual HTTP model origins. */
export function channelBaseUrl(value: string) {
  return normalizeBaseUrl(value, isChannelTransport);
}

export function isChannelTransport(url: URL) {
  if (url.username || url.password || url.hash) return false;
  return url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:");
}

export function isCredentialTransportAllowed(url: URL) {
  return isChannelTransport(url) &&
    (url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
}

// Let administrators repair old HTTP channels without disclosing legacy tokens.
export function endpointForEditor(value: string | null | undefined) {
  if (!value || /[?#\\\s]/.test(value)) return "";
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    return value;
  } catch {
    return "";
  }
}

export function providerDestinationChanged(stored: string, proposed: string) {
  const original = channelBaseUrl(stored);
  return !original || original !== channelBaseUrl(proposed);
}
