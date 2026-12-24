import type { z } from "zod";

import { productionScriptOrganizationSchema } from "@/lib/prompts/schemas";
import { resolveShotProps } from "@/lib/production/shot-asset-links";
import { splitApprovedScreenplayScenes } from "./approved-screenplay-parser";

type Organization = z.infer<typeof productionScriptOrganizationSchema>;
type Assets = Organization["assets"];
type SceneEntry = Organization["scenes"][number];
type Content = SceneEntry["scene"]["content"][number];
type Spoken = Exclude<Content, { type: "action" }>;
type Field = "action" | "camera" | "dialogue" | "sound" | "effects" | "characters" | "locations" | "props";

const sceneStart = /^(?:场次|场景|scene)\s*\d/iu;
const sceneHeading = /^(?:场次|场景|scene)\s*(\d+)\s*[｜|]\s*(?:(?:预计时长|时长|(?:estimated\s+)?duration)\s*[：:]\s*(\d+(?:\.\d+)?)\s*(?:秒|s(?:ec(?:onds?)?)?)\s*[｜|]\s*)?([^｜|]+)$/iu;
const none = /^(?:无|没有|none|n\/a)[。.!！]?$/iu;
const unresolvedHeading = /^(?:未指定场景|未指定时间|(?:unspecified|unknown)(?: location| time)?)$/iu;
const anonymousVoice = /^(?:旁白|画外音|narrator|narration|voice ?over)$/iu;
const innerVoice = /(?:内心独白|内心|独白|心声|inner monologue|voice ?over)$/iu;
const labelPattern = /^([^：:]+)[：:]\s*(.*)$/u;
const strongLabel = /^(\*\*|__)([^：:*_]+?)(?:[：:]\1|\1[：:])\s*(.*)$/u;
const strongLine = /^(\*\*|__)(.+)\1$/u;
const emptyAssets: Assets = { characters: [], locations: [], props: [] };

const labels = new Map<string, Field>([
  ["画面与动作", "action"], ["画面动作", "action"], ["动作", "action"],
  ["visual and action", "action"], ["visual/action", "action"], ["action", "action"],
  ["镜头表达", "camera"], ["镜头", "camera"], ["camera", "camera"],
  ["对白/旁白", "dialogue"], ["对白与旁白", "dialogue"], ["对白", "dialogue"],
  ["dialogue/narration", "dialogue"], ["dialogue", "dialogue"],
  ["声音与氛围", "sound"], ["声音/氛围", "sound"], ["声音", "sound"],
  ["sound and atmosphere", "sound"], ["sound", "sound"],
  ["特效", "effects"], ["视觉特效", "effects"], ["vfx", "effects"],
  ["角色", "characters"], ["人物", "characters"], ["characters", "characters"], ["cast", "characters"],
  ["场景", "locations"], ["地点", "locations"], ["locations", "locations"],
  ["道具", "props"], ["props", "props"],
]);
const metadata = new Set([
  "标题", "梗概", "正文", "改编正文", "成片规格", "核心剧情", "全局视听规则", "本集资产",
  "title", "synopsis", "adapted text", "finished runtime", "core story", "global audiovisual direction", "episode assets",
]);

export function compileStandardProductionScript(sourceText: string, knownAssets: Assets = emptyAssets): {
  units: { id: string; text: string }[];
  data: Organization;
} | null {
  const chunks = splitApprovedScreenplayScenes(sourceText);
  const firstLines = chunks[0]?.split(/\r?\n/u).map(line => line.trim()) ?? [];
  const firstHeading = firstLines.findIndex(line => sceneStart.test(headingText(line)));
  if (firstHeading < 0) return null;
  const declared = readPreamble(firstLines.slice(0, firstHeading));
  if (!declared) return null;

  const assets: Assets = { ...declared };
  const units = chunks.map((text, i) => ({ id: `U${String(i + 1).padStart(4, "0")}`, text }));
  const scenes: SceneEntry[] = [];
  for (const [index, unit] of units.entries()) {
    const lines = index === 0 ? firstLines.slice(firstHeading) : unit.text.split(/\r?\n/u).map(line => line.trim());
    const scene = parseScene(lines.filter(Boolean), index + 1, unit.id, declared, knownAssets);
    if (!scene) return null;
    scenes.push(scene);
    assets.characters = unique([...assets.characters, ...scene.scene.characters]);
    assets.locations = unique([...assets.locations, scene.scene.heading.location]);
    assets.props = unique([...assets.props, ...scene.props]);
  }
  const checked = productionScriptOrganizationSchema.safeParse({ assets, scenes });
  return checked.success ? { units, data: checked.data } : null;
}

