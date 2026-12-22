import type {
  ChannelProtocol,
  ModelCapabilities,
} from "@/lib/agent/provider-types";
import { inferModelCapabilities } from "@/lib/agent/provider-types";
import { officialVideoModel } from "@/lib/providers/media/official/catalog";
import { durationChoices } from "@/lib/providers/media/official/parameters";
import { openAICompatibleDurationOptions } from "@/lib/agent/media-video";
import { splitTurn } from "@/lib/production/story-shot-plan";
import { videoRequestDurations } from "./video-duration";
import {
  lockVideoAudioPerformance, resolveVideoAudio, visualVideoPrompt,
  type VideoAudioInput, type VideoSpeechLine,
} from "./director-prompt-locks";

export type VideoModelLimits = {
  maxDurationSeconds: number;
  minDurationSeconds?: number;
  durationOptions?: number[];
  maxReferenceImages: number;
};

export type VideoSegmentPlan = {
  action: string;
  durationSeconds: number;
  endSeconds: number;
  index: number;
  prompt: string;
  startSeconds: number;
};

export function resolveVideoModelLimits(input: {
  resolution?: string;
  capabilities?: unknown;
  model: string;
  protocol: ChannelProtocol;
}): VideoModelLimits {
  const definition = officialVideoModel(input.protocol, input.model);
  if (definition) {
    const options = durationChoices(definition, input.resolution);
    return { durationOptions: options, minDurationSeconds: options[0],
      maxDurationSeconds: options[options.length - 1], maxReferenceImages: definition.maxImages };
  }
  const inferred = inferModelCapabilities(input.model, input.protocol);
  const declared = capabilityRecord(input.capabilities);
  const compatible = input.protocol === "openai-compatible";
  const fixed = compatible ? openAICompatibleDurationOptions(input.model) : undefined;
  const requested = Array.isArray(declared?.durationOptions)
    ? [...new Set(declared.durationOptions.filter(t => Number.isInteger(t) && t > 0))].sort((a, b) => a - b)
    : [];
  const adapterMax = input.protocol === "autodl-comfyui" ? inferred.maxDurationSeconds
    : compatible ? fixed?.at(-1) ?? (/^agnes-video-2\.5-flash$/i.test(input.model) ? 12 : 20)
    : undefined;
  const ceiling = Math.min(adapterMax ?? Infinity,
    positiveInteger(declared?.maxDurationSeconds, requested.at(-1) ?? inferred.maxDurationSeconds ?? 10));
  const usable = (fixed ?? requested).filter(t => t <= ceiling && t >= (declared?.minDurationSeconds ?? 1)
    && (!requested.length || requested.includes(t)));
  const options = usable.length ? usable : fixed;
  const minimum = Math.max(
    compatible && /^agnes-video-2\.5-flash$/i.test(input.model) ? 4 : options?.[0] ?? 1,
    typeof declared?.minDurationSeconds === "number" && Number.isFinite(declared.minDurationSeconds)
      ? Math.ceil(declared.minDurationSeconds) : 1,
  );
  return {
    maxDurationSeconds: options?.at(-1) ?? ceiling,
    ...(minimum > 1 ? { minDurationSeconds: minimum } : {}),
    ...(options ? { durationOptions: options } : {}),
    maxReferenceImages: nonNegativeInteger(
      declared?.maxReferenceImages,
      inferred.maxReferenceImages ??
        (inferred.supportsReferenceImages ? 1 : 0),
    ),
  };
}

