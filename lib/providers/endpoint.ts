/** Shared by the channel editor and server. Only the server can authorize an origin. */
export function providerBaseUrl(value: string) {
  const trimmed = value.trim();
  if (!/^https?:\/\/[^/]/i.test(trimmed) || /[?#\\\s*]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (!isCredentialTransportAllowed(url)) return null;
    return url.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function isCredentialTransportAllowed(url: URL) {
  if (url.username || url.password || url.hash) return false;
  if (url.protocol === "https:") return true;
  return process.env.NODE_ENV !== "production" && url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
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
  const original = providerBaseUrl(stored);
  return !original || original !== providerBaseUrl(proposed);
}
