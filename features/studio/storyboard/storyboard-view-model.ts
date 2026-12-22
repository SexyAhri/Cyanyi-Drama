import type { StoryboardContinuityIssue } from "@/lib/novel/continuity-store";
import { separateDirection } from "@/lib/production/story-direction";

import type { ProductionClipRecord, StudioLocale, StudioStoryboardPanel } from "../types";

// A clip can cover several numbered scenes. Older panels may only have a clip id.
function coveredScenes(panels: StudioStoryboardPanel[]) {
  const scenes = new Set<number>();
  const linked = new Set<string>();
  const unnumbered = new Set<string>();
  for (const panel of panels) {
    if (panel.sceneNumber !== null) {
      scenes.add(panel.sceneNumber);
      if (panel.clipId) linked.add(panel.clipId);
    } else if (panel.clipId) {
      unnumbered.add(panel.clipId);
    } else {
      return null;
    }
  }
  for (const id of linked) unnumbered.delete(id);
  return scenes.size + unnumbered.size;
}

export function storyboardPacing(panels: StudioStoryboardPanel[], target: number, locale: StudioLocale) {
  const en = locale === "en";
  const warnings = new Map<string, string>();
  let knownBeats = true;
  let beats = 0;
  let seconds = 0;
  let missingDurations = 0;
  for (const panel of panels) {
    if (panel.durationSeconds) seconds += panel.durationSeconds;
    else missingDurations++;
    if (!panel.motionBeats.length) knownBeats = false;
    const gaps: string[] = [];
    for (const [index, beat] of panel.motionBeats.entries()) {
      const { action, startSecond, endSecond } = beat;
      if (typeof action !== "string" || !action.trim()) {
        knownBeats = false;
      } else if (separateDirection(action).action) {
        beats++;
      } else {
        gaps.push(typeof startSecond === "number" && typeof endSecond === "number" && endSecond > startSecond
          ? startSecond + "–" + endSecond + (en ? "s" : " 秒")
          : en ? "beat " + (index + 1) : "第 " + (index + 1) + " 拍");
      }
    }
    if (gaps.length) warnings.set(panel.id, en
      ? gaps.join(", ") + " — add visible action or a reaction to the camera directions."
      : gaps.join("、") + "缺少可见动作，请在动作节拍里补上动作或反应。");
  }
  const scenes = coveredScenes(panels);
  const count = (n: number, name: string) => n + " " + name + (en && n !== 1 ? "s" : "");
  const counts = [
    scenes && count(scenes, en ? "scene" : "场"),
    count(panels.length, en ? "video segment" : "段视频"),
    knownBeats && count(beats, en ? "action beat" : "个动作节拍"),
  ].filter(Boolean).join(" · ");
  const durationSeconds = Math.round(seconds * 10) / 10;
  const shortfall = Math.round((target - durationSeconds) * 10) / 10;
  const gap = panels.length && !missingDurations && shortfall >= Math.max(5, target * 0.1)
    ? en ? shortfall + "s short of target. Add action or adjust the target duration."
      : "距目标还差 " + shortfall + " 秒，可补充动作或调整目标时长。"
    : null;
  return { counts, durationSeconds, missingDurations, gap, warnings };
}

export function sceneShotTarget(
  clip: Pick<ProductionClipRecord, "storyboardPanels">,
  currentPanelId?: string,
) {
  const panels = clip.storyboardPanels ?? [];
  const target = panels.find((p) => p.id === currentPanelId) ?? panels[0];
  if (!target) return null;
  const numbers = panels.map((p) => String(p.panelIndex + 1).padStart(2, "0"));
  const contiguous = panels.length > 1 && panels.at(-1)!.panelIndex - panels[0].panelIndex === panels.length - 1;
  return {
    id: target.id,
    range: contiguous ? numbers[0] + "–" + numbers.at(-1) : numbers.join(", "),
  };
}

