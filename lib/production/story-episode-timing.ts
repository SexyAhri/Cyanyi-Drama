import { estimateSpeechDurationSeconds } from "@/lib/episodes/production-plan";
import type { StoryPackage } from "./story-package-contract";

type Episode = StoryPackage["firstEpisode"];
type Scene = Episode["scenes"][number];

export function episodeDurationTolerance(target: number) {
  return Math.max(15, target * 0.15);
}

// Preserve the paid scene designs. Only shorten an overlong draft if there is room
// for every line, allocating remaining time to action in proportion to its length.
export function fitEpisodeTiming(episode: Episode): Episode {
  const { scenes, targetDurationSeconds: target } = episode;
  const total = scenes.reduce((sum, s) => sum + s.durationSeconds, 0);
  if (total <= target + episodeDurationTolerance(target)) return episode;

  // Count spoken words here. Pauses and reactions share the remaining time.
  const minimum = scenes.map(scene => estimateSpeechDurationSeconds(
    scene.dialogue.map(d => d.line).join(" ").replace(/\p{P}/gu, " "),
  ));
  const reserved = minimum.reduce((sum, n) => sum + n, 0);
  if (reserved > target) return episode;
  const space = scenes.map((s, i) => Math.max(0, s.durationSeconds - minimum[i]));
  const available = space.reduce((sum, n) => sum + n, 0);
  let cumulative = 0;
  let allocated = 0;
  return {
    ...episode,
    scenes: scenes.map((scene, i) => {
      cumulative += space[i];
      // Round cumulative boundaries once so that the last one lands on the target.
      const boundary = Math.round((target - reserved) * cumulative / available);
      const duration = minimum[i] + boundary - allocated;
      allocated = boundary;
      return retimeScene(scene, duration);
    }),
  };
}

function retimeScene(scene: Scene, duration: number): Scene {
  const source = scene.durationSeconds;
  if (duration === source) return scene;
  const at = (second: number) => Math.round(second * duration * 1000 / source) / 1000;
  const range = <T extends { startSecond: number; endSecond: number }>(cue: T) =>
    ({ ...cue, startSecond: at(cue.startSecond), endSecond: at(cue.endSecond) });
  const design = scene.productionDesign;
  // Only edit the duration header and timeline labels outside the actual dialogue.
  const spoken: Array<[number, number]> = [];
  let cursor = 0;
  for (const { line } of scene.dialogue) {
    const start = scene.videoPrompt.indexOf(line, cursor);
    if (start < 0) return scene;
    cursor = start + line.length;
    spoken.push([start, cursor]);
  }
  const timecode = /(\d+(?:\.\d+)?)(?:(\s*(?:至|到|[-–—~]|to)\s*)(\d+(?:\.\d+)?))?(\s*(?:秒|seconds?\b|s\b))/giu;
  const videoPrompt = scene.videoPrompt.replace(timecode, (text, from, separator, to, unit, offset: number) => {
    if (spoken.some(([start, end]) => offset >= start && offset < end)) return text;
    if (!separator) return Number(from) === source && /(?:^|\n)\s*$/.test(scene.videoPrompt.slice(0, offset))
      ? duration + unit : text;
    return Number(to) <= source && Number(from) < Number(to) ? at(Number(from)) + separator + at(Number(to)) + unit : text;
  });
  return {
    ...scene, durationSeconds: duration, videoPrompt,
    productionDesign: design && {
      ...design,
      motionBeats: design.motionBeats.map(range),
      sfxCues: design.sfxCues.map(range),
      vfxCues: design.vfxCues.map(cue => ({ ...cue, atSecond: at(cue.atSecond) })),
    },
  };
}
