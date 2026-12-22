import { isCredentialTransportAllowed } from "@/lib/providers/endpoint";

const methods = {
  "/api/auth/login": "POST",
  "/api/auth/register": "POST",
  "/api/auth/email-code": "POST",
  "/api/auth/setup": "POST",
  "/api/admin/settings": "PUT",
  "/api/channels": "PUT",
  "/api/models": "POST",
} as const;

// Resolve against the actual page origin. Never replay a password or a new
// channel key when a proxy issues a method-preserving redirect.
export function submitCredentials(path: keyof typeof methods, payload: unknown) {
  if (!Object.hasOwn(methods, path) || !isCredentialTransportAllowed(new URL(window.location.origin))) {
    throw new Error("请在本站安全页面提交凭据");
  }
  return fetch(new URL(path, window.location.origin), {
    method: methods[path],
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    body: JSON.stringify(payload),
  });
}
