import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountSettingsPanel } from "./account-settings-panel";

describe("account settings panel", () => {
  it("follows the language selected for settings", () => {
    const html = renderToStaticMarkup(<AccountSettingsPanel formId="account" locale="en" onStatusChange={vi.fn()} />);
    expect(html).toContain("Account balance");
    expect(html).toContain("Loading top-up details");
    expect(html).not.toContain("账户余额");
  });

  it("does not report zero balance, empty orders or disabled top-up while loading", () => {
    const html = renderToStaticMarkup(<AccountSettingsPanel formId="account" onStatusChange={vi.fn()}
      user={{ id: "u", name: "user", email: "owner@example.test", role: "USER" }} />);
    expect(html).toContain("owner@example.test");
    expect(html).toContain("正在加载余额");
    expect(html).toContain("正在加载充值信息");
    expect(html).not.toContain("0.00");
    expect(html).not.toContain("暂无充值记录");
    expect(html).not.toContain("在线充值暂不可用");
  });
});
