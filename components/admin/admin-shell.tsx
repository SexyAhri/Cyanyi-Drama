"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, CreditCard, Landmark, LibraryBig, Network, Settings2 } from "lucide-react";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { StudioAppHeader } from "@/features/studio/components/studio-app-header";
import { useStudioLocale } from "@/features/studio/hooks/use-studio-locale";
import type { StudioLocale } from "@/features/studio/types";
import type { AuthUser } from "@/lib/server/auth";

const navigationGroups = [
  {
    label: { "zh-CN": "模型服务", en: "Model services" },
    items: [
      { href: "/admin/models", label: { "zh-CN": "模型目录", en: "Model catalog" }, icon: LibraryBig },
      { href: "/admin/channels", label: { "zh-CN": "模型渠道", en: "Channels" }, icon: Network },
      { href: "/admin/usage", label: { "zh-CN": "用量记录", en: "Usage" }, icon: Activity },
    ],
  },
  {
    label: { "zh-CN": "资金管理", en: "Finance" },
    items: [
      { href: "/admin/billing", label: { "zh-CN": "计费与余额", en: "Billing & balances" }, icon: CreditCard },
      { href: "/admin/topups", label: { "zh-CN": "充值订单", en: "Top-up orders" }, icon: Landmark },
    ],
  },
  {
    label: { "zh-CN": "系统", en: "System" },
    items: [
      { href: "/admin/system", label: { "zh-CN": "系统设置", en: "System settings" }, icon: Settings2 },
    ],
  },
];

const navigationCopy = {
  "zh-CN": { navigation: "后台导航", open: "打开后台菜单", close: "关闭后台菜单", expand: "展开后台导航", collapse: "收起后台导航" },
  en: { navigation: "Admin navigation", open: "Open admin menu", close: "Close admin menu", expand: "Expand admin navigation", collapse: "Collapse admin navigation" },
};

type AdminShellProps = React.PropsWithChildren<{ user: AuthUser }>;

export function AdminShell(props: AdminShellProps) {
  return (
    <TooltipProvider>
      <SidebarProvider
        className="h-dvh min-h-0 flex-col overflow-hidden"
        style={{ "--sidebar-width": "15rem" } as React.CSSProperties}
      >
        <AdminWorkspace {...props} />
      </SidebarProvider>
    </TooltipProvider>
  );
}

function AdminWorkspace({ children, user }: AdminShellProps) {
  const { locale, toggleLocale } = useStudioLocale();
  const { open, isMobile, openMobile } = useSidebar();
  const pathname = usePathname();
  const current = navigationGroups.flatMap(group => group.items)
    .find(item => pathname === item.href || pathname.startsWith(item.href + "/"));

  return (
    <>
      <StudioAppHeader
        locale={locale}
        mobileMenu={
          <SidebarTrigger
            aria-expanded={openMobile}
            aria-label={navigationCopy[locale].open}
            className="md:hidden"
          />
        }
        onLocaleChange={toggleLocale}
        user={user}
      >
        {(isMobile || !open) && (
          <span className="min-w-0 flex-1 truncate text-center text-sm font-medium">
            {current?.label[locale]}
          </span>
        )}
      </StudioAppHeader>
      <div className="relative flex min-h-0 flex-1">
        <AdminSidebar activeHref={current?.href} locale={locale} />
        <SidebarInset aria-label={current?.label[locale]} className="min-h-0 min-w-0 overflow-hidden">
          {children}
        </SidebarInset>
      </div>
    </>
  );
}

function AdminSidebar({ activeHref, locale }: { activeHref?: string; locale: StudioLocale }) {
  const { isMobile, open, setOpenMobile } = useSidebar();
  const copy = navigationCopy[locale];
  const toggleLabel = isMobile ? copy.close : open ? copy.collapse : copy.expand;

  return (
    <Sidebar className="absolute h-full overflow-hidden border-sidebar-border/80" collapsible="icon">
      <SidebarContent className="overflow-x-hidden group-data-[collapsible=icon]:overflow-y-auto">
        <nav aria-label={copy.navigation} className="pt-1">
          {navigationGroups.map((group, index) => (
            <SidebarGroup key={group.label.en}>
              <div className="flex items-center justify-between">
                <SidebarGroupLabel className="group-data-[collapsible=icon]:hidden">
                  {group.label[locale]}
                </SidebarGroupLabel>
                {index === 0 && (
                  <SidebarTrigger
                    aria-expanded={isMobile || open}
                    aria-label={toggleLabel}
                    size="icon"
                    title={toggleLabel}
                  />
                )}
              </div>
              <SidebarMenu className="gap-1">
                {group.items.map(({ href, label, icon: Icon }) => (
                  <SidebarMenuItem key={href}>
                    <SidebarMenuButton
                      aria-current={activeHref === href ? "page" : undefined}
                      aria-label={label[locale]}
                      className="h-9 data-active:text-sidebar-primary"
                      isActive={activeHref === href}
                      onClick={() => { if (isMobile) setOpenMobile(false); }}
                      render={<Link href={href} />}
                      tooltip={label[locale]}
                    >
                      <Icon />
                      <span>{label[locale]}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>
    </Sidebar>
  );
}
