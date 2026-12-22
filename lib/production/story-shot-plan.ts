import { initialVideoPrompt, restoreActionSubject } from "./initial-video-prompt";
import type { StoryPackage } from "./story-package-contract";
import type { PanelProductionDesign } from "./panel-production-design";
import { canonicalSceneDialogue } from "./story-quality-contract";
import { getCustomProjectArtStyleDescription, getProjectArtStyleLabel } from "@/lib/projects/art-style";

type Scene = StoryPackage["firstEpisode"]["scenes"][number];
type Beat = PanelProductionDesign["motionBeats"][number];
type Turn = ReturnType<typeof canonicalSceneDialogue>[number];
type Unit = Beat & { turn?: Turn };
export type ShotRange = { minDurationSeconds: number; maxDurationSeconds: number; durationOptions?: number[] };

// A segment maps to one video request. Changes of framing stay within the location.
export function shotRange(limits: ShotRange): ShotRange {
  const ceiling = Math.max(1, Math.floor(limits.maxDurationSeconds));
  const minDurationSeconds = Math.min(ceiling, Math.max(1, Math.ceil(limits.minDurationSeconds)));
  const maxDurationSeconds = Math.max(minDurationSeconds, Math.min(15, ceiling));
  const durationOptions = limits.durationOptions?.filter(t => t >= minDurationSeconds && t <= maxDurationSeconds);
  return durationOptions?.length
    ? { minDurationSeconds: durationOptions[0], maxDurationSeconds: durationOptions.at(-1)!, durationOptions }
    : { minDurationSeconds, maxDurationSeconds };
}

export function speechSeconds(text: string) {
  const glyphs = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) ?? [];
  const words = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, " ").match(/[\p{L}\p{N}]+/gu) ?? [];
  return glyphs.length / 4.5 + words.length / 2.6;
}

// Keep short replies intact. If a speech is itself too long, retain every source character.
export function splitTurn<T extends { content: string }>(turn: T, capacity: number): T[] {
  if (speechSeconds(turn.content) <= capacity) return [turn];
  const fragments: T[] = [];
  let text = "";
  for (const part of turn.content.match(/[\p{Script=Han}]|[\p{Script=Latin}\p{N}]+|[\s\S]/gu) ?? []) {
    if (text && speechSeconds(text + part) > capacity) {
      const pause = Math.max(...Array.from(text.matchAll(/[，,。.!！？?；;：:…\s]/gu), match => match.index + 1));
      const cut = pause > text.length / 2 ? pause : text.length;
      fragments.push({ ...turn, content: text.slice(0, cut) });
      text = text.slice(cut);
    }
    text += part;
  }
  if (text) fragments.push({ ...turn, content: text });
  return fragments;
}

// Align turns to actions monotonically. An explicit cue beats a bystander's name.
function alignTurns(beats: Beat[], turns: Turn[]) {
  const dialogue = beats.map(() => [] as Turn[]);
  let first = 0;
  for (const [i, turn] of turns.entries()) {
    const next = turns[i + 1];
    const last = Math.min(beats.length - 1, Math.max(first, beats.length - (turns.length - i), i));
    let best = first, score = -Infinity;
    for (let j = first; j <= last; j++) {
      const action = beats[j].action;
      const at = action.indexOf(turn.speaker);
      const cue = at < 0 ? "" : action.slice(at).split(/[；。]/u)[0];
      const wording = turn.content.split(/\p{P}/u).some(s => s.length >= 3 && action.includes(s));
      const rank = (action.includes("第" + (i + 1) + "句") || wording ? 12 : 0) +
        (next?.speaker === turn.speaker && j > first && beats.slice(first, j).some(b => b.action.includes(turn.speaker)) ? -5 : 0) +
        (at < 0 ? 0 : at <= 2 ? 3 : 1) + (/说|问|答|开口|报出|催|回应|压价|作证|话|speaks?|asks?|says?|replies/i.test(cue) ? 4 : 0)
        - 2 * Math.abs(j - ((i + 0.5) * beats.length / turns.length - 0.5));
      if (rank > score) { score = rank; best = j; }
    }
    dialogue[best].push(turn);
    const shared = next && turns.length > beats.length && beats[best].action.split(/[；。]/u).slice(1)
      .some(part => part.includes(next.speaker) && /说|问|答|回应|接话|开口|反驳/.test(part));
    first = shared ? best : Math.min(beats.length - 1, best + 1);
  }
  return dialogue;
}

