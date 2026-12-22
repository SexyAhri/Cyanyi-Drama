import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ThemeProvider } from "./theme-provider";
import { themeScheme } from "./themes";

// Run the provider's real pre-hydration script before any React effects.
function initialClass(stored: string | null, prefersDark: boolean) {
  const html = renderToStaticMarkup(<ThemeProvider><main /></ThemeProvider>);
  const script = html.match(/<script[^>]*>([\s\S]+?)<\/script>/)?.[1];
  if (!script) throw new Error("Missing theme bootstrap");
  const classes = new Set(["dark", "h-full"]);
  const classList = {
    add: (name: string) => classes.add(name),
    remove: (...names: string[]) => names.forEach(name => classes.delete(name)),
  };
  runInNewContext(script, {
    document: { documentElement: { classList } },
    localStorage: { getItem: (key: string) => key === "theme" ? stored : null },
    window: { matchMedia: () => ({ matches: prefersDark }) },
  });
  return classes;
}

describe("studio theme before hydration", () => {
  it("starts in Crimson Night even on a light desktop", () => {
    expect(initialClass(null, false)).toEqual(new Set(["h-full", "dark"]));
  });

  it.each([
    ["dark", "dark"],
    ["blue", "dark"],
    ["jade", "light"],
    ["light", "light"],
  ])("restores %s and uses the matching toast scheme", (id, scheme) => {
    expect(initialClass(id, scheme === "light")).toEqual(new Set(["h-full", id]));
    expect(themeScheme(id)).toBe(scheme);
  });

  it("uses the OS setting only when requested", () => {
    expect(initialClass("system", false)).toEqual(new Set(["h-full", "light"]));
    expect(initialClass("system", true)).toEqual(new Set(["h-full", "dark"]));
    expect(themeScheme("system")).toBe("system");
  });
});
