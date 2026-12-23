import { VideoPromptConstraintError, type VideoPromptOptions } from "./video-prompt-options";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { prisma } from "@/lib/server/prisma";
import { isMediaChannelProtocol } from "@/lib/providers/media/registry";
import { isOfficialVideoProtocol, officialVideoModel } from "@/lib/providers/media/official/catalog";
import { resolveVideoProductionCapabilities } from "./video-production-capabilities";
import { videoRequestDurations } from "./video-duration";
import { shortCamera } from "@/lib/production/initial-video-prompt";

type Target = NonNullable<VideoPromptOptions["target"]>;

// Freeze only public rendering constraints. A video route is never used for text generation.
export async function captureVideoTarget(userId: string, target: Target, shotSeconds: number | null) {
  const selected = await prisma.providerModel.findFirst({
    where: {
      selected: true, modelId: target.model, channel: { is: accessibleChannelWhere(userId, target.channelId) },
      OR: [{ catalogModelId: null }, { catalogModel: { enabled: true } }],
    },
    select: { modelType: true, capabilitiesJson: true, channel: { select: { protocol: true } } },
  });
  if (!selected || !isMediaChannelProtocol(selected.channel.protocol))
    throw new VideoPromptConstraintError("目标视频模型不可用，请重新选择。", 404);
  const protocol = selected.channel.protocol;
  let capabilities;
  try { capabilities = JSON.parse(selected.capabilitiesJson); } catch { capabilities = {}; }
  const official = officialVideoModel(protocol, target.model);
  const video = selected.modelType === "video" || (Array.isArray(capabilities?.modalities) && capabilities.modalities.includes("video"));
  if (!video || (isOfficialVideoProtocol(protocol) && !official))
    throw new VideoPromptConstraintError("目标模型没有视频能力，请重新选择。");
  const resolution = target.resolution?.toLowerCase();
  const limits = resolveVideoProductionCapabilities({ model: target.model, protocol, capabilities, resolution });
  if (resolution && limits.resolutions && !limits.resolutions.some(item => item.toLowerCase() === resolution))
    throw new VideoPromptConstraintError("当前视频模型不支持所选分辨率。");
  const seconds = target.durationSeconds;
  if (seconds !== undefined && (seconds < limits.minDurationSeconds || seconds > limits.maxDurationSeconds ||
    (limits.durationOptions && !limits.durationOptions.includes(seconds))))
    throw new VideoPromptConstraintError("当前视频规格不支持所选时长。");
  return {
    model: target.model, ...(resolution && { resolution }),
    nativeAudio: limits.nativeAudio, maxReferenceImages: limits.maxReferenceImages,
    lastFrame: official?.lastFrame ?? limits.maxReferenceImages >= 2,
    durations: videoRequestDurations({ ...limits, durationSeconds: seconds ?? shotSeconds }),
  };
}

type DirectionInput = {
  options: VideoPromptOptions;
  target?: Awaited<ReturnType<typeof captureVideoTarget>>;
  durationSeconds: number | null;
  prompt: string;
  heading: string;
  shotType: string | null;
  frameCount: number;
  beats: unknown;
  speakers: Array<{ speaker: string; startSeconds?: number; endSeconds?: number }>;
  locale: "zh" | "en";
};

// Match the time notation consumed by the production segment planner.
const range = /(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*[-–—~～至到]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)(?![a-z])/giu;
const ranges = (text: string) => [...text.matchAll(range)];

type ActionBeat = { startSecond: number; endSecond: number; action: string; camera?: string };
// Providers may join the lens and movement ("手部特写固定") or separate
// them with a middle dot. Normalize only the leading camera cue.
const joinedLens = /^([\p{Script=Han}]{0,10}(?:近景|中景|远景|全景|特写|过肩|微距|空镜)(?:镜头)?)\s*[·，,]?\s*((?:手持|微微|缓慢|缓缓|轻微|慢|轻)?(?:固定(?:机位|镜头)?|推进|推近|推镜|拉远|拉镜|跟拍|轻跟|横移|移焦|侧拍|俯拍|仰拍|手持))(?=[，,。；;：:\s]|$)/u;
const framing = /^(?:[^，,。；;：:·\n]{0,10}(?:近景|中景|远景|全景|特写|过肩|微距|空镜)(?:镜头)?(?=[，,。；;：:·\s]|$)|(?:extreme |medium |wide |tight |long |full )*(?:close[ -]?up|shot|insert|wide|medium)\b)/iu;

