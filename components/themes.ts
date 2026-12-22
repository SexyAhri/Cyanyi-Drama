// Keep next-themes' original IDs for saved preferences and the system setting.
export const palettes = [
  { id: "dark", "zh-CN": "绯红夜场", en: "Crimson Night", scheme: "dark" },
  { id: "blue", "zh-CN": "极光蓝紫", en: "Aurora", scheme: "dark" },
  { id: "jade", "zh-CN": "青瓷晨光", en: "Celadon", scheme: "light" },
  { id: "light", "zh-CN": "宣纸朱砂", en: "Vermilion Ink", scheme: "light" },
] as const;

export function themeScheme(theme: string | undefined) {
  return palettes.find(({ id }) => id === theme)?.scheme ?? "system";
}
