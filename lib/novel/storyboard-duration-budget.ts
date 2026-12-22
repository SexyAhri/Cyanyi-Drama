import { defaultShotRange, directorSpeechTiming, type DirectorScene, type DirectorShot } from "./storyboard-scene-contract";

/** Allocate whole seconds while reserving exact speech; actions may share spoken shots. */
export function allocateStoryboardDuration(scenes: DirectorScene[], target?: number, range = defaultShotRange) {
  if (!target || !Number.isFinite(target) || target <= 0 || !scenes.length) return null;
  const minimums = scenes.map(scene => Math.max(range.minDurationSeconds, directorSpeechTiming(scene, range).reduce(
    (sum, line) => sum + line.suggested_fragments.reduce((seconds, fragment) => seconds + fragment.minimum_seconds, 0), 0,
  )));
  const minimum = minimums.reduce((sum, value) => sum + value, 0);
  const budget = Math.floor(target);
  // The episode target is editable. Reserve enough time for every line even when it is exceeded.
  const remaining = Math.max(0, budget - minimum);
  // A silent action sequence and a brief reply can each be a single source
  // unit. Respect the approved scene timing when it maps to the entire script.
  const planned = scenes.map((scene, i) => Math.max(0, (scene.plannedSeconds ?? 0) - minimums[i]));
  const weights = scenes.every(scene => scene.plannedSeconds) && planned.some(value => value > 0)
    ? planned : scenes.map(scene => Math.max(1, scene.units.length));
  const weight = weights.reduce((sum, value) => sum + value, 0);
  const extras = weights.map(value => remaining * value / weight);
  const allocated = minimums.map((value, index) => value + Math.floor(extras[index]));
  let residue = budget - allocated.reduce((sum, value) => sum + value, 0);
  const order = extras.map((value, index) => ({ index, fraction: value % 1 })).sort((a, b) => b.fraction - a.fraction);
  for (const { index } of order) if (residue-- > 0) allocated[index]++;
  return { targetSeconds: budget, minimumSeconds: minimum, scenes: scenes.map((scene, index) => ({
    sceneId: scene.id, maximumSeconds: allocated[index], minimumSpeechSeconds: minimums[index],
  })) };
}

export function validateStoryboardDuration(shots: DirectorShot[], maximum?: number) {
  const actual = shots.reduce((sum, shot) => sum + shot.duration_seconds, 0);
  return maximum !== undefined && actual > maximum + 0.001
    ? [`Scene duration ${actual}s exceeds its ${maximum}s budget. Combine compatible action/reaction with speech, preserving every source unit and exact dialogue; do not accelerate speech.`]
    : [];
}