function formatTimeline(text: string, duration: number, boundaries: number[], maxRows: number, en: boolean,
  redesign?: { heading: string; shotType: string | null; single: boolean; beats: ActionBeat[]; onRepetitive: () => void }) {
  // A single untimed gesture has exactly one unambiguous interval. Never
  // invent timings for a sequence or silently repair explicit timecodes.
  if (redesign?.single && !ranges(text).length) {
    const body = text.startsWith(redesign.heading) ? text.slice(redesign.heading.length).trim() : text;
    text = `0–${duration}${en ? "s " : "秒　"}${body}`;
  }
  const rows = ranges(text);
  // Some providers put the setting and all beats on one line. Reflow only full
  // designs after checking the supplied timecodes, never an in-place selection.
  const actions = rows.map((row, i) => text.slice(row.index + row[0].length, rows[i + 1]?.index)
    .trim().replace(/^[】\])]?\s*[:,，：|｜]?\s*/u, "").replace(/[【[(]$/u, "").trim());
  const valid = Number(rows.at(-1)?.[2]) === duration && rows.length <= maxRows &&
    boundaries.every(start => rows.some(row => Number(row[1]) === start)) &&
    rows.every((row, i) => {
      const prev = rows[i - 1];
      return Number(row[1]) === (prev ? Number(prev[2]) : 0) && Number(row[2]) > Number(row[1])
        && /[\p{L}\p{N}]/u.test(actions[i]);
    });
  if (!valid) throw new VideoPromptConstraintError(en
    ? `The response needs consecutive action rows from 0 to ${duration}s, with a row at each clip boundary. Redesign the prompt.`
    : `时间轴应从 0 秒连续覆盖至 ${duration} 秒，每段有独立动作并对齐视频分段。请重新设计。`, 422);
  const setting = redesign?.heading ?? text.slice(0, rows[0].index).trim().replace(/[【[(]$/u, "").trim();
  const shot = shortCamera(redesign?.shotType ?? "");
  const lines = rows.map((row, i) => {
    let action = actions[i].replace(/\s*\n\s*/gu, en ? " " : "");
    if (redesign) {
      if (setting && action.startsWith(setting)) action = action.slice(setting.length).replace(/^[，,。.:：\s]+/u, "") || action;
      const beat = redesign.beats.find(beat => beat.startSecond === Number(row[1]) && beat.endSecond === Number(row[2]));
      if (redesign.single && beat && action.length > (en ? 240 : 72)) {
        const clauses = action.split(/[。.!?！？]/u).map(clause => clause.trim()).filter(Boolean);
        if (new Set(clauses).size * 2 < clauses.length) {
          action = beat.action.trim();
          redesign.onRepetitive();
        }
      }
      action = action.replace(joinedLens, "$1 · $2");
      if (!en) action = action.replace(/^([^，。]{1,16} · [^，。]{1,10})。(?=.)/u, "$1，");
      const lens = (typeof beat?.camera === "string" && shortCamera(beat.camera)) || shot;
      if (lens && !action.startsWith(lens) && !framing.test(action))
        action = [lens, action].join(en ? ", " : "，");
    }
    return `${row[1]}–${row[2]}${en ? "s " : "秒　"}${action}`;
  });
  return [setting, ...lines].filter(Boolean).join("\n");
}

// A selection is replaced by offsets, never by searching for a matching phrase.
function applySelection(source: string, selection: NonNullable<VideoPromptOptions["selection"]>, result: string, en: boolean) {
  const original = source.slice(selection.start, selection.end);
  const before = source.slice(0, selection.start);
  const after = source.slice(selection.end);
  const prefix = before.trimStart();
  const suffix = after.trimEnd();
  if ((prefix || suffix) && result.startsWith(prefix) && result.endsWith(suffix))
    result = result.slice(prefix.length, result.length - suffix.length).trim();
  const replacement = original.replace(/\S[\s\S]*\S|\S/u, () => result);
  const next = before + replacement + after;
  // Check complete rows too, since the selection may start halfway through a timestamp.
  const labels = (value: string) => ranges(value).map(t => t[0]).join("|");
  if (!result.trim() || replacement === original)
    throw new VideoPromptConstraintError(en ? "The selected text was unchanged. Try a more specific direction." : "选区内容没有变化，请补充调整要求后再试。", 422);
  if (labels(source) !== labels(next))
    throw new VideoPromptConstraintError(en ? "Select an action and preserve its timing." : "请选中动作描述进行优化，并保留原有时间标记。", 422);
  return next;
}

function validateEditedPrompt(next: string, prompt: string, shorten: boolean, en: boolean) {
  if (next.length > 12000)
    throw new VideoPromptConstraintError(en ? "The result exceeds 12,000 characters." : "优化结果超过 12000 字符。", 422);
  if (shorten && next.trim().length >= prompt.trim().length)
    throw new VideoPromptConstraintError(en ? "The model did not shorten the text. Try refining a selection." : "模型未能缩短正文，请尝试选中局部优化。", 422);
  return next;
}

export function prepareImageDirection({ options, prompt, locale }: Pick<DirectionInput, "options" | "prompt" | "locale">) {
  const en = locale === "en";
  const t = (zh: string, english: string) => en ? english : zh;
  const selection = options.operation === "refine" ? options.selection : undefined;
  const shorten = options.operation === "shorten";
  const selectedText = selection && prompt.slice(selection.start, selection.end);
  if (options.operation === "refine" && (!selection || selection.start < 0 || selection.end > prompt.length || !selectedText?.trim()))
    throw new VideoPromptConstraintError(t("请先选中要优化的文字。", "Select the text to refine."));
  const instructions = [
    t("只写单幅首帧中可见的开场瞬间，遵守已确认的身份、景别、机位和空间关系。手部特写只写手和物件，避免补入脸和嘴型。不要添加时间码、连续动作、运镜、对白或尚未发生的结果。",
      "Describe one still at the opening instant. Respect the approved identities, framing, viewpoint and spatial relationships. Show only hands and objects in a hand close-up. Omit timecodes, motion sequences, camera moves, dialogue and later outcomes."),
    selection && t(`局部优化。prompt 只输出选区的替换文字，不重复上下文。选区原文 ${JSON.stringify(selectedText)}`,
      `Return only the replacement fragment in prompt. Do not repeat surrounding text. Selected text ${JSON.stringify(selectedText)}`),
    shorten && t(`合并重复修饰，保留主体、构图和可见姿态，正文必须少于 ${prompt.trim().length} 个字符。`,
      `Remove repetition while preserving the subject, composition and visible pose. Use fewer than ${prompt.trim().length} characters.`),
    options.instruction && t(`在上述约束内参考用户的修改意图 ${JSON.stringify(options.instruction)}`, `User direction within these constraints ${JSON.stringify(options.instruction)}`),
  ].filter(Boolean).join("\n");
  return {
    instructions,
    apply(result: string) {
      if (ranges(result).length)
        throw new VideoPromptConstraintError(t("首帧不应包含时间码，请重新设计。", "A still cannot include timecodes. Redesign this shot."), 422);
      const next = selection ? applySelection(prompt, selection, result, en) : result;
      return validateEditedPrompt(next, prompt, shorten, en);
    },
  };
}

export function prepareVideoDirection(input: DirectionInput) {
  const { options, prompt, target, frameCount, beats } = input;
  const en = input.locale === "en";
  const t = (zh: string, english: string) => en ? english : zh;
  const selection = options.operation === "refine" ? options.selection : undefined;
  const shorten = options.operation === "shorten";
  const selectedText = selection && prompt.slice(selection.start, selection.end);
  if (options.operation === "refine" && (!selection || selection.start < 0 || selection.end > prompt.length || !selectedText?.trim()))
    throw new VideoPromptConstraintError(t("请先选中要优化的文字。", "Select the text to refine."));
  if (options.target && !target)
    throw new VideoPromptConstraintError(t("缺少视频模型快照，请重新设计。", "Missing video model snapshot. Redesign this shot."), 409);
  const durations = target?.durations ?? [Math.max(1, Math.round(input.durationSeconds || 5))];
  if (frameCount === 2 && target && (!target.lastFrame || target.maxReferenceImages < 2 || durations.length > 1))
    throw new VideoPromptConstraintError(t("当前视频规格无法使用首尾帧，请切换模式或模型。", "These settings cannot use paired frames. Change mode or model."));
  const duration = durations.reduce((sum, seconds) => sum + seconds, 0);
  let cursor = 0;
  const boundaries = durations.slice(0, -1).map(seconds => cursor += seconds);
  const actions: ActionBeat[] = Array.isArray(beats) ? beats.filter(beat => Number.isFinite(beat?.startSecond)
    && Number.isFinite(beat.endSecond) && typeof beat.action === "string" && beat.action.trim()) : [];
  const autoTimeline = !shorten || ranges(prompt).length > 0;
  const timeline = options.style === "timeline" || (options.style === "auto" && autoTimeline);
  const automatic = options.style === "auto" && options.operation === "redesign";
  const single = automatic && durations.length === 1 && actions.length <= 1 && ranges(prompt).length <= 1;
  const maxRows = single && duration <= 4 ? 1 : Math.max(durations.length, Math.ceil(duration / 2));
  const useBeats = actions.length <= maxRows && actions.at(-1)?.endSecond === duration
    && actions.every((beat, i) => beat.startSecond === (actions[i - 1]?.endSecond ?? 0) && beat.endSecond > beat.startSecond)
    && boundaries.every(start => actions.some(beat => beat.startSecond === start));
  const instructions = [
    t(`本次实际目标时长 ${duration} 秒。按动作次序调整节奏，停顿留给表演。只在设计要点中解释取舍。`,
      `Target length is ${duration}s. Pace the approved actions in order. Reserve pauses for reactions. Explain decisions only in designNotes.`),
    target && t(`视频模型能力 ${JSON.stringify(target)}。时间用于指导节奏，不能保证逐帧执行。`,
      `Video constraints ${JSON.stringify(target)}. Timing guides pacing without guaranteeing frame accuracy.`),
    frameCount && t("沿用画面身份和构图，沿一条连续运动路径完成表演。分行只表示节拍，不为分段换机位或跳切。", "Preserve the frame composition and identities. Follow one continuous motion path. Time rows are beats, without extra cuts or camera setups."),
    t("逐段检查当前机位看得见什么。肩后、背影或被遮挡的人无法同时展示正脸与嘴型。若需先见表情再过肩，先从正侧面交代表情，再用有依据的机位变化过渡到肩后，否则用可见的肩背、手势或停步表现。手部特写只写手和物件，不描写脸或嘴型，不为对白增加移镜。画中画明确屏框边界，分别写屏内与现场的动作。",
      "Check what the camera can see in each beat. A rear view cannot show that person's face or lip movements. Show the face in profile before a motivated transition over the shoulder, or use visible posture or hands instead. In a hand close-up, show hands and objects only. Do not add faces, lips or a camera move for speech. Distinguish the screen frame, the actions in it and actions in the room."),
    !selection && (input.speakers.length
      ? t(`必须在 prompt 的对应动作段逐一写明这些人按顺序开口，列出姓名、说话对象或朝向，听者在画内才写反应。物件或屏幕特写中说话者在画外时，明确画外发问或回应，不要把人脸挤进特写。时间轴在对应区间写，连续叙事写明开口时的动作。角色应先入场再开口，画外说话不虚构可见嘴型。不得抄写台词。对白顺序 ${JSON.stringify(input.speakers)}`,
        `In prompt, explicitly name each speaker in this order, the person addressed or eyeline, and the listener's reaction only if visible. For insert shots of screens or objects, keep off-screen speakers off camera and identify who is talking. Show each speaking action in its matching time row or narrative beat after the speaker appears. No visible lips for off-screen speech. Do not quote the lines. Speaker order ${JSON.stringify(input.speakers)}`)
      : t("本镜不安排开口对白。只写可见动作与表情，旁白或内心活动不驱动嘴型。", "No on-screen dialogue. Show actions and expressions. Narration and inner monologue do not move lips.")),
    selection ? t(`局部优化。prompt 只输出选区的替换文字，保留选中部分已有的时间标记原文。不得重写整条提示词或重复前后文。选区原文 ${JSON.stringify(selectedText)}`,
      `Selection edit. Return only the replacement fragment in prompt. Preserve time labels verbatim. Do not repeat the surrounding text. Selected text ${JSON.stringify(selectedText)}`)
      : timeline ? t(`精确时间轴。动作按时间分行，每行以“起点–终点秒”开头，再写景别、必要运镜、角色姓名和可见变化。从 0 秒开始，无间隙、无重叠地覆盖至 ${duration} 秒。最多 ${maxRows} 行动作。每个视频分段边界均须另起一行，分段点（秒）${JSON.stringify(boundaries)}。`,
        `Timeline. Each action row starts with start–end followed immediately by s, then framing, camera movement if needed, named actor and visible action. Cover 0 to ${duration}s without gaps or overlaps in at most ${maxRows} rows. Start a new row at each clip boundary in seconds ${JSON.stringify(boundaries)}.`)
        : t("连续叙事。只写一个连续镜头，不按秒分段。用自然语言描述动作、反应和落点，不写时间码。", "Narrative. Describe one continuous shot in natural prose with actions, reactions and an end pose. No timecodes."),
    timeline && options.operation === "redesign" && t(
      "只输出拍摄行，画风和地点由平台补充一次。每行用一两句写清起势、看得见的变化和落点。用确切动词交代手、视线、重心或物件怎样移动。短特写只写取景内的主体和动作。注明有动机的运镜或焦点转移。光影和现场声要落在具体来源，例如门缝的光扫过手背、门轴转动时发出轻响。沿用已给出的环境、时段和声音设置，重复信息写一次。",
      "Return only shot rows. The platform adds style and location once. In one or two sentences per row show the starting pose, visible change and landing pose. Use precise verbs for hands, gaze, shifts in weight and moving objects when visible. Tie camera movements or focus changes to the action. Give light and sound a source, such as a strip of light brushing a knuckle or a hinge creaking as a door opens. Keep the established time, environment and audio policy, and avoid repeated setup."),
    automatic && useBeats && t(
      `优先沿用已有节拍 ${actions.map(beat => `${beat.startSecond}–${beat.endSecond}秒`).join("、")}。`,
      `Prefer the established beats ${actions.map(beat => `${beat.startSecond}–${beat.endSecond}s`).join(", ")}.`),
    automatic && duration >= 8 && duration <= 12 && durations.length <= 4 && t(
      "连续动作和反应优先组织为 2–4 行，单一动作不硬拆，不增加剧情。", "Prefer 2–4 rows for a sequence of actions and reactions. Keep a single gesture intact and do not add events."),
    shorten && t(`精简现有提示词。合并重复修饰，保留动作归属、关键反应和落点。正文必须短于原文的 ${prompt.trim().length} 个字符。`,
      `Shorten the current prompt to fewer than ${prompt.trim().length} characters. Remove repetition. Preserve actors, reactions and end pose.`),
    options.instruction && t(`在上述约束内参考用户的修改意图 ${JSON.stringify(options.instruction)}`, `User direction within these constraints ${JSON.stringify(options.instruction)}`),
  ].filter(Boolean).join("\n");

  return {
    instructions,
    apply(result: string, notes: string[]) {
      let repetitive = false;
      const next = selection ? applySelection(prompt, selection, result, en)
        : timeline ? formatTimeline(result, duration, boundaries, maxRows, en, shorten ? undefined : {
          heading: input.heading, shotType: input.shotType, single,
          beats: useBeats ? actions : [],
          onRepetitive: () => { repetitive = true; },
        }) : result;
      if (repetitive) notes.unshift(t("过短的时段中描述重复，已沿用原分镜动作。", "Kept the storyboard action for a short beat with repetitive directions."));
      if (!selection && !timeline && ranges(next).length)
        throw new VideoPromptConstraintError(t("连续叙事不应包含时间码，请重新设计。", "Narrative returned timecodes. Redesign this shot."), 422);
      return validateEditedPrompt(next, prompt, shorten, en);
    },
  };
}
