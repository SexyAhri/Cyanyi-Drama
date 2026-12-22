import type { StudioStoryboardPanel } from "../types";
import {
  parseActingDirections,
  parsePhotographyRules,
} from "./previs-view-model";
import { sourceSpeechLines } from "./storyboard-view-model";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function promptParts(panel: StudioStoryboardPanel) {
  const prompt = panel.videoPrompt ?? "";
  // A generated audio block is compiled from the formal lines and sound settings.
  const block = sourceSpeechLines(panel).length
    ? (prompt.match(
        /(?:^|\n)(?:【声音与台词】|\[Sound and speech\])\n[\s\S]*?(?:【声音与台词结束】|\[End sound and speech\])\s*$/u,
      )?.[0] ?? "")
    : "";
  return { visual: prompt.slice(0, prompt.length - block.length), block };
}

type Draft = ReturnType<typeof toDraft>;

function changedFields<T extends Record<string, string>>(initial: T, next: T) {
  return Object.entries(next).filter(([key, value]) => value !== initial[key]);
}

function updateActing(
  panel: StudioStoryboardPanel,
  initial: Draft,
  draft: Draft,
) {
  const original = panel.actingNotes;
  const characters: unknown[] = Array.isArray(original?.characters)
    ? [...original.characters]
    : [];
  let changed = false;
  for (const [name, direction] of Object.entries(draft.actingDirections)) {
    const edits = changedFields(initial.actingDirections[name], direction);
    if (!edits.length) continue;
    const index = characters.findIndex((item) => record(item).name === name);
    const next = {
      ...record(characters[index]),
      name,
      ...Object.fromEntries(edits),
    };
    if (index === -1) characters.push(next);
    else characters[index] = next;
    changed = true;
  }
  return changed ? { ...original, characters } : original;
}

function updatePhotography(
  panel: StudioStoryboardPanel,
  initial: Draft,
  draft: Draft,
) {
  const fields = (value: Draft) => ({
    camera: value.cameraAngle,
    cameraPosition: value.cameraPosition,
    focalLength: value.focalLength,
    lighting: value.lighting,
    composition: value.composition,
    depthOfField: value.depthOfField,
    colorTone: value.colorTone,
  });
  const changes = changedFields(fields(initial), fields(draft));
  if (!changes.length) return panel.photographyRules;
  let rules: Record<string, unknown>;
  try {
    rules = record(JSON.parse(panel.photographyRules || "{}"));
  } catch {
    rules = { camera: panel.photographyRules };
  }
  for (const [key, value] of changes) {
    if (value.trim()) rules[key] = value;
    else delete rules[key];
  }
  return Object.keys(rules).length ? JSON.stringify(rules) : null;
}

export function applyPanelDraft(
  panel: StudioStoryboardPanel,
  draft: Draft,
): StudioStoryboardPanel {
  const initial = toDraft(panel);
  const next = { ...panel };
  for (const key of [
    "description",
    "shotType",
    "cameraMove",
    "locationName",
    "imagePrompt",
    "subtitleText",
  ] as const)
    if (initial[key] !== draft[key]) next[key] = nullable(draft[key]);
  if (initial.sceneNumber !== draft.sceneNumber)
    next.sceneNumber = nonnegativeIntegerOrNull(draft.sceneNumber);
  if (initial.durationSeconds !== draft.durationSeconds)
    next.durationSeconds = numberOrNull(draft.durationSeconds);
  if (initial.linkedToNextPanel !== draft.linkedToNextPanel)
    next.linkedToNextPanel = draft.linkedToNextPanel;
  for (const key of ["characters", "props"] as const)
    if (initial[key] !== draft[key]) next[key] = parseList(draft[key]);

  if (initial.videoPrompt !== draft.videoPrompt) {
    const { block } = promptParts(panel);
    next.videoPrompt = nullable(
      [draft.videoPrompt.trim(), block.trim()].filter(Boolean).join("\n"),
    );
  }
  if (!sourceSpeechLines(panel).length) {
    for (const key of [
      "speakingCharacter",
      "lipSyncText",
      "voiceoverText",
    ] as const)
      if (initial[key] !== draft[key]) next[key] = nullable(draft[key]);
  }
  for (const key of ["motionBeats", "sfxCues", "vfxCues"] as const)
    if (initial[key] !== draft[key])
      next[key] = parseObjectArray(draft[key], panel[key]);

  for (const phase of ["start", "end"] as const) {
    const state = { ...panel[`${phase}State`] };
    for (const [field, label] of [
      ["body", "Body"],
      ["hands", "Hands"],
      ["gaze", "Gaze"],
      ["screenDirection", "ScreenDirection"],
      ["props", "Props"],
    ] as const) {
      const key = `${phase}${label}` as const;
      if (draft[key] !== initial[key]) state[field] = draft[key];
    }
    next[`${phase}State`] = state;
  }
  next.worldContext = { ...panel.worldContext };
  for (const [field, key] of [
    ["realm", "worldRealm"],
    ["technique", "worldTechnique"],
    ["powerRule", "worldPowerRule"],
    ["environmentScale", "environmentScale"],
  ] as const) {
    if (draft[key] !== initial[key])
      next.worldContext[field] = nullable(draft[key]);
  }
  if (draft.worldEvidence !== initial.worldEvidence)
    next.worldContext.evidence = draft.worldEvidence
      .split("\n")
      .map((item) => item.trim())
      .filter(Boolean);
  next.actingNotes = updateActing(panel, initial, draft);
  next.photographyRules = updatePhotography(panel, initial, draft);
  return next;
}

