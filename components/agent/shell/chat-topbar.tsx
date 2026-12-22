"use client";

import { ChevronsUpDown, Languages, Settings } from "lucide-react";

import { AccountMenuButton } from "@/components/auth/account-menu";
import { ProductHeader } from "@/components/navigation/product-navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";

import { ShellAccountMenu } from "./shell-account-menu";

type ChatTopbarProps = Omit<React.ComponentProps<typeof ShellAccountMenu>, "trigger" | "align" | "side"> & {
  currentThreadTitle: string;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  topbarActions?: React.ReactNode;
};

export function ChatTopbar({
  currentThreadTitle,
  onOpenSearch,
  onOpenSettings,
  topbarActions,
  ...account
}: ChatTopbarProps) {
  const { copy, locale, onLocaleChange, user } = account;
  const { isMobile, openMobile } = useSidebar();

  return (
    <ProductHeader
      isAdmin={user?.role === "ADMIN"}
      locale={locale}
      mobileMenu={
        <SidebarTrigger
          aria-expanded={openMobile}
          aria-label={copy.recentChats}
          className="md:hidden"
          title={copy.recentChats}
        />
      }
    >
      <div className="flex min-w-0 flex-1 justify-center">
        <Button
          aria-haspopup="dialog"
          aria-label={currentThreadTitle === copy.searchChats ? copy.searchChats : `${copy.searchChats} · ${currentThreadTitle}`}
          className="min-w-0 max-w-full shrink gap-1 px-1.5 sm:max-w-80 sm:gap-2 sm:px-2.5"
          onClick={onOpenSearch}
          title={currentThreadTitle}
          variant="ghost"
        >
          <span className="truncate">{currentThreadTitle}</span>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </Button>
      </div>
      <div className="flex shrink-0 items-center sm:gap-1">
        {!isMobile && topbarActions}
        <Button
          aria-label={copy.openSettings}
          onClick={onOpenSettings}
          size="icon-sm"
          title={copy.openSettings}
          variant="ghost"
        >
          <Settings />
        </Button>
        <ThemeToggle label={copy.switchTheme} locale={locale} />
        <Button
          aria-label={copy.switchLanguage}
          className="hidden sm:inline-flex"
          onClick={() => onLocaleChange(locale === "en" ? "zh-CN" : "en")}
          size="icon"
          title={copy.switchLanguage}
          variant="ghost"
        >
          <Languages />
        </Button>
        <ShellAccountMenu
          {...account}
          trigger={
            <AccountMenuButton
              aria-label={copy.openAccountMenu}
              displayName={user?.name ?? copy.workspace}
              title={user?.name ?? copy.openAccountMenu}
            />
          }
        />
      </div>
    </ProductHeader>
  );
}
