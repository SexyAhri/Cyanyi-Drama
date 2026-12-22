import { applyProjectArtStyle } from "@/lib/projects/art-style";
import type { AssetStoryWorldLock, AssetVisualProfile } from "./visual-profile";

const composition = {
  character: "浅色纯背景，同一人物正面、侧面、背面全身三视图并排，发型、服装与比例一致，无文字。",
  location: "固定机位，无人空镜，前中后景和出入口清晰，无人影或倒影。",
  prop: "纯白背景，单件道具居中，完整呈现轮廓与材质，无手持、无其他物品。",
};

function candidateVisuals(description: string | null | undefined) {
  const text = description?.trim();
  if (!text || !/^(?:角色|场景|道具)名称：/m.test(text)) return text;
  // Older versions saved the entire dossier alongside the appearance.
  return text.split(/\r?\n/).flatMap((line) => {
    const visual = line.match(/^(?:视觉设定|视觉身份|形体与结构|造型与材质|色彩方案|参考图呈现|识别细节)：(.+)/);
    return visual ? [visual[1]] : [];
  }).join("。");
}

export function buildAssetGenerationPrompt(input: {
  artStyle?: string;
  kind: keyof typeof composition;
  name: string;
  description?: string | null;
  visualDescription?: string | null;
  visualProfile?: AssetVisualProfile;
  details?: Record<string, unknown>;
}) {
  const { visualProfile, details, kind } = input;
  const spec = visualProfile?.spec;
  const framing = composition[kind];
  const candidate = candidateVisuals(input.visualDescription);
  // Character and location candidates store the previous editable prompt as their description.
  if (!spec && candidate?.includes(framing))
    return applyProjectArtStyle(candidate, input.artStyle, "zh");

  const appearance = spec
    ? [
        spec.visualIdentity,
        spec.shapeAndStructure,
        spec.surfaceAndStyling,
        spec.colorPalette,
        ...spec.signatureDetails,
        spec.lightingAndPresentation,
        ...(visualProfile?.source === "manual" ? spec.consistencyRules : []),
      ]
    : [
        candidate,
        kind !== "character" && !details?.appearance ? input.description : undefined,
        details?.ageAndAppearance,
        details?.appearance,
        details?.material,
        details?.color,
        details?.signatureDetail,
      ];
  const traits: string[] = [];
  for (const value of appearance) {
    if (typeof value !== "string") continue;
    const text = value.trim().replace(/[。.]+$/, "");
    if (text && !traits.some((trait) => trait.includes(text))) traits.push(text);
  }
  if (!traits.length && input.description?.trim())
    traits.push(input.description.trim().replace(/[。.]+$/, ""));
  const name = input.name.trim();
  const description = traits.join("。");
  const subject = description.startsWith(name)
    ? description
    : [name, description].filter(Boolean).join("，");
  const prompt = [
    subject + "。",
    framing,
    visualProfile?.source === "manual" && spec?.negativePrompt.trim()
      ? `避免：${spec.negativePrompt.trim()}`
      : "",
  ].filter(Boolean).join("\n");
  return applyProjectArtStyle(prompt, input.artStyle, "zh");
}

export function getAssetEraPrompt(world: AssetStoryWorldLock): string {
  return {
    premodern_cultivation: "古代东方修炼世界",
    premodern: "前现代风貌",
    contemporary: "当代风貌",
    custom: world.customDirective?.trim() ?? "",
    unspecified: "",
  }[world.setting];
}

/** The editor owns the composition. Keep edits intact when submitting the image. */
export function prepareAssetImagePrompt(
  prompt: string,
  artStyle: string | null | undefined,
  world: AssetStoryWorldLock,
) {
  const era = getAssetEraPrompt(world);
  const text = era && !prompt.includes(era) ? `${prompt.trim()}\n${era}` : prompt;
  return applyProjectArtStyle(text, artStyle, "zh");
}