function readPreamble(lines: string[]): Assets | null {
  const assets: Assets = { characters: [], locations: [], props: [] };
  for (const line of lines.filter(Boolean)) {
    const field = readLabel(line);
    if (!field) return null;
    const label = field.label.toLowerCase();
    const kind = labels.get(label);
    if (kind === "characters" || kind === "locations" || kind === "props") {
      assets[kind] = unique([...assets[kind], ...readNames(field.value)]);
    } else if (!metadata.has(label)) {
      return null;
    }
  }
  return assets;
}

function parseScene(lines: string[], number: number, endUnitId: string, declared: Assets, known: Assets): SceneEntry | null {
  const header = headingText(lines[0] ?? "").match(sceneHeading);
  if (!header || Number(header[1]) !== number) return null;
  const duration = header[2] === undefined ? undefined : Number(header[2]);
  if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0)) return null;
  const [interior, location, time, extra] = header[3].split(/\s*[·•]\s*|\s+-\s+/u).map(part => part.trim());
  const intExt = /^(?:INT|内景|内)$/iu.test(interior) ? "INT" : /^(?:EXT|外景|外)$/iu.test(interior) ? "EXT" : null;
  if (!intExt || !location || !time || extra !== undefined ||
    [location, time].some(value => none.test(value) || unresolvedHeading.test(value))) return null;

  const fields: Partial<Record<Field, string[]>> = {};
  let current: Field | undefined;
  for (const line of lines.slice(1)) {
    const field = readLabel(line);
    const label = field?.label.toLowerCase();
    const kind = label ? labels.get(label) : undefined;
    if (field && kind) {
      if (fields[kind] || (kind === "action" && fields.dialogue)) return null;
      current = kind;
      fields[kind] = field.value ? [field.value] : [];
    } else {
      if (!current || current === "characters" || current === "locations" || current === "props" ||
        sceneStart.test(headingText(line)) || (label && (current !== "dialogue" || metadata.has(label)))) return null;
      fields[current]?.push(line);
    }
  }

  const action = fields.action?.join("\n");
  if (!action || none.test(action) || !fields.dialogue?.length) return null;
  const sceneCharacters = readNames(fields.characters?.join("、") ?? "");
  const sceneProps = readNames(fields.props?.join("、") ?? "");
  const sceneLocations = readNames(fields.locations?.join("、") ?? "");
  if (sceneLocations.length && (sceneLocations.length !== 1 || sceneLocations[0] !== location)) return null;
  const declaredCharacters = unique([...sceneCharacters, ...declared.characters]);
  const nameCandidates = unique([...declaredCharacters, ...known.characters]);
  const spoken = parseSpoken(fields.dialogue, nameCandidates, declaredCharacters.length > 0);
  if (!spoken) return null;

  const camera = fields.camera?.join("\n");
  const sound = fields.sound?.join("\n");
  const effects = fields.effects?.join("\n");
  const visible = [action, camera, effects].filter(Boolean).join("\n");
  const description = [
    camera && !none.test(camera) && `镜头表达：${camera}`,
    sound && !none.test(sound) && `声音与氛围：${sound}`,
    effects && !none.test(effects) && `特效：${effects}`,
  ].filter(Boolean).join("\n");
  const propNames = unique([...sceneProps, ...declared.props, ...known.props]);
  return {
    endUnitId,
    summary: action.replace(/\s+/gu, " ").slice(0, 80),
    props: unique([...sceneProps, ...resolveShotProps({ names: propNames, sceneProps, text: visible.replaceAll(location, " ") })]),
    scene: {
      heading: { intExt, location, time },
      description,
      characters: unique([...sceneCharacters, ...spoken.flatMap(line => line.character ? [line.character] : []),
        ...nameCandidates.filter(name => hasMention(visible, name))]),
      content: [{ type: "action", text: action }, ...spoken],
    },
  };
}

