"use client";

import { ChevronDown, Monitor } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { palettes } from "./themes";

type Palette = (typeof palettes)[number]["id"];
const HomeTheme = createContext<{
  recommended: Palette;
  global: boolean;
  setGlobal: (global: boolean) => void;
} | null>(null);

// Older workspaces store a light/dark choice. Only opt the public pages into
// a uniform palette when a visitor explicitly chooses one in the new picker.
export function HomeSurface({ children, className, recommended, initialGlobal }: {
  children: ReactNode;
  className: string;
  recommended: Palette;
  initialGlobal: boolean;
}) {
  const [global, setGlobal] = useState(initialGlobal);
  return (
    <HomeTheme.Provider value={{ recommended, global, setGlobal }}>
      <main className={className} data-recommended={global ? undefined : recommended}>
        {children}
      </main>
    </HomeTheme.Provider>
  );
}

type ThemeOptions = {
  label: string;
  locale?: "en" | "zh-CN";
};

export function ThemeChoices({ label, locale = "zh-CN" }: ThemeOptions) {
  const { theme, setTheme } = useTheme();
  const home = useContext(HomeTheme);
  const itemClass = "min-h-10 gap-3 pl-3 data-checked:bg-accent/70 pointer-coarse:min-h-11";

  function select(value: string) {
    const global = value !== "recommended";
    if (home) {
      home.setGlobal(global);
      document.cookie = "cyanyi_home_theme=global; Path=/; SameSite=Lax; Max-Age=" + (global ? 31536000 : 0);
    }
    if (global) setTheme(value);
  }

  return (
    <DropdownMenuRadioGroup aria-label={label} value={home && !home.global ? "recommended" : theme} onValueChange={select}>
      {home && (
        <DropdownMenuRadioItem value="recommended" className={itemClass} closeOnClick>
          <span aria-hidden className="theme-swatch" data-palette={home.recommended} />
          页面推荐
        </DropdownMenuRadioItem>
      )}
      {palettes.map((palette) => (
        <DropdownMenuRadioItem
          key={palette.id}
          value={palette.id}
          closeOnClick
          className={itemClass}
        >
          <span aria-hidden className="theme-swatch" data-palette={palette.id} />
          {palette[locale]}
        </DropdownMenuRadioItem>
      ))}
      <DropdownMenuRadioItem className={itemClass} closeOnClick value="system">
        <Monitor />
        {locale === "en" ? "Use system" : "跟随系统"}
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
}

export function ThemeToggle({
  label,
  locale,
  showLabel = false,
}: ThemeOptions & { showLabel?: boolean }) {
  const home = useContext(HomeTheme);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={label}
            title={label}
            className={showLabel ? "h-9 gap-2 px-1.5 pointer-coarse:h-11" : undefined}
            size={showLabel ? "sm" : "icon-sm"}
            type="button"
            variant="ghost"
          />
        }
      >
        <span aria-hidden className="theme-swatch" data-palette={home && !home.global ? home.recommended : undefined} />
        {showLabel && (
          <>
            {locale === "en" ? "Theme" : "主题"}
            <ChevronDown className="hidden size-3.5 sm:block" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <ThemeChoices label={label} locale={locale} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
