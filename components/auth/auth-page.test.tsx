import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { createProjectHref } from "@/lib/projects/creation-intent";
import type { PublicAuthConfig } from "@/lib/server/auth-config";
import { AuthPage } from "./auth-page";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("./auth-page.module.css", () => ({ default: {} }));

const preset = "cyberpunk-sci-fi";
const nextPath = createProjectHref(preset);
const provider = { enabled: true, clientId: "studio-test" };
const disabled = { enabled: false, clientId: null };

function render(settings: Partial<PublicAuthConfig>, oauthError?: string) {
  return renderToStaticMarkup(
    <AuthPage
      authConfig={{
        emailAuthEnabled: true, registrationEnabled: true, emailVerificationEnabled: false,
        github: disabled, linuxdo: disabled, ...settings,
      }}
      hasAnonymousSession
      creationIntent={{ artStyle: preset }}
      initialMode="register"
      nextPath={nextPath}
      oauthError={oauthError}
    />,
  );
}

describe("login and registration entry", () => {
  it.each([true, false])("never uses native GET for credentials before hydration, registration %s", registrationEnabled => {
    const page = render({ registrationEnabled });
    expect(page).toMatch(/<form[^>]*method="post"/);
    expect(page).toContain(`action="/api/auth/${registrationEnabled ? "register" : "login"}"`);
    expect(page.match(/<button[^>]*type="submit"[^>]*>/)?.[0]).toContain("disabled");
  });

  it("shows the chosen preset, account migration and enabled verification fields", () => {
    const page = render({ emailVerificationEnabled: true });
    expect(page).toContain("赛博科幻");
    expect(page).toContain("注册后会保留");
    expect(page).toContain('id="verification-code"');
    expect(page).toContain('id="confirm-password"');
    expect(page).toContain("注册后填写项目信息");
    expect(page).not.toContain("其他登录方式");
  });

  it("falls back to sign-in for a registration link when registration closes", () => {
    const page = render({ registrationEnabled: false, emailVerificationEnabled: true });
    expect(page).toContain("登录后填写项目信息");
    expect(page).not.toContain('id="verification-code"');
    expect(page).not.toContain('id="confirm-password"');
    expect(page).not.toContain("注册后会保留");
  });

  it("preserves the return path in enabled provider links with email disabled", () => {
    const page = render({ emailAuthEnabled: false, github: provider, linuxdo: provider }, "state_invalid");
    expect(page).not.toContain("<form");
    expect(page).not.toContain("账号操作");
    expect(page).toContain("登录请求已过期");
    for (const id of ["github", "linuxdo"]) {
      expect(page).toContain(`href="/api/auth/oauth/${id}/start?next=${encodeURIComponent(nextPath)}"`);
    }
  });

  it("omits disabled providers and the verification field when email alone is enough", () => {
    const page = render({ github: provider });
    expect(page).toContain("使用 GitHub 继续");
    expect(page).not.toContain("LinuxDO");
    expect(page).not.toContain("发送验证码");
    expect(page).toContain("其他登录方式");
  });
});