function sceneUnits(scene: Scene, maximum: number): Unit[] {
  const beats = scene.productionDesign?.motionBeats ?? scene.shotCues?.beats.map((beat, index, cues) => ({
    ...beat,
    startSecond: index * scene.durationSeconds / cues.length,
    endSecond: (index + 1) * scene.durationSeconds / cues.length,
  })) ?? [
    { startSecond: 0, endSecond: scene.durationSeconds, action: scene.action, camera: scene.camera },
  ];
  const turns = alignTurns(beats, canonicalSceneDialogue(scene));
  return beats.flatMap((beat, index) => {
    const lines = turns[index].flatMap(turn => splitTurn(turn, Math.max(1, maximum - 2)));
    const span = beat.endSecond - beat.startSecond;
    const count = Math.max(1, lines.length, Math.ceil(span / Math.min(7, maximum)));
    const clauses = beat.action.split(/(?<=；)/u);
    const phrases = clauses.length === count ? clauses : beat.action.match(/[^。！？；，,!?;\n]+[。！？；，,!?;\n]*/gu) ?? [beat.action];
    return Array.from({ length: count }, (_, i) => {
      const begin = Math.ceil(i * phrases.length / count);
      const end = Math.ceil((i + 1) * phrases.length / count);
      const hold = /\p{Script=Han}/u.test(beat.action) ? "保持当前构图，延续动作" : "Hold the framing as the movement continues";
      const action = phrases.slice(begin, end).join("").trim() || hold;
      return { startSecond: beat.startSecond + span * i / count, endSecond: beat.startSecond + span * (i + 1) / count,
        action, camera: beat.camera, turn: lines[i] };
    });
  });
}

type ShotUnit = Beat & { turn?: { content: string } };
type Segment<T extends ShotUnit = Unit> = { units: T[]; duration: number; wanted: number; reserve: number };

// Optimize cuts over adjacent units, rather than slicing at N-second timestamps.
// Prefer 2–4 camera beats, roughly 12s, and a two-second acting allowance.
function groupScene<T extends ShotUnit>(units: T[], range: ShotRange, strict = false): Segment<T>[] {
  const limit = range.maxDurationSeconds;
  const target = Math.min(limit, 12);
  const cost = [0];
  const previous: Segment<T>[] = [];
  for (let end = 1; end <= units.length; end++) {
    cost[end] = Infinity;
    for (let start = end - 1; start >= Math.max(0, end - 4); start--) {
      const group = units.slice(start, end);
      if (strict && group.length > 1 && group.at(-1)!.endSecond - group[0].startSecond > limit + 1e-6) break;
      const speech = group.reduce((n, u) => n + speechSeconds(u.turn?.content ?? ""), 0);
      const minimum = Math.max(range.minDurationSeconds, Math.ceil(speech - 1e-6), group.length);
      if (minimum > limit) break;
      const reserve = speech ? minimum + 2 : minimum;
      const wanted = group.at(-1)!.endSecond - group[0].startSecond;
      const ideal = Math.max(reserve, wanted);
      const loss = cost[start] + 5 + (group.length === 1 ? 4 : 0) +
        Math.pow((ideal - target) / 2, 2) + Math.pow(Math.max(0, ideal - limit), 2) * 2 +
        Math.pow(Math.max(0, reserve - wanted), 2) * 0.35;
      if (loss < cost[end]) {
        previous[end] = { units: group, duration: minimum, wanted, reserve };
        cost[end] = loss;
      }
    }
  }
  const groups: Segment<T>[] = [];
  for (let end = units.length; end > 0;) {
    const group = previous[end];
    groups.unshift(group);
    end -= group.units.length;
  }
  // Retiming can trade time between neighbouring shots, but never lose a scene's tail.
  if (!strict && units.length && units.at(-1)!.endSecond - units[0].startSecond > groups.length * limit)
    return groupScene(units, range, true);
  return groups;
}

export function groupShotUnits<T extends ShotUnit>(units: T[], limits: ShotRange, target: number) {
  const range = shotRange(limits);
  const groups = groupScene(units, range);
  allocate(groups, target, range);
  return groups;
}