export function planVideoSegments(input: {
  action?: string | null;
  durationSeconds?: number | null;
  maxDurationSeconds: number;
  minDurationSeconds?: number;
  durationOptions?: number[];
  prompt: string;
  audio?: VideoAudioInput;
}): VideoSegmentPlan[] {
  const durations = videoRequestDurations(input);
  const singleDuration = durations[0];
  if (durations.length === 1) return [{
    index: 0, startSeconds: 0, endSeconds: singleDuration, durationSeconds: singleDuration,
    action: input.action?.trim() ?? "",
    prompt: input.audio ? lockVideoAudioPerformance(input.prompt, input.audio) : input.prompt.trim(),
  }];

  const visual = visualVideoPrompt(input.prompt);
  const total = durations.reduce((sum, duration) => sum + duration, 0);
  const beats = parseTimeline(visual, total);
  let cursor = 0;
  const segments: VideoSegmentPlan[] = durations.map((durationSeconds, index) => {
    const startSeconds = cursor;
    cursor += durationSeconds;
    return { index, durationSeconds, startSeconds, endSeconds: cursor, prompt: "", action: "" };
  });
  if (beats) assignTimedActions(segments, beats);
  else assignUntimedActions(segments, visual, input.action?.trim() ?? "");
  if (input.audio || visual !== input.prompt.trim()) {
    assignAudio(segments, input.prompt, input.audio ?? {});
  }
  return segments;
}

function splitAction(value: string, count: number) {
  const normalized = value.trim();
  if (count === 1) return [normalized];
  const units = actionUnits(normalized);
  if (!units.length) return Array.from({ length: count }, () => "");
  const result: string[] = [];
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    const remainingSegments = count - index;
    const remainingUnits = units.length - cursor;
    const take = Math.max(1, Math.ceil(remainingUnits / remainingSegments));
    result.push(units.slice(cursor, cursor + take).join("").trim());
    cursor += take;
  }
  while (result.length < count) result.push("");
  return result;
}