/** Insert the first shot of an uncovered scene, preserving all saved panel ids. */
export function insertSceneShot(
  panels: StudioStoryboardPanel[],
  clips: Pick<ProductionClipRecord, "id" | "clipIndex">[],
  clip: Pick<ProductionClipRecord, "id" | "clipIndex" | "locations" | "characters" | "props">,
  prompt: string,
  durationSeconds: number,
) {
  if (panels.some(panel => panel.clipId === clip.id)) return null;
  const order = new Map(clips.map(item => [item.id, item.clipIndex]));
  const at = panels.findIndex(panel => panel.clipId &&
    (order.get(panel.clipId) ?? -1) > clip.clipIndex);
  const index = at < 0 ? panels.length : at;
  const inserted = {
    clipId: clip.id,
    clipPanelIndex: 0,
    sceneNumber: clip.clipIndex,
    description: prompt,
    videoPrompt: prompt,
    locationName: clip.locations[0] ?? null,
    characters: clip.characters,
    props: clip.props,
    durationSeconds,
  };
  return [...panels.slice(0, index), inserted, ...panels.slice(index)]
    .map((panel, panelIndex) => ({ ...panel, panelIndex }));
}

export function getPanelContinuityIssues(
  panel: StudioStoryboardPanel,
  issues: StoryboardContinuityIssue[],
) {
  return issues.filter(
    (issue) =>
      issue.clipId === panel.clipId &&
      issue.panelIndex !== null &&
      issue.panelIndex === panel.clipPanelIndex,
  );
}

export function replaceStoryboardPanel(
  panels: StudioStoryboardPanel[],
  next: StudioStoryboardPanel,
) {
  return panels.map((panel) => (panel.id === next.id ? next : panel));
}

/** Storyboard saves cannot reassign the VoiceLine rows linked to these turns. */
export function sourceSpeechLines(panel: StudioStoryboardPanel) {
  const ledger = panel.worldContext.dialogueLedger;
  if (Array.isArray(ledger) && ledger.length) {
    return ledger.flatMap(line => line && typeof line.content === "string" ? [{
      speaker: typeof line.speaker === "string" ? line.speaker : "",
      content: line.content as string,
      delivery: typeof line.delivery === "string" ? line.delivery : "dialogue",
    }] : []);
  }
  if (!panel.actingNotes?.sourceSpeech) return [];
  return [
    ...(panel.lipSyncText ? [{ speaker: panel.speakingCharacter ?? "", content: panel.lipSyncText, delivery: "dialogue" }] : []),
    ...(panel.voiceoverText ? [{ speaker: "", content: panel.voiceoverText, delivery: "voiceover" }] : []),
  ];
}

export function storyboardSplitIssue(panel: StudioStoryboardPanel | undefined, locale: StudioLocale) {
  const en = locale === "en";
  if (!panel || (panel.durationSeconds ?? 0) < 2)
    return en ? "A shot needs at least 2 seconds to split." : "镜头至少需要 2 秒才能拆分。";
  if (sourceSpeechLines(panel).length)
    return en ? "Splitting would disconnect script lines from their voices. Edit the script and regenerate the shots."
      : "拆分会使剧本台词与配音错位。请调整剧本后重新拆镜。";
  return null;
}

export function storyboardMergeIssue(panels: StudioStoryboardPanel[], panelId: string, locale: StudioLocale) {
  const index = panels.findIndex(panel => panel.id === panelId);
  const first = panels[index];
  const second = panels[index + 1];
  const en = locale === "en";
  if (!first || !second)
    return en ? "There is no next shot." : "没有可合并的下一镜。";
  if (first.clipId !== second.clipId || first.sceneNumber !== second.sceneNumber)
    return en ? "Only shots in the same scene and clip can merge." : "只能合并同一片段、同一场的镜头。";
  if (sourceSpeechLines(first).length || sourceSpeechLines(second).length)
    return en ? "Merging would disconnect script lines from their voices. Edit the script and regenerate the shots."
      : "合并会使剧本台词与配音错位。请调整剧本后重新拆镜。";
  if (first.speakingCharacter !== second.speakingCharacter && first.lipSyncText && second.lipSyncText)
    return en ? "The shots use different lip-sync speakers. Keep the lines separate."
      : "两个镜头的口型角色不同，请保留各自的台词。";
  if ((first.durationSeconds ?? 0) + (second.durationSeconds ?? 0) > 15)
    return en ? "The combined shot would exceed 15 seconds." : "合并后将超过 15 秒。";
  return null;
}

