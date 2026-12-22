import { isIP } from "node:net";
import { publicAppOrigin } from "./production-environment";

const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const privateApi = /^\/api\/(?:admin|channels|models|auth|billing|settings|user|chat|asset-hub\/voice-design)(?:\/|$)/;
const management = /^\/api\/(?:admin|channels|models|auth|billing|settings)(?:\/|$)/;
const paymentNotification = "/api/billing/topup/notify";

export function clientIp(headers: Headers) {
  // The production reverse proxy must replace X-Real-IP, not append client input.
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp && isIP(realIp)) return realIp;
  if (process.env.NODE_ENV === "production") return "unknown";
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return forwarded && isIP(forwarded) ? forwarded : "unknown";
}

export function apiRequestPolicy(request: Request) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const production = process.env.NODE_ENV === "production";
  const write = !readMethods.has(request.method);
  const headers = request.headers;
  const privateResponse = write || privateApi.test(path);
  const origin = headers.get("origin");
  const site = headers.get("sec-fetch-site");
  const configured = publicAppOrigin();
  const host = headers.get("host")?.toLowerCase() ?? url.host;
  if (production && (!configured || host !== new URL(configured).host ||
      (headers.get("x-forwarded-proto") ?? url.protocol.slice(0, -1)) !== "https"))
    return { allowed: false, privateResponse: true };
  // Payment notifications authenticate with their own signature, not browser cookies.
  if (!write || path === paymentNotification) return { allowed: true, privateResponse };
  const sameOrigin = origin === configured && !!configured ||
    (!production && (origin === url.origin || origin === `${url.protocol}//${host}`));
  if ((site && site !== "same-origin" && site !== "none") || (origin !== null && !sameOrigin))
    return { allowed: false, privateResponse };
  const needsOrigin = management.test(path) || headers.has("cookie");
  if (needsOrigin && !sameOrigin) return { allowed: false, privateResponse };
  return { allowed: true, privateResponse };
}

export function requestBucket(path: string, method: string) {
  if (readMethods.has(method) || path === paymentNotification) return null;
  if (/^\/api\/(?:models|channels|admin)(?:\/|$)/.test(path))
    return { name: "management", limit: 60 };
  if (/^\/api\/auth\/(?:register|email-code|setup)\/?$/.test(path))
    return { name: "registration", limit: 15 };
  if (path === "/api/chat" || path === "/api/media/tasks" ||
      /\/(?:workflows|generate|analyze|voice-design|agent|retry|extract|synthesize)\/?$/.test(path))
    return { name: "generation", limit: 120 };
  return null;
}
