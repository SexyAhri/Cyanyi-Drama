import { getCustomProjectArtStyleDescription, getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { PanelProductionDesign } from "./panel-production-design";

type Beat = PanelProductionDesign["motionBeats"][number];

type InitialPrompt = {
  durationSeconds: number;
  beats: readonly Beat[];
  locale: "zh" | "en";
  heading: (string | undefined)[];
  narrative?: string;
  effects?: string[];
};

// A split clause can lose its subject. Only restore a name directly attached
// to that exact action in the source, never infer ownership from speech order.
export function restoreActionSubject(action: string, names: string[], source: string) {
  if (!action || names.some(name => action.includes(name))) return action;
  const phrase = action.replace(/[。.!！?？]+$/u, "");
  if (phrase.length < 2) return action;
  const clauses = source.split(/[，,。.!?！？;；\n]/u).map(part => part.trim());
  const matches = names.flatMap(name =>
    [name, name + " ", name + "的"].filter(prefix => clauses.includes(prefix + phrase)));
  return matches.length === 1 ? matches[0] + action : action;
}

const range = /^\s*[\[【]?\d+(?:\.\d+)?\s*(?:秒|s)?\s*[-–—~～至到]\s*\d+(?:\.\d+)?\s*(?:秒|s\b)[\]】]?\s*[:：|｜]?\s*/gimu;
function prose(value: string) {
  return value.replace(range, "").replace(/\s*\n\s*/gu, " ").trim();
}

export function videoPromptHeading(
  style: string | null | undefined,
  location: string | null | undefined,
  locale: "zh" | "en",
) {
  const name = style && (getCustomProjectArtStyleDescription(style) || getProjectArtStyleLabel(style, locale));
  return [name, location].map(value => value?.trim().replace(/\s*\n\s*/gu, " "))
    .filter(Boolean).join(locale === "en" ? ", " : "，");
}

// Only condense the camera field. The original blocking and full directions
// remain in motionBeats and the action is never shortened to fit a character cap.
export function shortCamera(value: string) {
  const parts = prose(value).replace(/^(?:景别|镜头|camera)\s*[:：]\s*/iu, "")
    .split(/[，,。；;·\n]|\.(?:\s+|$)/u).map(item => item.trim()).filter(Boolean);
  const framing = parts.find(item => /(?:景|特写|镜头|微距|空镜|shot|close[- ]?up|over[- ]the[- ]shoulder)$/iu.test(item));
  const first = framing || parts[0] || "";
  const movement = parts.find(item => item !== first &&
    /(?:固定|机位|手持|轻跟|跟拍|推近|推进|拉远|推镜|拉镜|摇镜|移镜|横移|俯拍|仰拍|平视|焦点转移|移焦|变焦|景深|光|(?:track|zoom|pan|tilt|dolly)(?: up| down| in| out| left| right)?|focus|handheld|(?:static|locked[- ]off)(?: camera)?)$/iu.test(item));
  return [first, movement].filter(Boolean).join(" · ");
}

/** Format newly planned shots after duration allocation. A continuous
 * performance still has one interval. Never infer intermediate cut points. */
export function initialVideoPrompt(input: InitialPrompt) {
  const { durationSeconds } = input;
  const en = input.locale === "en";
  const comma = en ? ", " : "，";
  const sentence = (text: string) => /[。！？.!?]$/u.test(text) ? text : text + (en ? "." : "。");
  const time = (start: number, end: number) => start + "–" + end + (en ? "s " : "秒　");
  const beats = input.beats.map(beat => ({
    ...beat, action: prose(beat.action), camera: shortCamera(beat.camera),
  }));
  const valid = beats.every((beat, i) => beat.action && beat.startSecond === (beats[i - 1]?.endSecond ?? 0) &&
    beat.startSecond < beat.endSecond) && beats.at(-1)?.endSecond === durationSeconds;

  const groups: Beat[][] = [];
  for (const beat of beats) {
    if (!beat.action) continue;
    const last = groups.at(-1);
    const previous = last?.at(-1);
    if (previous && previous.action === beat.action && previous.camera === beat.camera) {
      previous.endSecond = beat.endSecond;
      continue;
    }
    // Keep source beats on separate rows whenever they fit. Only pack
    // rapid cues when there are too many rows for this shot.
    if (!last || (valid && (beats.length <= Math.min(4, Math.ceil(durationSeconds / 2)) ||
      (beat.startSecond - last[0].startSecond >= 2 && durationSeconds - beat.startSecond >= 2 &&
        groups.length < 4)))) groups.push([beat]);
    else last.push(beat);
  }
  const narrative = prose(input.narrative ?? "");
  const body = !valid && narrative ? (durationSeconds > 0 ? time(0, durationSeconds) : "") + narrative : groups.map(group => {
    const prefix = valid ? time(group[0].startSecond, group.at(-1)!.endSecond)
      : durationSeconds > 0 ? time(0, durationSeconds) : "";
    const cues = group.map(({ camera, action }, index) => {
      const lens = camera === group[index - 1]?.camera ? "" : camera;
      return sentence([lens, action].filter(Boolean).join(comma));
    });
    return prefix + cues.join(en ? " " : "");
  }).join("\n");
  const heading = input.heading.filter(value => value && !body.includes(value)).join(comma);
  return [heading, body, ...(input.effects ?? [])].filter(Boolean).join("\n");
}
