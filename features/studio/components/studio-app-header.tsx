"use client";

import { Languages, Settings } from "lucide-react";

import { AuthAccountMenu } from "@/components/auth/account-menu";
import { ProductHeader } from "@/components/navigation/product-navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AuthUser } from "@/lib/server/auth";

import { getStudioCopy } from "../i18n";
import type { StudioLocale } from "../types";

export function StudioAppHeader({
  children,
  locale,
  mobileMenu,
  onLocaleChange,
  onOpenSettings,
  user,
}: {
  children?: React.ReactNode;
  locale: StudioLocale;
  mobileMenu?: React.ReactNode;
  onLocaleChange: () => void;
  onOpenSettings?: () => void;
  user: AuthUser;
}) {
  const copy = getStudioCopy(locale);
  const personalSettings = locale === "en" ? "Personal settings" : "个人设置";

  return (
    <ProductHeader isAdmin={user.role === "ADMIN"} locale={locale} mobileMenu={mobileMenu}>
      {children}
      <div className="ml-auto flex items-center gap-1">
        {onOpenSettings && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={personalSettings}
                  aria-haspopup="dialog"
                  onClick={onOpenSettings}
                  size="icon"
                  type="button"
                  variant="ghost"
                />
              }
            >
              <Settings className="size-4" />
            </TooltipTrigger>
            <TooltipContent>{personalSettings}</TooltipContent>
          </Tooltip>
        )}
        <ThemeToggle label={copy.theme} locale={locale} />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                aria-label={copy.language}
                onClick={onLocaleChange}
                size="icon"
                type="button"
                variant="ghost"
              />
            }
          >
            <Languages className="size-4" />
          </TooltipTrigger>
          <TooltipContent>{copy.language}</TooltipContent>
        </Tooltip>
        <AuthAccountMenu locale={locale} user={user} />
      </div>
    </ProductHeader>
  );
}