function parseSpoken(lines: string[], candidates: string[], hasDeclaredCast: boolean): Spoken[] | null {
  if (lines.length === 1 && none.test(lines[0])) return [];
  const spoken: Spoken[] = [];
  for (const line of lines) {
    const pair = readLabel(line);
    if (!pair || !pair.value.trim()) return null;
    const speaker = pair.label.match(/^([^()（）]+?)(?:\s*[（(]([^()（）]+)[）)])?$/u);
    if (!speaker) return null;
    const name = speaker[1].trim();
    const parenthetical = speaker[2]?.trim() || null;
    const words = pair.value;
    if (!name) return null;
    if (anonymousVoice.test(name)) {
      spoken.push({ type: "voiceover", character: null, text: words });
    } else if (innerVoice.test(name) || (parenthetical && innerVoice.test(parenthetical))) {
      const character = name.replace(innerVoice, "").trim();
      if (!character || (hasDeclaredCast && !candidates.includes(character))) return null;
      spoken.push({ type: "voiceover", character, text: words });
    } else {
      if (hasDeclaredCast && !candidates.includes(name)) return null;
      spoken.push({ type: "dialogue", character: name, parenthetical, lines: words });
    }
  }
  const names = unique([...candidates, ...spoken.flatMap(line => line.character ? [line.character] : [])]);
  const speakerTags = [...names.map(escapeRegExp), "旁白", "画外音", "narrator", "narration", "voice ?over"];
  const anotherTurn = new RegExp(`(?:[。！？!?；;]|\\s)(?:\\s*)(?:${speakerTags.join("|")})(?:\\s*[（(][^()（）]+[）)])?\\s*[:：]`, "iu");
  const adjacentChineseTurn = /[。！？；;]\s*[\p{Script=Han}·]{1,12}(?:\s*[（(][^()（）]+[）)])?\s*[:：]/u;
  return spoken.some(line => {
    const text = line.type === "dialogue" ? line.lines : line.text;
    return anotherTurn.test(text) || adjacentChineseTurn.test(text);
  }) ? null : spoken;
}

function headingText(value: string) {
  const heading = value.replace(/^#{1,6}\s+/u, "");
  return heading.match(strongLine)?.[2] ?? heading;
}

function readLabel(line: string) {
  const bold = line.match(strongLabel);
  if (bold) return { label: bold[2].trim(), value: bold[3] };
  const wrapped = line.match(strongLine);
  const plain = (wrapped?.[2] ?? line).match(labelPattern);
  return plain ? { label: plain[1].trim(), value: plain[2] } : null;
}

function readNames(value: string) {
  return unique(value.split(/[、，,；;]/u).map(name => name.trim()).filter(name => name && !none.test(name)));
}

function hasMention(text: string, name: string) {
  const prefix = /^[\p{Script=Latin}\p{N}_]/u.test(name) ? "(?<![\\p{Script=Latin}\\p{N}_])" : "";
  const suffix = /[\p{Script=Latin}\p{N}_]$/u.test(name) ? "(?![\\p{Script=Latin}\\p{N}_])" : "";
  return new RegExp(`${prefix}${escapeRegExp(name)}${suffix}`, "iu").test(text);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function unique(values: string[]) {
  return [...new Set(values)];
}
