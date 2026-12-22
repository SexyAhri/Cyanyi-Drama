import { providerBaseUrl } from "@/lib/providers/endpoint";
import { getAppSecret } from "./app-secret";

export function publicAppOrigin() {
  const normalized = providerBaseUrl(process.env.APP_BASE_URL ?? "");
  if (!normalized || new URL(normalized).origin !== normalized) return null;
  return normalized;
}

/** Check the runtime environment in both processes. Builds do not use live secrets. */
export function assertProductionEnvironment() {
  if (process.env.NODE_ENV !== "production") return;
  getAppSecret();
  if (!publicAppOrigin()?.startsWith("https://")) throw new Error("APP_BASE_URL_HTTPS_ORIGIN_REQUIRED");
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED?.trim() === "0") throw new Error("TLS_VERIFICATION_REQUIRED");
  const origins = process.env.PROVIDER_ALLOWED_ORIGINS?.trim();
  if (origins && origins.split(",").some(value => {
    const origin = providerBaseUrl(value);
    return !origin || new URL(origin).origin !== origin;
  })) throw new Error("PROVIDER_ALLOWED_ORIGINS_INVALID");
  if (process.env.POSTGRES_PASSWORD === "replace-with-openssl-rand-hex-32" ||
      process.env.DATABASE_URL?.includes(":replace-with-openssl-rand-hex-32@"))
    throw new Error("POSTGRES_PASSWORD_INSECURE");
}