function actionUnits(value: string) {
  // Preserve quoted dialogue, including internal punctuation and closing marks.
  const tokens = value.match(/“[^”]*”|「[^」]*」|"[^"\n]*"|[\s\S]/gu) ?? [];
  function unitsAt(separator: RegExp) {
    const units: string[] = [];
    let unit = "";
    for (const token of tokens) {
      unit += token;
      if (separator.test(token) && unit.trim()) {
        units.push(unit);
        unit = "";
      }
    }
    if (unit.trim()) units.push(unit);
    return units;
  }
  const sentences = unitsAt(/[。！？!?；;\n.][”」"]?$/u);
  return sentences.length > 1 ? sentences : unitsAt(/^[，,、]$/u);
}

// Current timeline rows and legacy inline ranges such as "开场0至2.591秒：" or "0-3s".
function parseTimeline(prompt: string, total: number) {
  const ranges = [...prompt.matchAll(/(?:开场)?(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*[-–—~～至到]\s*(\d+(?:\.\d+)?)\s*(秒|s)(?![a-z])\s*[:：]?\s*/giu)];
  if (!ranges.length) return;
  const scale = Math.min(1, total / Number(ranges.at(-1)![2]));
  const rows = ranges.map((match, index) => ({
    start: Number(match[1]) * scale,
    end: Number(match[2]) * scale,
    action: prompt.slice(match.index + match[0].length, ranges[index + 1]?.index).trim(),
  }));
  if (rows.some((row, index) => !row.action || row.start >= row.end || (index && row.start < rows[index - 1].start))) return;
  const heading = prompt.slice(0, ranges[0].index).trim()
    .replace(/^参考图槽位（待绑定）[^\n]*\n?/u, "")
    .replace(/^\d+\s*(?:秒|s)\s*[,，]\s*/iu, "");
  return { heading, rows, english: ranges[0][3].toLowerCase() === "s" };
}

function assignTimedActions(segments: VideoSegmentPlan[], timeline: NonNullable<ReturnType<typeof parseTimeline>>) {
  const { heading, rows, english } = timeline;
  for (const segment of segments) {
    // A beat crossing a boundary belongs to the request where it starts.
    const local = rows.filter(row => row.start >= segment.startSeconds && row.start < segment.endSeconds);
    segment.action = local.map(row => row.action).join("\n");
    const instructions = local.map((row, index) => {
      const from = index ? row.start - segment.startSeconds : 0;
      const to = Math.min(segment.durationSeconds, row.end - segment.startSeconds);
      const range = Math.round(from) < Math.round(to) ? `${Math.round(from)}–${Math.round(to)}${english ? "s " : "秒　"}` : "";
      return range + row.action;
    });
    if (!local.length) instructions.push(english ? "Continue the previous movement." : "延续上一段的动作和运镜。");
    segment.prompt = [heading, ...instructions].filter(Boolean).join("\n");
  }
}

function assignUntimedActions(segments: VideoSegmentPlan[], prompt: string, description: string) {
  const label = /^(?:唯一向前动作|本片段可见动作|可见画面与动作|可见动作|Only forward action|Visible action)\s*[：:]\s*(.*)$/imu;
  const labeled = prompt.match(label);
  const shared = /^(?:场景|画风|光线|光影|风格|机位|镜头|构图|环境声|运镜|摄影|Scene|Style|Lighting|Camera)\s*[:：]/iu;
  const rows = prompt.split(/\r?\n/u);
  const heading = labeled ? prompt.replace(label, "").trim() : rows.filter(row => shared.test(row)).join("\n");
  const body = labeled ? labeled[1] : rows.filter(row => !shared.test(row)).join("\n");
  const actions = splitAction(!body || body === "完整动作" ? description : body, segments.length);
  for (const segment of segments) {
    segment.action = actions[segment.index];
    segment.prompt = [heading, segment.action || "延续上一段的动作和运镜。"].filter(Boolean).join("\n");
  }
}

type TimedCue = { startSeconds?: number; endSeconds?: number };

function cueIndex(cue: TimedCue, segments: VideoSegmentPlan[], fallback: number) {
  const time = cue.startSeconds ?? (cue.endSeconds === undefined ? undefined : cue.endSeconds - 0.001);
  if (time === undefined) return fallback;
  return segments.find(segment => time < segment.endSeconds)?.index ?? segments.length - 1;
}

function localCue<T extends TimedCue>(cue: T, segment: VideoSegmentPlan): T {
  const clip = (time: number) => Math.max(0, Math.min(segment.durationSeconds, time - segment.startSeconds));
  const start = cue.startSeconds === undefined ? undefined : clip(cue.startSeconds);
  const end = cue.endSeconds === undefined ? undefined : clip(cue.endSeconds);
  return {
    ...cue,
    startSeconds: start === segment.durationSeconds ? undefined : start,
    endSeconds: end && end > (start ?? 0) ? end : undefined,
  };
}

function assignAudio(segments: VideoSegmentPlan[], prompt: string, input: VideoAudioInput) {
  const { policy, lines } = resolveVideoAudio(prompt, input);
  const buckets = segments.map(() => [] as VideoSpeechLine[]);
  const turns = lines.flatMap(line => line.startSeconds !== undefined || line.endSeconds !== undefined ||
    segments.some(segment => segment.action.includes(line.content))
    ? [line] : splitTurn(line, segments[0].durationSeconds));
  let previous = 0;
  const cursors = segments.map(() => 0);
  turns.forEach((line, index) => {
    const match = segments.find(segment => segment.index >= previous &&
      segment.action.indexOf(line.content, cursors[segment.index]) >= 0);
    const fallback = match?.index ?? Math.floor(index * segments.length / turns.length);
    const target = Math.max(previous, cueIndex(line, segments, fallback));
    if (match?.index === target)
      cursors[target] = match.action.indexOf(line.content, cursors[target]) + line.content.length;
    buckets[target].push(localCue(line, segments[target]));
    previous = target;
  });

  for (const segment of segments) {
    const effects = policy.effectCues ?? [];
    const effectCues = effects.filter((cue, index) =>
      cueIndex(cue, segments, Math.floor(index * segments.length / effects.length)) === segment.index
    ).map(cue => localCue(cue, segment));
    segment.prompt = lockVideoAudioPerformance(segment.prompt, {
      locale: input.locale,
      voiceLines: buckets[segment.index],
      // The configured script was resolved before splitting. Never re-apply it here.
      soundPolicy: { ...policy, speechLines: undefined, effectCues },
    });
  }
}

function capabilityRecord(value: unknown): Partial<ModelCapabilities> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Partial<ModelCapabilities>;
}

function positiveInteger(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.max(1, Math.floor(value))
    : fallback;
}

function nonNegativeInteger(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}