function allocate<T extends ShotUnit>(groups: Segment<T>[], seconds: number, range: ShotRange) {
  // Preserve the episode budget when possible. Never trim speech to meet a target.
  const { maxDurationSeconds: maximum, durationOptions } = range;
  if (durationOptions) for (const group of groups) {
    group.duration = durationOptions.find(t => t >= group.duration) ?? maximum;
  }
  let spare = seconds - groups.reduce((sum, group) => sum + group.duration, 0);
  while (spare > 0) {
    let next: Segment<T> | undefined, priority = -Infinity, increase = 0;
    for (const g of groups) {
      if (g.duration >= maximum) continue;
      const step = durationOptions ? (durationOptions.find(t => t > g.duration) ?? maximum) - g.duration : 1;
      const value = (g.duration < g.reserve ? 1 : 0) + (g.duration < Math.min(g.units.length * 2, g.wanted) ? 2 : 0)
        + (g.wanted - g.duration) / Math.max(1, g.wanted) - Math.max(0, step - spare) * 5;
      if (value > priority) { next = g; priority = value; increase = step; }
    }
    if (!next) break;
    next.duration += increase;
    spare -= increase;
  }
}

function clean(value: string) {
  return value.replace(/第\s*[一二三四五六七八九十\d]+\s*句(?:台词)?|两人保持冻结起始姿势[；，]?/gu, "")
    .replace(/[，,；;\s。]+$/u, "").trim();
}

// Keep the complete stage directions in motionBeats, and only the visible cues
// in the editable prompt. Exact speech is supplied separately by the audio track.
function visibleAction(action: string, lines: Turn[]) {
  if (!lines.length) return action;
  return action.split("；").map(part => {
    for (const { speaker, content } of lines) {
      for (const phrase of content.split(/[。！？，]/u)) {
        if (phrase.length >= 3) part = part.replace("说" + phrase, "开口");
      }
      if (part.startsWith(speaker)) part = speaker + part.slice(speaker.length).replaceAll(speaker + "开口", "开口");
    }
    return part.replace(/(报出|反问|回答|答出|问出|说出|说明|回应|低声说|低声答|开口说|(?<=，)问)[^，。；]{3,}(?=，|$)/gu,
      (_, verb: string) => ({ 报出: "开口交代", 答出: "回答", 问出: "发问", 说出: "开口", 问: "发问" } as Record<string,string>)[verb] ?? verb);
  }).join("；");
}

function cameraBeats(units: Unit[], duration: number) {
  const result = units.map(({ action, camera }) => ({ action: clean(action), camera: clean(camera) }));
  const maximum = Math.max(1, Math.floor(duration / 2));
  while (result.length > maximum) {
    const tail = result.pop()!;
    result.at(-1)!.action += (/\p{Script=Han}/u.test(tail.action) ? "；" : " ") + tail.action;
  }
  while (result.length < Math.min(maximum, Math.max(2, Math.ceil(duration / 6)))) {
    const longest = result.reduce((a, b) => a.action.length >= b.action.length ? a : b);
    const parts = longest.action.split(/(?<=[；。]|[.!?;] )/u);
    if (parts.length < 2) break;
    const cut = Math.ceil(parts.length / 2);
    longest.action = clean(parts.slice(0, cut).join(""));
    result.splice(result.indexOf(longest) + 1, 0, { action: parts.slice(cut).join(""), camera: longest.camera });
  }
  return result.map((beat, i) => ({
    ...beat, startSecond: Math.round(i * duration / result.length), endSecond: Math.round((i + 1) * duration / result.length),
  }));
}

