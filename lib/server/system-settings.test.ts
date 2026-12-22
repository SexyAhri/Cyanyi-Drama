import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ upsert: vi.fn(), update: vi.fn(), findUnique: vi.fn() }));

vi.mock("./prisma", () => ({
  prisma: { systemSettings: mocks },
}));

import { getAdminSystemSettings, getEmailSmtpConfig, getEpayConfig, updateAdminSystemSettings } from "./system-settings";

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("administrator system settings view", () => {
  it("requires fresh credentials after SMTP or payment destination changes, including while disabled", async () => {
    mocks.upsert.mockResolvedValue({
      emailAuthEnabled: true, smtpHost: "smtp.example.org", smtpUsername: "sender", smtpSecure: true,
      smtpPort: 465, smtpPasswordEncrypted: "cipher", epayGatewayUrl: "https://pay.example.org",
      epayMerchantId: "m", epayMerchantKeyEncrypted: "cipher", epayMinimumAmount: 1, epayCreditRate: 1,
      linuxdoMinimumTrustLevel: 0, updatedAt: new Date(),
    });
    const input = await getAdminSystemSettings();
    for (const changed of [{ smtpHost: "new.example.org" }, { smtpUsername: "new" }, { smtpPort: 587 }, { smtpSecure: false }])
      await expect(updateAdminSystemSettings({ ...input, ...changed })).rejects.toThrow("SMTP_DESTINATION_CHANGED");
    for (const changed of [{ epayGatewayUrl: "https://other.example.org" }, { epayMerchantId: "new" }])
      await expect(updateAdminSystemSettings({ ...input, ...changed })).rejects.toThrow("EPAY_DESTINATION_CHANGED");
    expect(mocks.update).not.toHaveBeenCalled();
    await updateAdminSystemSettings(input);
    expect(mocks.update.mock.calls[0][0].data).not.toHaveProperty("smtpPasswordEncrypted");
    expect(mocks.update.mock.calls[0][0].data).not.toHaveProperty("epayMerchantKeyEncrypted");
  });

  it("does not mix environment credentials with other configured servers", async () => {
    vi.stubEnv("EMAIL_SMTP_PASSWORD", "environment-only");
    vi.stubEnv("EPAY_MERCHANT_KEY", "environment-only");
    mocks.findUnique.mockResolvedValue({ smtpHost: "different.invalid", smtpUsername: "user", smtpFrom: "u@example.org",
      smtpPort: 465, epayEnabled: true, epayGatewayUrl: "https://different.invalid", epayMerchantId: "other" });
    await expect(getEmailSmtpConfig()).rejects.toThrow("EMAIL_SERVICE_NOT_CONFIGURED");
    await expect(getEpayConfig()).rejects.toThrow("EPAY_NOT_CONFIGURED");
  });

  it("requires a clean HTTPS payment gateway in production", async () => {
    mocks.findUnique.mockResolvedValue(null);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EPAY_ENABLED", "true");
    vi.stubEnv("EPAY_MERCHANT_KEY", "environment-only");
    vi.stubEnv("EPAY_MERCHANT_ID", "m");
    for (const url of ["http://public.invalid/", "http://localhost/", "https://provider.invalid/?key=abc", "https://user:pwd@provider.invalid/"]) {
      vi.stubEnv("EPAY_GATEWAY_URL", url);
      await expect(getEpayConfig()).rejects.toThrow("HTTP_URL_REQUIRED");
    }
  });

  it("reports configured secrets without returning encrypted values", async () => {
    mocks.upsert.mockResolvedValue({
      registrationEnabled: true,
      emailAuthEnabled: true,
      emailVerificationEnabled: true,
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      smtpSecure: true,
      smtpUsername: "mailer",
      smtpFrom: "mailer@example.com",
      smtpPasswordEncrypted: "smtp-ciphertext",
      githubEnabled: true,
      githubClientId: "github-id",
      githubClientSecretEncrypted: "github-ciphertext",
      linuxdoEnabled: true,
      linuxdoClientId: "linuxdo-id",
      linuxdoClientSecretEncrypted: "linuxdo-ciphertext",
      linuxdoMinimumTrustLevel: 2,
      epayEnabled: true,
      epayGatewayUrl: "https://pay.example.com",
      epayMerchantId: "merchant-id",
      epayMerchantKeyEncrypted: "epay-ciphertext",
      epayMethods: ["alipay"],
      epayMinimumAmount: new Prisma.Decimal(1),
      epayCreditRate: new Prisma.Decimal(1),
    });

    const settings = await getAdminSystemSettings();

    expect(settings).toMatchObject({
      smtpPasswordConfigured: true,
      githubClientSecretConfigured: true,
      linuxdoClientSecretConfigured: true,
      epayMerchantKeyConfigured: true,
    });
    expect(JSON.stringify(settings)).not.toContain("ciphertext");
  });
});
