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

const range = /^\s*[\[【]?\d+(?:\.\d+)?\s*(?:秒|s)?\s*[-–—~至]\s*\d+(?:\.\d+)?\s*(?:秒|s\b)[\]】]?\s*[:：|｜]?\s*/gimu;
function prose(value: string) {
  return value.replace(range, "").replace(/\s*\n\s*/gu, " ").trim();
}

/** Format only newly planned shots after split and duration allocation.
 * Keep authored beat boundaries and cues intact in the underlying design. */
export function initialVideoPrompt(input: InitialPrompt) {
  const { durationSeconds, locale } = input;
  const en = locale === "en";
  const comma = en ? ", " : "，";
  const sentence = (text: string) => /[。！？.!?]$/u.test(text) ? text : text + (en ? "." : "。");
  const beats = input.beats.map(beat => ({
    ...beat,
    action: prose(beat.action),
    camera: prose(beat.camera).replace(/[，,。.;；]+$/u, "")
      .replace(/^([^，,]{1,18}(?:景|特写|镜头|shot|close-up))[，,]\s*([^，,]{1,20})$/iu, "$1 · $2"),
  }));
  const timed = durationSeconds >= 6 && new Set(beats.map(beat => beat.action)).size >= 2 &&
    beats.every((beat, i) => beat.action && beat.startSecond === (beats[i - 1]?.endSecond ?? 0) &&
      beat.startSecond < beat.endSecond) && beats.at(-1)?.endSecond === durationSeconds;

  // Group rapid cues without inventing a new cut or moving a dramatic boundary.
  const groups: Beat[][] = [];
  for (const beat of beats) {
    const last = groups.at(-1);
    if (!last || (timed && beat.startSecond - last[0].startSecond >= 2 &&
      durationSeconds - beat.startSecond >= 2 && groups.length < 4)) groups.push([beat]);
    else last.push(beat);
  }
  const timeline = groups.length > 1;
  const narrative = prose(input.narrative ?? "");
  const body = !timeline && narrative ? narrative : groups.map(group => {
    const start = group[0].startSecond, end = group.at(-1)!.endSecond;
    const time = timeline ? start + "–" + end + (en ? "s " : "秒　") : "";
    const cues = group.map(({ camera, action }, index) => {
      const lens = camera === group[index - 1]?.camera ? "" : camera;
      return sentence([lens, action].filter(Boolean).join(comma));
    });
    return time + cues.join(en ? " " : "");
  }).join("\n");
  const heading = input.heading.filter(value => value && !body.includes(value)).join(comma);
  return [heading, body, ...(input.effects ?? [])].filter(Boolean).join("\n");
}