export function toDraft(panel: StudioStoryboardPanel) {
  const photography = parsePhotographyRules(panel.photographyRules);
  const acting = new Map(
    parseActingDirections(panel.actingNotes).map((item) => [item.name, item]),
  );
  return {
    description: panel.description ?? "",
    sceneNumber:
      panel.sceneNumber === null ? "" : String(panel.sceneNumber + 1),
    shotType: panel.shotType ?? "",
    cameraMove: panel.cameraMove ?? "",
    locationName: panel.locationName ?? "",
    characters: panel.characters.join(", "),
    props: panel.props.join(", "),
    imagePrompt: panel.imagePrompt ?? "",
    videoPrompt: promptParts(panel).visual,
    durationSeconds: panel.durationSeconds?.toString() ?? "",
    subtitleText: panel.subtitleText ?? "",
    speakingCharacter: panel.speakingCharacter ?? "",
    lipSyncText: panel.lipSyncText ?? "",
    voiceoverText: panel.voiceoverText ?? "",
    startBody: stringField(panel.startState.body),
    startHands: stringField(panel.startState.hands),
    startGaze: stringField(panel.startState.gaze),
    startScreenDirection: stringField(panel.startState.screenDirection),
    startProps: stringField(panel.startState.props),
    endBody: stringField(panel.endState.body),
    endHands: stringField(panel.endState.hands),
    endGaze: stringField(panel.endState.gaze),
    endScreenDirection: stringField(panel.endState.screenDirection),
    endProps: stringField(panel.endState.props),
    motionBeats: JSON.stringify(panel.motionBeats, null, 2),
    worldRealm: stringField(panel.worldContext.realm),
    worldTechnique: stringField(panel.worldContext.technique),
    worldPowerRule: stringField(panel.worldContext.powerRule),
    environmentScale: stringField(panel.worldContext.environmentScale),
    worldEvidence: stringArray(panel.worldContext.evidence).join("\n"),
    vfxCues: JSON.stringify(panel.vfxCues, null, 2),
    sfxCues: JSON.stringify(panel.sfxCues, null, 2),
    linkedToNextPanel: panel.linkedToNextPanel ?? false,
    cameraAngle: photography.camera,
    cameraPosition: photography.cameraPosition,
    focalLength: photography.focalLength,
    lighting: photography.lighting,
    composition: photography.composition,
    depthOfField: photography.depthOfField,
    colorTone: photography.colorTone,
    actingDirections: Object.fromEntries(
      panel.characters.map((name) => {
        const value = acting.get(name);
        return [
          name,
          {
            emotion: value?.emotion ?? "",
            action: value?.action ?? "",
            expression: value?.expression ?? "",
          },
        ];
      }),
    ),
  };
}

function nullable(value: string) {
  return value.trim() || null;
}

function numberOrNull(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function nonnegativeIntegerOrNull(value: string) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed - 1 : null;
}

function stringField(value: unknown) {
  return typeof value === "string" ? value : "";
}

function parseObjectArray(
  value: string,
  fallback: Array<Record<string, unknown>>,
) {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) &&
      parsed.every(
        (item) =>
          Boolean(item) && typeof item === "object" && !Array.isArray(item),
      )
      ? (parsed as Array<Record<string, unknown>>)
      : fallback;
  } catch {
    return fallback;
  }
}

function stringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function parseList(value: string) {
  return [
    ...new Set(
      value
        .split(/[,，、\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}