function localDesign(scene: Scene, segment: Segment, first: boolean, last: boolean, style: string) {
  const { units, duration } = segment;
  const design = scene.productionDesign;
  const from = units[0].startSecond, to = units.at(-1)!.endSecond;
  const time = (t: number) => Math.min(duration, Math.max(0, Math.round((t - from) * duration / (to - from))));
  const english = !/\p{Script=Han}/u.test(scene.action + scene.location);
  const sep = english ? ". " : "。";
  const lines: Turn[] = [];
  for (const { turn } of units) {
    if (!turn) continue;
    const previous = lines.at(-1);
    if (previous?.id === turn.id) previous.content += turn.content;
    else lines.push({ ...turn });
  }
  const motionBeats = cameraBeats(units, duration);
  const promptBeats = motionBeats.map(beat => ({
    ...beat,
    action: restoreActionSubject(visibleAction(beat.action, lines), scene.characters, scene.action),
    camera: beat.camera === scene.camera && beat.camera.length > 40
      ? beat.camera.split(/[，,；;。]/u)[0] : beat.camera,
  }));
  const sfx = design?.sfxCues.flatMap(cue => {
    if (cue.startSecond >= to || cue.endSecond <= from) return [];
    const startSecond = Math.min(duration - 1, time(cue.startSecond));
    return [{ ...cue, startSecond, endSecond: Math.max(startSecond + 1, time(cue.endSecond)) }];
  });
  const vfx = design?.vfxCues.filter(cue => cue.atSecond >= from && (cue.atSecond < to || last))
    .map(cue => ({ ...cue, atSecond: time(cue.atSecond) }));
  const opening = motionBeats[0];
  const start = first ? scene.continuity?.startState ?? design?.startState : undefined;
  const framing = opening.camera.split(/[，,；;。]/u)[0];
  const openingAction = visibleAction(opening.action, lines).split(/[；;。]|随后|然后|\bthen\b/iu)[0];
  const poses = openingAction.split("，");
  const firstPose = poses.slice(0, poses[0].length < 7 ? 2 : 1).join("，");
  const body = start?.body || (first && scene.shotCues?.opening) || (scene.characters.length === 1
    ? firstPose.replace(/^[他她]/u, scene.characters[0]) : firstPose);
  const styleName = getCustomProjectArtStyleDescription(style) || getProjectArtStyleLabel(style, english ? "en" : "zh");
  const heading = [styleName, scene.location].filter(Boolean).join(english ? ", " : "，");
  const photo = design?.photography;
  const stillFraming = framing.replace(/^(?:镜头)?(?:轻推至|缓推至|推近|下移至|切至|切到|切回|从)/u, "").replace(/(?:起幅|特写起|略推)$/u,
    ending => ending === "特写起" ? "特写" : "");
  const visual = [heading, stillFraming, clean(body), photo?.lighting && clean(photo.lighting.split(/[；;。]/u)[0])].filter(Boolean).join(sep);
  const characters = scene.characters.filter(name => scene.characters.length === 1 || lines.some(t => t.speaker === name) ||
    motionBeats.some(b => b.action.includes(name) || b.camera.includes(name)) ||
    promptBeats.some(b => b.action.includes(name)) || body.includes(name));
  // Legacy scenes without individual cues use their sole prop throughout.
  // In directed scenes carry a prop across shots only when it is actually on set.
  const props = scene.props.filter(name =>
    (scene.props.length === 1 && ((!design && !scene.shotCues) || scene.action.includes(name) ||
      scene.continuity?.startState.props.includes(name) || scene.shotCues?.opening.includes(name))) ||
    motionBeats.some(b => b.action.includes(name) || b.camera.includes(name)) || body.includes(name) || start?.props.includes(name));
  const slots = scene.imageReferenceSlots.filter(slot => slot.kind === "location" ? slot.name === scene.location :
    (slot.kind === "character" ? characters : props).includes(slot.name)).map((slot, i) => ({ ...slot, number: i + 1 }));
  return {
    duration, lines, motionBeats, characters, props, slots, sfx, vfx,
    camera: framing,
    description: motionBeats.map(b => b.action).join(sep),
    start: start ?? { body },
    end: last ? scene.continuity?.endState ?? { body: scene.endState } : { body: motionBeats.at(-1)!.action },
    imagePrompt: visual,
    videoPrompt: initialVideoPrompt({
      durationSeconds: duration, locale: english ? "en" : "zh",
      heading: [heading, photo?.lighting], beats: promptBeats,
    }),
  };
}

export function planStoryShots(story: StoryPackage, limits: ShotRange) {
  const range = shotRange(limits);
  const { scenes } = story.firstEpisode;
  const groups = scenes.map(scene => groupScene(sceneUnits(scene, range.maxDurationSeconds), range));
  const seconds = scenes.reduce((n, scene) => n + scene.durationSeconds, 0);
  allocate(groups.flat(), seconds, range);
  return groups.map((segments, i) => segments.map((segment, j) =>
    localDesign(scenes[i], segment, j === 0, j === segments.length - 1, story.format.artStyle)));
}
