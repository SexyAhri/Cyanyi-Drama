"use client";

import { Languages } from "lucide-react";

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
  user,
}: {
  children?: React.ReactNode;
  locale: StudioLocale;
  mobileMenu?: React.ReactNode;
  onLocaleChange: () => void;
  user: AuthUser;
}) {
  const copy = getStudioCopy(locale);

  return (
    <ProductHeader isAdmin={user.role === "ADMIN"} locale={locale} mobileMenu={mobileMenu}>
      {children}
      <div className="ml-auto flex items-center gap-1">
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
