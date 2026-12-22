import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getStudioCopy } from "../i18n";
import { StudioAppHeader } from "./studio-app-header";

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects",
  useRouter: () => ({}),
}));

function renderHeader(locale: "zh-CN" | "en", onOpenSettings?: () => void) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <StudioAppHeader
        locale={locale}
        onLocaleChange={vi.fn()}
        onOpenSettings={onOpenSettings}
        user={{ id: "admin", displayName: "Admin", email: null, anonymous: false, role: "ADMIN" }}
      />
    </TooltipProvider>,
  );
}

describe("StudioAppHeader", () => {
  it.each([["zh-CN", "个人设置"], ["en", "Personal settings"]] as const)(
    "adds the %s personal settings button before themes only when wired",
    (locale, label) => {
      const markup = renderHeader(locale, vi.fn());
      const settings = 'aria-label="' + label + '"';
      expect(markup).toContain(settings);
      expect(markup.indexOf(settings)).toBeLessThan(markup.indexOf('aria-label="' + getStudioCopy(locale).theme + '"'));
      expect(renderHeader(locale)).not.toContain(settings);
    },
  );
});
