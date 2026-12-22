import { lookup } from "node:dns";
import { get } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { buffer } from "node:stream/consumers";

const dataPrefix = "data:video/mp4;base64,";
const restricted = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) restricted.addSubnet(address, prefix, "ipv4");
restricted.addAddress("168.63.129.16", "ipv4"); // Azure platform virtual IP.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
restricted.addSubnet("2001::", 23, "ipv6");
restricted.addSubnet("2001:db8::", 32, "ipv6");
restricted.addSubnet("2002::", 16, "ipv6");
restricted.addSubnet("3fff::", 20, "ipv6");

function isPublicAddress(address: string) {
  switch (isIP(address)) {
    case 4: return !restricted.check(address, "ipv4");
    case 6: return globalV6.check(address, "ipv6") && !restricted.check(address, "ipv6");
    default: return false;
  }
}

function invalidDestination() {
  return new Error("MEDIA_DOWNLOAD_FAILED:403 视频结果地址无效或非公网地址");
}

export function assertOfficialVideoUrl(value: string): void {
  if (value.startsWith(dataPrefix)) {
    const data = value.slice(dataPrefix.length);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 === 1 ||
        (data.endsWith("=") && data.length % 4 !== 0)) throw invalidDestination();
    return;
  }
  if (!URL.canParse(value)) throw invalidDestination();
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) throw invalidDestination();
  const hostname = url.hostname.replace(/^\[|\]$|\.$/g, "");
  if (isIP(hostname)) {
    if (!isPublicAddress(hostname)) throw invalidDestination();
  } else if (!hostname.includes(".") || /\.(localhost|internal|local|home\.arpa)$/.test(hostname)) {
    throw invalidDestination();
  }
}

// Validate the exact addresses the TLS socket may connect to. A separate DNS
// preflight followed by fetch() would resolve the same host a second time.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error || !addresses.length || addresses.some(entry => !isPublicAddress(entry.address))) {
      callback(error ?? invalidDestination(), []);
    } else if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  });
};

export async function downloadOfficialVideo(value: string, signal = AbortSignal.timeout(120_000)): Promise<Uint8Array> {
  signal.throwIfAborted();
  assertOfficialVideoUrl(value);
  if (value.startsWith(dataPrefix)) return Buffer.from(value.slice(dataPrefix.length), "base64");
  // Native https.get never follows Location, and receives no channel credentials.
  return new Promise<Uint8Array>((resolve, reject) => {
    const failed = () => reject(signal.aborted ? signal.reason : new Error("MEDIA_DOWNLOAD_FAILED:502 视频下载失败"));
    const request = get(value, { agent: false, signal, lookup: publicLookup, rejectUnauthorized: true }, response => {
      const status = response.statusCode ?? 502;
      if (status !== 200) {
        response.destroy();
        reject(new Error(`MEDIA_DOWNLOAD_FAILED:${status}`));
        return;
      }
      void buffer(response).then(resolve, failed);
    });
    request.on("error", failed);
  });
}
