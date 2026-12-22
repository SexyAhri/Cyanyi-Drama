import { initialVideoPrompt, restoreActionSubject, videoPromptHeading } from "./initial-video-prompt";
import type { StoryPackage } from "./story-package-contract";
import type { PanelProductionDesign } from "./panel-production-design";
import { actionPhrases, separateDirection, visibleCues, type ShotCue } from "./story-direction";
import { canonicalSceneDialogue } from "./story-quality-contract";
import { resolveShotProps } from "./shot-asset-links";
import { buildSceneReferenceSlots } from "./story-scene-references";

type Scene = StoryPackage["firstEpisode"]["scenes"][number];
type Beat = PanelProductionDesign["motionBeats"][number];
type Turn = ReturnType<typeof canonicalSceneDialogue>[number];
type Unit = Beat & { turn?: Turn; cutBefore?: boolean };
export type ShotRange = { minDurationSeconds: number; maxDurationSeconds: number; durationOptions?: number[] };

// A segment maps to one video request. Changes of framing stay within the location.
export function shotRange(limits: ShotRange): ShotRange {
  const ceiling = Math.max(1, Math.floor(limits.maxDurationSeconds));
  const minDurationSeconds = Math.min(ceiling, Math.max(1, Math.ceil(limits.minDurationSeconds)));
  const maxDurationSeconds = Math.max(minDurationSeconds, Math.min(15, ceiling));
  const durationOptions = [...new Set(limits.durationOptions?.filter(t =>
    Number.isInteger(t) && t >= minDurationSeconds && t <= maxDurationSeconds))].sort((a, b) => a - b);
  return durationOptions.length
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
function alignTurns(beats: ShotCue[], turns: Turn[]) {
  const dialogue = beats.map(() => [] as Turn[]);
  let first = 0;
  for (const [i, turn] of turns.entries()) {
    const next = turns[i + 1];
    const anchor = beats.findIndex((b, j) => j >= first && b.lineNumber === i + 1);
    if (anchor >= 0) {
      dialogue[anchor].push(turn);
      first = Math.min(beats.length - 1, anchor + 1);
      continue;
    }
    const following = beats.findIndex((b, j) => j >= first && b.lineNumber && b.lineNumber > i + 1 && b.lineNumber <= turns.length);
    const last = Math.min(following < 0 ? beats.length - 1 : Math.max(first, following - 1),
      Math.max(first, beats.length - (turns.length - i), i));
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

// A cue can describe a continuous gesture and its result. A comma inside
// the gesture is not a cut. Dialogue remains attached to the original cue.
function sceneUnits(scene: Scene, maximum: number) {
  const timed = scene.productionDesign?.motionBeats;
  const written = scene.shotCues;
  const cues = timed ?? written?.beats ?? [{ action: scene.action, camera: scene.camera }];
  const beats = visibleCues(cues, scene.action, scene.camera);
  if (!beats.length) throw new Error(/\p{Script=Han}/u.test(scene.location + scene.action)
    ? `第 ${scene.sceneNumber} 场只有摄影说明，请在剧本中补充可见动作或环境变化。`
    : `Scene ${scene.sceneNumber} needs visible action or an environmental change beyond camera directions.`);
  const turns = alignTurns(beats, canonicalSceneDialogue(scene));
  const units: Unit[] = [];
  const legacy = !!timed || !written;
  const seconds = legacy ? scene.durationSeconds : Math.min(scene.durationSeconds,
    scenePerformanceCapacity(beats, scene.dialogue));
  const cuesWithLines = beats.map((beat, index) => {
    const lines = turns[index].flatMap(turn => splitTurn(turn, Math.max(1, maximum - 2)));
    const phrases = actionPhrases(beat.action);
    const span = (beat.endSecond ?? scene.durationSeconds) - (beat.startSecond ?? 0);
    const count = Math.max(1, lines.length, legacy ? Math.ceil(span / maximum) : Math.ceil(phrases.length / 2));
    return { beat, lines, phrases, span, count };
  });
  if (!legacy) {
    // A single directed beat can describe both a gesture and its result.
    // Split it only if the scene needs more independently timed actions.
    const required = Math.ceil(seconds / Math.min(6, maximum));
    const extra = required - cuesWithLines.reduce((n, cue) => n + cue.count, 0);
    if (extra > 0) {
      const choices = cuesWithLines.flatMap(cue => cue.phrases.slice(cue.count).map((_, i) => ({
        cue, weight: cue.phrases.length / (cue.count + i),
      }))).sort((a, b) => b.weight - a.weight);
      for (const { cue } of choices.slice(0, extra)) cue.count++;
    }
  }
  let elapsed = 0;
  for (const { beat, lines, phrases, span, count } of cuesWithLines) {
    const weights = Array.from({ length: count }, (_, i) =>
      Math.max(3, speechSeconds(lines[i]?.content ?? "") + 2));
    const total = weights.reduce((sum, n) => sum + n, 0);
    for (const [i, weight] of weights.entries()) {
      const turn = lines[i];
      const start = Math.ceil(i * phrases.length / count);
      const end = Math.ceil((i + 1) * phrases.length / count);
      const continuation = turn && !/^(?:旁白|画外音|narrator)$/iu.test(turn.speaker)
        ? turn.speaker + (/\p{Script=Han}/u.test(scene.action) ? "接着说话" : " continues speaking")
        : beat.action;
      const action = count === 1 ? beat.action : phrases.slice(start, end).join("；").replace(/([。！？])；/gu, "$1") || continuation;
      const duration = legacy ? span * weight / total : weight;
      units.push({
        action, camera: beat.camera, turn, cutBefore: i === 0 && beat.cutBefore,
        startSecond: elapsed, endSecond: elapsed + duration,
      });
      elapsed += duration;
    }
  }
  for (const unit of units) {
    unit.startSecond = unit.startSecond * seconds / elapsed;
    unit.endSecond = unit.endSecond * seconds / elapsed;
  }
  return { units, seconds };
}

// A generous upper bound, not a required shot count. Count actual changes,
// not camera notes, repeated poses, or a duration claimed by the writer.
export function scenePerformanceCapacity(beats: ShotCue[], dialogue: Scene["dialogue"]) {
  const actions = new Set(beats.flatMap(beat => actionPhrases(beat.action)).map(clean).filter(Boolean));
  const speech = dialogue.reduce((sum, line) => sum + speechSeconds(line.line), 0);
  return actions.size * 6 + Math.ceil(speech);
}

type ShotUnit = Beat & { turn?: { content: string }; cutBefore?: boolean };
const beatMinimum = (unit: ShotUnit) => Math.max(1, Math.ceil(speechSeconds(unit.turn?.content ?? "") - 1e-6));
type Segment<T extends ShotUnit = Unit> = { units: T[]; duration: number; wanted: number; reserve: number };

// Prefer 2–4 beats, but a long fixed-duration clip may need more to respect
// an episode's timing without breaking the scene or discarding any action.
const groupLimit = (range: ShotRange) => Math.max(4, Math.ceil(range.maxDurationSeconds / 2));

// A lone turn can justify two shorter shots. Consecutive cut marks often
// describe a detail and the reaction to it, so keep them as timing hints.
function cutsEndingAt<T extends ShotUnit>(units: T[], end: number, range: ShotRange, preferred: number) {
  const limit = range.maxDurationSeconds;
  const cutCost = 12;
  // An isolated turn can carry the cost of an extra cut and two 6s performances.
  const turnCredit = cutCost + 2 * Math.max(0, preferred - 6) ** 2;
  const cuts: { start: number; segment: Segment<T>; loss: number }[] = [];
  for (let start = end - 1; start >= Math.max(0, end - groupLimit(range)); start--) {
    const wanted = units[end - 1].endSecond - units[start].startSecond;
    const group = units.slice(start, end);
    const speech = group.reduce((n, u) => n + speechSeconds(u.turn?.content ?? ""), 0);
    const minimum = Math.max(range.minDurationSeconds, group.reduce((sum, unit) => sum + beatMinimum(unit), 0));
    if (minimum > limit) break;
    const reserve = Math.min(limit, Math.max(minimum, Math.ceil(speech) + (speech ? 2 : 0)));
    const adjacent = (start > 1 && units[start - 1].cutBefore) || units[start + 1]?.cutBefore;
    const turn = start > 0 && units[start].cutBefore ? (adjacent ? 4 : turnCredit) : 0;
    const loss = cutCost + (group.length === 1 ? 8 : 0) + 4 * Math.max(0, group.length - 4) ** 2 - turn;
    cuts.push({ start, segment: { units: group, duration: minimum, wanted, reserve }, loss });
  }
  return cuts;
}

type ScenePlan<T extends ShotUnit> = { units: T[]; seconds: number };

// On a 6/10s model, rounding each video independently can miss an exact
// episode fit. Keep the best path for each reachable total across scene cuts.
function discreteGroups<T extends ShotUnit>(plans: ScenePlan<T>[], range: ShotRange, options: number[]) {
  type Path = { cost: number; step?: { prior: Path; scene: number; segment: Segment<T> } };
  let paths = new Map<number, Path>([[0, { cost: 0 }]]);
  const target = plans.reduce((sum, plan) => sum + plan.seconds, 0);
  let remaining = plans.reduce((sum, plan) => sum + plan.units.length, 0);
  let reserved = plans.reduce((sum, plan) => sum + plan.units.reduce((n, unit) => n + beatMinimum(unit), 0), 0);
  const preferred = Math.min(10, range.maxDurationSeconds);
  let sceneEnd = 0;
  for (const [scene, { units, seconds: sceneSeconds }] of plans.entries()) {
    sceneEnd += sceneSeconds;
    const rows = [paths];
    for (let end = 1; end <= units.length; end++) {
      const next = new Map<number, Path>();
      for (const { start, segment, loss } of cutsEndingAt(units, end, range, preferred)) {
        // Don't stretch a single silent detail to fill a normal dialogue slot.
        const timingWeight = segment.units.length === 1 && !segment.units[0].turn ? 2 : 0.25;
        for (const duration of options) {
          if (duration < segment.duration) continue;
          const penalty = loss + (duration - preferred) ** 2 + timingWeight * (duration - segment.wanted) ** 2 +
            2 * Math.max(0, segment.reserve - duration) ** 2;
          for (const [seconds, prior] of rows[start]) {
            const total = seconds + duration;
            const cost = prior.cost + penalty + (end === units.length ? (total - sceneEnd) ** 2 : 0);
            if (cost >= (next.get(total)?.cost ?? Infinity)) continue;
            next.set(total, { cost, step: { prior, scene, segment: { ...segment, duration } } });
          }
        }
      }
      // At a given cut, every path has the same remaining choices. When even
      // the longest (or shortest) suffix misses the target, only the closest
      // path on that side can still win. This bounds memory on long scripts.
      remaining--;
      reserved -= beatMinimum(units[end - 1]);
      const minimum = Math.max(reserved, Math.ceil(remaining / groupLimit(range)) * range.minDurationSeconds);
      const maximum = remaining * range.maxDurationSeconds;
      let shortestOver = Infinity, longestUnder = -Infinity;
      for (const seconds of next.keys()) {
        if (seconds + minimum >= target) shortestOver = Math.min(shortestOver, seconds);
        if (seconds + maximum <= target) longestUnder = Math.max(longestUnder, seconds);
      }
      for (const seconds of next.keys()) if (seconds > shortestOver || seconds < longestUnder) next.delete(seconds);
      rows.push(next);
      if (end >= groupLimit(range)) rows[end - groupLimit(range)] = new Map();
    }
    paths = rows.at(-1)!;
  }
  const groups = plans.map(() => [] as Segment<T>[]);
  const [, best] = [...paths].sort(([a, x], [b, y]) =>
    Math.abs(a - target) - Math.abs(b - target) || x.cost - y.cost)[0];
  for (let step = best.step; step; step = step.prior.step) groups[step.scene].push(step.segment);
  return groups.map(group => group.reverse());
}

function planSegments<T extends ShotUnit>(plans: ScenePlan<T>[], range: ShotRange) {
  const { durationOptions, minDurationSeconds, maxDurationSeconds } = range;
  const choices = durationOptions ?? Array.from({ length: maxDurationSeconds - minDurationSeconds + 1 },
    (_, i) => minDurationSeconds + i);
  // Preserve each scene's budget when possible. Only trade seconds between
  // scenes if speech or the model's supported durations prevent an exact fit.
  const groups = plans.map(plan => discreteGroups([plan], range, choices)[0]);
  if (plans.length <= 1 || groups.every((group, i) =>
    group.reduce((sum, segment) => sum + segment.duration, 0) === plans[i].seconds)) return groups;
  return discreteGroups(plans, range, choices);
}

export function groupShotUnits<T extends ShotUnit>(units: T[], limits: ShotRange, target: number) {
  return planSegments([{ units, seconds: target }], shotRange(limits))[0];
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

// Keep the relative performance timing, reserving each line's own speech
// interval before distributing the remaining time to gestures and reactions.
export function timeMotionBeats(units: ShotUnit[], duration: number) {
  const first = units[0].startSecond;
  const span = units.at(-1)!.endSecond - first;
  const minimum = units.map(beatMinimum);
  let remaining = minimum.reduce((sum, seconds) => sum + seconds, 0);
  let cursor = 0;
  return units.map(({ action, camera, endSecond }, index) => {
    remaining -= minimum[index];
    const startSecond = cursor;
    const boundary = Math.round((endSecond - first) / span * duration);
    cursor = Math.min(duration - remaining, Math.max(cursor + minimum[index], boundary));
    return { action, camera, startSecond, endSecond: cursor };
  });
}

function localDesign(scene: Scene, segment: Segment, first: boolean, last: boolean, style: string, propNames: string[]) {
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
  const motionBeats = timeMotionBeats(units, duration).map(beat => ({
    ...beat, action: clean(beat.action), camera: clean(beat.camera),
  }));
  const promptBeats = motionBeats.map(beat => ({
    ...beat,
    action: restoreActionSubject(visibleAction(beat.action, lines), scene.characters, scene.action),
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
  const body = separateDirection(start?.body || (first && scene.shotCues?.opening) || "").action || (scene.characters.length === 1
    ? firstPose.replace(/^[他她]/u, scene.characters[0]) : firstPose);
  const heading = videoPromptHeading(style, scene.location, english ? "en" : "zh");
  const photo = design?.photography;
  const stillFraming = framing.replace(/^(?:镜头)?(?:轻推至|缓推至|推近|下移至|切至|切到|切回|从)/u, "").replace(/(?:起幅|特写起|略推)$/u,
    ending => ending === "特写起" ? "特写" : "");
  const visual = [heading, stillFraming, clean(body), photo?.lighting && clean(photo.lighting.split(/[；;。]/u)[0])].filter(Boolean).join(sep);
  const characters = scene.characters.filter(name => scene.characters.length === 1 || lines.some(t => t.speaker === name) ||
    motionBeats.some(b => b.action.includes(name) || b.camera.includes(name)) ||
    promptBeats.some(b => b.action.includes(name)) || body.includes(name));
  const props = resolveShotProps({
    names: propNames, sceneProps: scene.props,
    // Legacy scenes without individual cues use their sole prop throughout.
    explicit: scene.props.length === 1 && !design && !scene.shotCues ? scene.props : [],
    text: [body, start?.hands, start?.props, ...promptBeats.flatMap(b => [b.action, b.camera])]
      .join("\n").replaceAll(scene.location, " "),
  });
  const slots = buildSceneReferenceSlots({ characters, props, location: scene.location })
    .filter(slot => slot.kind === "prop" || scene.imageReferenceSlots.some(s => s.kind === slot.kind && s.name === slot.name))
    .map((slot, i) => ({ ...slot, number: i + 1 }));
  return {
    duration, lines, motionBeats, characters, props, slots, sfx, vfx,
    camera: framing,
    description: motionBeats.map(b => b.action).join(sep),
    start: { ...start, body },
    end: last ? scene.continuity?.endState ?? { body: separateDirection(scene.endState).action || motionBeats.at(-1)!.action } : { body: motionBeats.at(-1)!.action },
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
  const propNames = story.props.map(prop => prop.name);
  const plans = scenes.map(scene => sceneUnits(scene, range.maxDurationSeconds));
  const groups = planSegments(plans, range);
  return groups.map((segments, i) => segments.map((segment, j) =>
    localDesign(scenes[i], segment, j === 0, j === segments.length - 1, story.format.artStyle, propNames)));
}
