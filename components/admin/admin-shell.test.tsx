import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { AuthUser } from "@/lib/server/auth";
import { AdminPage } from "./admin-page";
import { AdminShell } from "./admin-shell";
import { SystemPage } from "./system-page";
import { TopupsPage } from "./topups-page";

const route = vi.hoisted(() => ({ pathname: "/admin/channels" }));
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({}),
}));

const user: AuthUser = {
  id: "demo-admin", anonymous: false, email: null, role: "ADMIN", displayName: "测试管理员",
};

describe("administration navigation", () => {
  it.each(["channels", "models", "usage", "topups", "billing", "system"])(
    "marks the active workspace and a single local destination for %s",
    page => {
      route.pathname = "/admin/" + page;
      const html = renderToStaticMarkup(<AdminShell user={user}>content</AdminShell>);
      const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";
      const sidebar = html.match(/<nav aria-label="后台导航"[\s\S]*?<\/nav>/)?.[0] ?? "";
      expect(header).toContain('href="/"');
      expect(header).toContain('href="/projects"');
      expect(header).toContain('href="/chat"');
      expect(header).toContain("测试管理员");
      expect(header).toMatch(/<a [^>]*aria-current="page"[^>]*>[\s\S]*管理后台/);
      expect(sidebar.match(/href="\/admin\//g)).toHaveLength(6);
      const activeLinks = sidebar.match(/<a [^>]*aria-current="page"[^>]*>/g);
      expect(activeLinks).toHaveLength(1);
      expect(activeLinks?.[0]).toContain(`href="${route.pathname}"`);
    },
  );

  it("keeps page actions while avoiding a second visible heading", () => {
    const html = renderToStaticMarkup(
      <AdminPage title="模型目录" actions={<button>添加模型</button>}>list</AdminPage>,
    );
    expect(html).toContain('aria-label="模型目录"');
    expect(html).toContain("添加模型");
    expect(html).not.toContain("<h1");
  });

  it("keeps refresh separate from search submission and save attached to settings", () => {
    const orders = renderToStaticMarkup(<TopupsPage />);
    const settings = renderToStaticMarkup(<SystemPage />);
    const refresh = orders.match(/<button [^>]*aria-label="刷新充值订单"[^>]*>/)?.[0];
    expect(refresh).toContain('type="button"');
    const save = settings.match(/<button [^>]*aria-label="保存设置"[^>]*>/)?.[0];
    expect(save).toContain('type="submit"');
    expect(save).toContain('form="agent-admin-settings-form"');
    expect(save).toContain("disabled");
  });
});