export function splitStoryboardPanel(
  panels: StudioStoryboardPanel[],
  panelId: string,
) {
  const index = panels.findIndex((panel) => panel.id === panelId);
  const panel = panels[index];
  if (storyboardSplitIssue(panel, "zh-CN")) return null;
  const duration = panel.durationSeconds!;
  const firstDuration = Math.max(1, Math.floor(duration / 2));
  const secondDuration = duration - firstDuration;
  const [firstLip, secondLip] = splitExactText(panel.lipSyncText);
  const [firstVoiceover, secondVoiceover] = splitExactText(panel.voiceoverText);
  const [firstSubtitle, secondSubtitle] = splitExactText(panel.subtitleText ?? null);
  const cut = panel.srtStart != null ? panel.srtStart + firstDuration : null;
  const first: StudioStoryboardPanel = {
    ...panel,
    clipPanelIndex: panel.clipId === null ? null : panel.clipPanelIndex,
    durationSeconds: firstDuration,
    srtEnd: cut ?? panel.srtEnd,
    subtitleText: firstSubtitle,
    lipSyncText: firstLip,
    voiceoverText: firstVoiceover,
    endState: { ...panel.startState },
    motionBeats: splitMotionBeats(panel.motionBeats, 0, firstDuration),
    vfxCues: splitPointCues(panel.vfxCues, 0, firstDuration),
    sfxCues: splitRangeCues(panel.sfxCues, 0, firstDuration),
    linkedToNextPanel: true,
  };
  const second: StudioStoryboardPanel = {
    ...panel,
    id: `client_${crypto.randomUUID()}`,
    panelIndex: panel.panelIndex + 1,
    clipPanelIndex: panel.clipId === null ? null : (panel.clipPanelIndex ?? 0) + 1,
    durationSeconds: secondDuration,
    srtStart: cut,
    subtitleText: secondSubtitle,
    lipSyncText: secondLip,
    voiceoverText: secondVoiceover,
    startState: { ...panel.startState },
    motionBeats: splitMotionBeats(panel.motionBeats, firstDuration, duration),
    vfxCues: splitPointCues(panel.vfxCues, firstDuration, duration),
    sfxCues: splitRangeCues(panel.sfxCues, firstDuration, duration),
  };
  return [
    ...panels.slice(0, index),
    first,
    second,
    ...panels.slice(index + 1),
  ].map((item, itemIndex) => ({
    ...item,
    panelIndex: itemIndex,
    clipPanelIndex:
      panel.clipId !== null && item.clipId === panel.clipId &&
      itemIndex > index + 1 &&
      item.clipPanelIndex !== null
        ? item.clipPanelIndex + 1
        : item.clipPanelIndex,
  }));
}

export function mergeStoryboardPanelWithNext(
  panels: StudioStoryboardPanel[],
  panelId: string,
) {
  const index = panels.findIndex((panel) => panel.id === panelId);
  const first = panels[index];
  const second = panels[index + 1];
  if (storyboardMergeIssue(panels, panelId, "zh-CN")) return null;
  const firstDuration = first.durationSeconds ?? 0;
  const merged: StudioStoryboardPanel = {
    ...first,
    durationSeconds: firstDuration + (second.durationSeconds ?? 0),
    srtEnd: second.srtEnd ?? first.srtEnd,
    description: joinUnique(first.description, second.description),
    videoPrompt: joinUnique(first.videoPrompt, second.videoPrompt),
    subtitleText: joinNullable(first.subtitleText ?? null, second.subtitleText ?? null),
    speakingCharacter: first.lipSyncText ? first.speakingCharacter : second.speakingCharacter ?? first.speakingCharacter,
    characters: [...new Set([...first.characters, ...second.characters])],
    props: [...new Set([...first.props, ...second.props])],
    lipSyncText: joinNullable(first.lipSyncText, second.lipSyncText),
    voiceoverText: joinNullable(first.voiceoverText, second.voiceoverText),
    endState: { ...second.endState },
    motionBeats: [
      ...first.motionBeats,
      ...second.motionBeats.map((beat) => shiftBeat(beat, firstDuration)),
    ],
    worldContext: mergeWorldContext(first.worldContext, second.worldContext),
    vfxCues: [
      ...first.vfxCues,
      ...second.vfxCues.map((cue) => shiftPointCue(cue, firstDuration)),
    ],
    sfxCues: [
      ...first.sfxCues,
      ...second.sfxCues.map((cue) => shiftRangeCue(cue, firstDuration)),
    ],
    linkedToNextPanel: second.linkedToNextPanel,
    sourceEvidence: [
      ...new Set([...first.sourceEvidence, ...second.sourceEvidence]),
    ],
  };
  return [...panels.slice(0, index), merged, ...panels.slice(index + 2)].map(
    (item, itemIndex) => ({
      ...item,
      panelIndex: itemIndex,
      clipPanelIndex:
        item.clipId === first.clipId &&
        itemIndex > index &&
        item.clipPanelIndex !== null
          ? item.clipPanelIndex - 1
          : item.clipPanelIndex,
    }),
  );
}

