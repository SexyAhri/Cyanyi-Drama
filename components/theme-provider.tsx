"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

import { palettes } from "./themes";

const themes = palettes.map(({ id }) => id);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="dark"
      disableTransitionOnChange
      enableColorScheme={false}
      enableSystem
      themes={themes}
    >
      {children}
    </NextThemesProvider>
  );
}