function splitExactText(value: string | null) {
  if (!value) return [null, null] as const;
  const characters = Array.from(value);
  const midpoint = characters.slice(0, Math.ceil(characters.length / 2)).join("").length;
  const candidates = Array.from(value.matchAll(/[，,。.!！？?；;\n]/g))
    .map((match) => (match.index ?? 0) + match[0].length)
    .filter((position) => position > 0 && position < value.length)
    .sort(
      (left, right) => Math.abs(left - midpoint) - Math.abs(right - midpoint),
    );
  const splitAt = candidates[0] ?? midpoint;
  return [
    value.slice(0, splitAt) || null,
    value.slice(splitAt) || null,
  ] as const;
}

function splitMotionBeats(
  beats: Array<Record<string, unknown>>,
  start: number,
  end: number,
) {
  const selected = beats.flatMap((beat) => {
    const beatStart = numberField(beat.startSecond);
    const beatEnd = numberField(beat.endSecond);
    if (
      beatStart === null ||
      beatEnd === null ||
      beatEnd <= start ||
      beatStart >= end
    )
      return [];
    return [
      {
        ...beat,
        startSecond: Math.max(start, beatStart) - start,
        endSecond: Math.min(end, beatEnd) - start,
      },
    ];
  });
  return selected.length
    ? selected
    : [
        {
          startSecond: 0,
          endSecond: end - start,
          action: "保持原镜头动作连续",
          camera: "保持原镜头轴线与运动",
        },
      ];
}

function shiftBeat(beat: Record<string, unknown>, offset: number) {
  const startSecond = numberField(beat.startSecond);
  const endSecond = numberField(beat.endSecond);
  return {
    ...beat,
    ...(startSecond === null ? {} : { startSecond: startSecond + offset }),
    ...(endSecond === null ? {} : { endSecond: endSecond + offset }),
  };
}

function splitPointCues(
  cues: Array<Record<string, unknown>>,
  start: number,
  end: number,
) {
  return cues.flatMap((cue) => {
    const atSecond = numberField(cue.atSecond);
    if (atSecond === null || atSecond < start || atSecond >= end) return [];
    return [{ ...cue, atSecond: atSecond - start }];
  });
}

function splitRangeCues(
  cues: Array<Record<string, unknown>>,
  start: number,
  end: number,
) {
  return cues.flatMap((cue) => {
    const cueStart = numberField(cue.startSecond);
    const cueEnd = numberField(cue.endSecond);
    if (
      cueStart === null ||
      cueEnd === null ||
      cueEnd <= start ||
      cueStart >= end
    )
      return [];
    return [
      {
        ...cue,
        startSecond: Math.max(start, cueStart) - start,
        endSecond: Math.min(end, cueEnd) - start,
      },
    ];
  });
}

function shiftPointCue(cue: Record<string, unknown>, offset: number) {
  const atSecond = numberField(cue.atSecond);
  return {
    ...cue,
    ...(atSecond === null ? {} : { atSecond: atSecond + offset }),
  };
}

function shiftRangeCue(cue: Record<string, unknown>, offset: number) {
  const startSecond = numberField(cue.startSecond);
  const endSecond = numberField(cue.endSecond);
  return {
    ...cue,
    ...(startSecond === null ? {} : { startSecond: startSecond + offset }),
    ...(endSecond === null ? {} : { endSecond: endSecond + offset }),
  };
}

function mergeWorldContext(
  first: Record<string, unknown>,
  second: Record<string, unknown>,
) {
  const evidence = [
    ...new Set([
      ...stringArray(first.evidence),
      ...stringArray(second.evidence),
    ]),
  ];
  return {
    ...first,
    ...second,
    ...(evidence.length ? { evidence } : {}),
  };
}

function stringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function numberField(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function joinNullable(left: string | null, right: string | null) {
  return left || right ? `${left ?? ""}${right ?? ""}` : null;
}

function joinUnique(left: string | null, right: string | null) {
  return left && right && left !== right ? `${left}\n${right}` : left || right;
}
