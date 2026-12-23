import { StoryPackageFirstEpisodeSchema } from "@/lib/production/story-package-contract";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import { prisma } from "@/lib/server/prisma";

const sectionOrder = ["plan", "outlines", "characters", "locations", "props", "episode", "designs"] as const;
export type StoryProgressSectionId = (typeof sectionOrder)[number];
export type StoryProgressItem = { id: string; title: string; text: string };
export type StoryProgressSection = { id: StoryProgressSectionId; label?: string; items: StoryProgressItem[] };
export type StoryProgress = { sections: StoryProgressSection[]; failedPhase?: string };

type Locale = "zh" | "en";
type Row = Record<string, unknown>;
type SavedPhase = { refId: string | null; payload: unknown };
const continuationTypes = ["original.episode", "original.episode.draft"];

export function completedStoryPackageId(payload: unknown) {
  const id = row(row(payload).deliverable).id;
  return typeof id === "string" && id.trim() ? id : undefined;
}

export async function readStoryProgress(
  userId: string,
  projectId: string,
  runId: string,
  locale: Locale = "zh",
): Promise<StoryProgress | null> {
  const run = await prisma.workflowRun.findFirst({
    where: {
      id: runId, userId, projectId, project: { userId },
      workflowType: { in: ["story-package-generation", "original-episode-generation"] },
    },
    select: {
      workflowType: true,
      episode: { select: { episodeNumber: true } },
      status: true,
      queuedAt: true,
      stepAttempts: {
        where: { step: { stepType: "generate_story_package" } },
        select: { stepId: true, startedAt: true },
        orderBy: [{ attempt: "desc" }, { createdAt: "desc" }],
        take: 1,
      },
      artifacts: {
        where: {
          OR: [
            {
              step: { runId, stepType: "generate_story_package" },
              OR: [
                { artifactType: { in: ["story-package.phase", "story-package.episode.draft"] } },
                { artifactType: "story-package.completed", refId: runId },
              ],
            },
            {
              step: { runId, stepType: "generate_original_episode" },
              artifactType: { in: continuationTypes },
            },
          ],
        },
        select: { artifactType: true, refId: true, payload: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
      events: {
        where: {
          type: { in: ["request_running", "request_succeeded", "request_failed"] },
          payload: { path: ["requestType"], equals: "story_package.phase" },
        },
        select: { type: true, stepId: true, payload: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
  if (!run) return null;
  if (run.workflowType === "original-episode-generation") {
    // A later failed attempt must not displace a validated script from this run.
    const latestFirst = run.artifacts.slice().reverse();
    for (const type of continuationTypes) {
      for (const artifact of latestFirst) {
        if (artifact.artifactType !== type) continue;
        const items = renderEpisode(row(row(artifact.payload).episode), locale);
        if (!items.length) continue;
        const draft = type === "original.episode.draft";
        const n = run.episode?.episodeNumber;
        const label = locale === "en"
          ? [n && `Episode ${n}`, draft ? "Draft for review" : "Script"].filter(Boolean).join(" · ")
          : [n && `第 ${n} 集`, draft ? "草稿待校对" : "续写正文"].filter(Boolean).join(" · ");
        return { sections: [{ id: "episode", label, items }] };
      }
    }
    return { sections: [] };
  }
  // A complete, validated first episode always wins over an earlier repair draft.
  const phases: SavedPhase[] = [
    ...run.artifacts.filter(item => item.artifactType === "story-package.episode.draft"),
    ...run.artifacts.filter(item => item.artifactType === "story-package.phase"),
  ];
  const completed = run.artifacts.find(item => item.artifactType === "story-package.completed");
  const id = completedStoryPackageId(completed?.payload);
  if (run.status === "succeeded" && id) {
    const deliverable = await prisma.productionDeliverable.findFirst({
      where: { id, userId, projectId, deliverableType: "story_bible" },
      select: { payload: true },
    });
    // The saved episode includes final timing and camera changes. Reuse the combined
    // episode renderer without changing the checkpoints used when resuming a task.
    const final = StoryPackageFirstEpisodeSchema.safeParse(row(deliverable?.payload).storyPackage);
    if (final.success) phases.push({ refId: null, payload: { data: final.data } });
  }
  const progress = renderStoryProgress(phases, run.events.filter(event => event.type !== "request_failed"), locale);
  if (run.status !== "failed") return progress;
  const attempt = run.stepAttempts[0];
  const started = attempt?.startedAt;
  if (!started || started < run.queuedAt) return progress;
  const failure = run.events.findLast(event =>
    event.type === "request_failed" && event.stepId === attempt.stepId && event.createdAt >= started,
  );
  const failedPhase = scalar(row(failure?.payload).targetId);
  return failedPhase ? { ...progress, failedPhase } : progress;
}

// Read each saved field independently. In particular a registry entry has no visual
// design yet, and the episode draft exists before any of its scene prompts do.
function row(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

function rows(value: unknown) {
  return Array.isArray(value) ? value.map(row) : [];
}

function scalar(value: unknown) {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" ? String(value) : "";
}

function number(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function lines(...values: string[]) {
  return values.filter(Boolean).join("\n");
}

type Label = [field: string, zh: string, en: string];

// Explicit projection prevents a trace, provider input or a future object field
// from being serialized into the text that can be copied out of the studio.
function fields(locale: Locale, source: Row, labels: Label[]) {
  return lines(...labels.map(([key, zh, en]) => {
    const value = source[key];
    const text = Array.isArray(value)
      ? value.map(scalar).filter(Boolean).join(locale === "zh" ? "、" : ", ")
      : scalar(value);
    return text ? `${locale === "zh" ? zh : en}  ${text}` : "";
  }));
}

function renderPlan(data: Row, locale: Locale): StoryProgressItem {
  const en = locale === "en";
  const format = row(data.format);
  const audience = row(data.whyWatch);
  const world = rows(data.worldRules).map(rule => [scalar(rule.rule), scalar(rule.consequence)].filter(Boolean).join(" → "));
  const volumes = rows(data.volumes).map(volume => lines(
    [en ? `Part ${scalar(volume.volume)}` : `第 ${scalar(volume.volume)} 卷`, scalar(volume.title), scalar(volume.episodeRange)].filter(Boolean).join(" · "),
    scalar(volume.synopsis),
    fields(locale, volume, [
      ["phaseGoal", "阶段目标", "Goal"],
      ["informationRelease", "揭示信息", "Revelations"],
      ["distinctiveness", "本卷特点", "Distinctive features"],
      ["climax", "高潮", "Climax"],
      ["endingHook", "卷尾悬念", "Ending hook"],
    ]),
  ));
  const early = rows(audience.earlyEpisodes).map(item => [
    en ? `Episode ${scalar(item.episodeNumber)}` : `第 ${scalar(item.episodeNumber)} 集`,
    scalar(item.moment), scalar(item.questionRaised),
  ].filter(Boolean).join(" · "));

  return {
    id: "plan",
    title: scalar(data.title) || (en ? "Series plan" : "全剧设定"),
    text: [
      scalar(data.logline),
      scalar(data.synopsis),
      lines(
        [
          format.episodeCount ? scalar(format.episodeCount) + (en ? " episodes" : " 集") : "",
          format.episodeDurationSeconds ? scalar(format.episodeDurationSeconds) + (en ? "s each" : " 秒/集") : "",
          scalar(format.structure), scalar(format.aspectRatio),
          format.artStyle ? getProjectArtStyleLabel(scalar(format.artStyle), locale) : "",
        ].filter(Boolean).join(" · "),
        fields(locale, row(data.resolvedSetup), [
          ["audience", "受众", "Audience"],
          ["characters", "人物设定", "Character direction"],
          ["eras", "时代", "Era"],
          ["hooks", "核心看点", "Core hooks"],
        ]),
        fields(locale, data, [
          ["coreAppeal", "故事看点", "Story appeal"],
          ["emotionalCurve", "情绪曲线", "Emotional arc"],
        ]),
      ),
      scalar(data.backgroundSetting),
      world.length ? lines(en ? "World rules" : "世界规则", ...world) : "",
      ...volumes,
      early.length ? lines(en ? "Opening episodes" : "开篇看点", ...early, scalar(audience.nonInterchangeabilityReason)) : "",
      fields(locale, data, [["creativeProhibitions", "创作禁区", "Creative limits"]]),
    ].filter(Boolean).join("\n\n"),
  };
}

function renderOutlines(batches: Row[], locale: Locale) {
  const en = locale === "en";
  const episodes = new Map<number, Row>();
  const hooks = new Map<number, Row>();
  const clues = new Map<string, { n: number; clue: Row }>();
  const reversals = new Map<string, Row>();
  for (const batch of batches) {
    const outlines = rows(batch.episodeOutlines);
    for (const item of outlines) {
      const n = number(item.episodeNumber);
      if (n) episodes.set(n, item);
    }
    for (const hook of rows(batch.hooks)) {
      const n = number(hook.episodeNumber);
      if (n) hooks.set(n, hook);
    }
    // A later batch may resolve a clue planted in an earlier episode.
    for (const clue of rows(batch.foreshadowing)) {
      const n = Number(scalar(clue.introducedAt).match(/\d+/)?.[0]) || number(outlines[0]?.episodeNumber);
      if (n) clues.set(`${n}-${scalar(clue.clue)}`, { n, clue });
    }
    for (const item of rows(batch.reversals))
      reversals.set(`${scalar(item.episodeNumber)}-${scalar(item.reveal)}`, item);
  }
  return [...episodes].sort(([a], [b]) => a - b).flatMap(([n, episode]) => {
    const hook = hooks.get(n);
    const episodeLabel = en ? `Episode ${n}` : `第 ${n} 集`;
    const text = lines(
      scalar(episode.summary),
      fields(locale, episode, [
        ["endingHook", "集尾悬念", "Ending hook"],
        ["plantedClue", "埋下线索", "Planted clue"],
        ["payoff", "线索回收", "Payoff"],
      ]),
      hook?.hook !== episode.endingHook ? fields(locale, hook ?? {}, [["hook", "悬念", "Hook"]]) : "",
      fields(locale, hook ?? {}, [
        ["questionRaised", "引出问题", "Open question"],
        ["promisedPayoff", "后续揭晓", "Promised payoff"],
      ]),
      ...[...clues.values()].filter(item => item.n === n).map(({ clue }) => fields(locale, clue, [
        ["clue", "伏笔", "Foreshadowing"],
        ["introducedAt", "埋设时间", "Introduced"],
        ["introducedForm", "埋设方式", "Introduction"],
        ["payoffAt", "回收时间", "Payoff timing"],
        ["payoff", "回收内容", "Resolution"],
      ])),
      ...[...reversals.values()].filter(item => item.episodeNumber === n)
        .map(item => fields(locale, item, [["setup", "反转铺垫", "Setup"], ["reveal", "反转", "Reveal"]])),
    );
    return text ? [{ id: `outline-${n}`, title: [episodeLabel, scalar(episode.title)].filter(Boolean).join(" · "), text }] : [];
  });
}

const assetLabels = {
  characters: [
    ["role", "身份", "Role"],
    ["tags", "特征", "Traits"],
    ["ageAndAppearance", "年龄与外貌", "Age and appearance"],
    ["personality", "性格", "Personality"],
    ["motivation", "动机", "Motivation"],
    ["arc", "人物弧光", "Character arc"],
    ["relationships", "人物关系", "Relationships"],
    ["voiceStyle", "语言风格", "Voice"],
    ["speakingTell", "口头习惯", "Speech patterns"],
    ["signatureDetail", "标志细节", "Signature detail"],
    ["pressureBehavior", "压力下的表现", "Under pressure"],
    ["addressingRules", "称呼", "Forms of address"],
  ],
  locations: [
    ["type", "类型", "Type"],
    ["spatialRules", "空间规则", "Spatial rules"],
    ["atmosphere", "氛围", "Atmosphere"],
    ["reusableActions", "可复用动作", "Reusable blocking"],
  ],
  props: [
    ["type", "类型", "Type"],
    ["appearance", "外观", "Appearance"],
    ["capabilities", "作用", "Capabilities"],
    ["limits", "限制", "Limits"],
    ["costOrConsequence", "代价与后果", "Cost and consequences"],
  ],
} satisfies Record<string, Label[]>;

function renderAsset(kind: keyof typeof assetLabels, name: string, asset: Row, locale: Locale): StoryProgressItem {
  const text = [
    scalar(asset.storyFunction),
    fields(locale, asset, [
      ...assetLabels[kind],
      ["firstAppearanceEpisode", "首次出场集数", "First episode"],
      ["keyEpisodes", "关键集数", "Key episodes"],
    ]),
    fields(locale, asset, [["imagePrompt", "画面提示词", "Image prompt"]]),
    fields(locale, row(asset.visualProfile), [
      ["visualIdentity", "主体外观", "Visual identity"],
      ["shapeAndStructure", "形体与结构", "Form and structure"],
      ["surfaceAndStyling", "造型与材质", "Styling and materials"],
      ["colorPalette", "配色", "Palette"],
      ["lightingAndPresentation", "光线与呈现", "Lighting and presentation"],
      ["signatureDetails", "识别细节", "Signature details"],
      ["consistencyRules", "一致性要求", "Consistency"],
      ["negativePrompt", "排除项", "Negative prompt"],
      ["inferenceNotes", "推断依据", "Inference notes"],
    ]),
  ].filter(Boolean).join("\n\n");
  return { id: `${kind}-${name}`, title: name, text };
}

function sceneTitle(n: number, scene: Row, locale: Locale) {
  return [locale === "zh" ? `第 ${n} 场` : `Scene ${n}`, scalar(scene.heading)].filter(Boolean).join(" · ");
}

function renderEpisode(episode: Row, locale: Locale) {
  const en = locale === "en";
  const scenes = rows(episode.scenes);
  return scenes.flatMap((scene, index) => {
    const n = number(scene.sceneNumber);
    if (!n) return [];
    const dialogue = rows(scene.dialogue).map(line =>
      [scalar(line.speaker), scalar(line.line)].filter(Boolean).join(en ? ": " : "："));
    const text = [
      index === 0 ? lines(scalar(episode.title), scalar(episode.synopsis)) : "",
      lines(
        [scalar(scene.location), scene.durationSeconds ? scalar(scene.durationSeconds) + (en ? "s" : " 秒") : ""].filter(Boolean).join(" · "),
        fields(locale, scene, [["characters", "出场", "Cast"], ["props", "道具", "Props"]]),
      ),
      scalar(scene.action),
      lines(...dialogue),
      fields(locale, scene, [["camera", "镜头", "Camera"], ["sound", "声音", "Sound"], ["endState", "场末状态", "End state"]]),
      index === scenes.length - 1 ? fields(locale, episode, [["endingHook", "集尾悬念", "Ending hook"]]) : "",
    ].filter(Boolean).join("\n\n");
    return text ? [{ id: `scene-${n}`, title: sceneTitle(n, scene, locale), text }] : [];
  });
}

function displaySecond(value: unknown) {
  return typeof value === "number" ? String(Math.round(value * 10) / 10) : "";
}

function readableVideoPrompt(prompt: string) {
  const text = prompt
    .replace(/^(?:(?:参考图槽位（待绑定）|Reference slots \(awaiting binding\))[:：][^\n]*\n)+/iu, "")
    .replace(/^(?:按表演顺序配音，不显示字幕|Spoken dialogue in performance order, no subtitles)\r?\n/gmu, "")
    .replace(/^第\d+句【([^】\n]+)】(?=“)/gmu, "$1：")
    .replace(/^Line \d+ \[([^\]\n]+)\] (?=“)/gmu, "$1: ");
  // Retimed checkpoints store millisecond precision. Dialogue can itself mention a time.
  return text.split(/(“[^”]*”|「[^」]*」|"[^"]*")/gu).map((part, index) => index % 2 ? part : part
    .replace(/(\d+(?:\.\d+)?)(?:\s*(?:至|到|[-–—~]|to)\s*(\d+(?:\.\d+)?))?\s*(秒|seconds?\b|s\b)/giu,
      (_, start, end, unit) => displaySecond(Number(start))
        + (end ? "–" + displaySecond(Number(end)) : "")
        + (unit === "秒" ? " 秒" : "s")),
  ).join("").trim();
}

function renderDesign(n: number, scene: Row, value: Row, locale: Locale): StoryProgressItem {
  const design = row(value.productionDesign);
  const en = locale === "en";
  const video = readableVideoPrompt(scalar(value.videoPrompt));
  const beats = [...rows(design.motionBeats), ...rows(design.sfxCues), ...rows(design.vfxCues)]
    .flatMap(beat => {
      const time = beat.atSecond != null
        ? displaySecond(beat.atSecond)
        : [beat.startSecond, beat.endSecond].map(displaySecond).filter(Boolean).join("–");
      const cue = [beat.description, beat.action, beat.camera].map(scalar).filter(Boolean);
      if (!cue.length || (video.includes(time) && cue.every(detail => video.includes(detail)))) return [];
      return [[time && time + (en ? "s" : " 秒"), scalar(beat.category), ...cue].filter(Boolean).join(" · ")];
    });
  const text = [
    fields(locale, value, [["imagePrompt", "画面提示词", "Image prompt"]]),
    video ? (en ? "Video prompt  " : "视频提示词  ") + video : "",
    fields(locale, row(design.photography), [
      ["camera", "运镜", "Camera"],
      ["cameraPosition", "机位", "Position"],
      ["focalLength", "焦距", "Focal length"],
      ["lighting", "光线", "Lighting"],
      ["composition", "构图", "Composition"],
      ["depthOfField", "景深", "Depth of field"],
      ["colorTone", "色调", "Color tone"],
    ]),
    lines(...rows(design.acting).map(actor =>
      [actor.name, actor.emotion, actor.action, actor.expression].map(scalar).filter(Boolean).join(" · "))),
    lines(...new Set(beats)),
  ].filter(Boolean).join("\n\n");
  return { id: `design-${n}`, title: sceneTitle(n, scene, locale), text };
}

// Design responses intentionally omit the scene number. The persisted request
// links a phase fingerprint to the supplied scene even if a retry skips scenes.
function sceneNumbers(events: { payload: unknown }[]) {
  const numbers = new Map<string, number>();
  for (const event of events) {
    const payload = row(event.payload);
    const matched = scalar(payload.targetId).match(/^(?:场次视听设计|Scene design)\s+(\d+)$/i);
    if (!matched) continue;
    const ref = scalar(payload.inputHash) || scalar(payload.requestId).replace(/^story-package:/, "");
    if (ref) numbers.set(ref, Number(matched[1]));
  }
  return numbers;
}

export function renderStoryProgress(
  artifacts: SavedPhase[],
  events: { payload: unknown }[],
  locale: Locale,
): StoryProgress {
  const scenesByRef = sceneNumbers(events);
  let plan: StoryProgressItem | undefined;
  const outlineBatches = new Map<number, Row>();
  const assets = { characters: new Map<string, Row>(), locations: new Map<string, Row>(), props: new Map<string, Row>() };
  let episode: Row = {};
  const designs = new Map<number, Row>();
  let nextScene = 1;

  for (const { refId, payload } of artifacts) {
    const data = row(row(payload).data);
    if (scalar(data.title) || scalar(data.synopsis)) plan = renderPlan(data, locale);
    if (Array.isArray(data.episodeOutlines)) {
      const start = number(row(data.episodeOutlines[0]).episodeNumber);
      if (start) outlineBatches.set(start, data);
    }
    for (const kind of ["characters", "locations", "props"] as const) {
      for (const asset of rows(data[kind])) {
        const name = scalar(asset.name);
        if (!name) continue;
        const saved = assets[kind].get(name);
        if (saved?.imagePrompt && !asset.imagePrompt) continue;
        assets[kind].set(name, { ...saved, ...asset });
      }
    }

    const draft = row(data.firstEpisode);
    if (Array.isArray(draft.scenes) && draft.scenes.length) {
      episode = draft;
      designs.clear();
      nextScene = 1;
      for (const scene of rows(draft.scenes)) {
        const n = number(scene.sceneNumber);
        if (n && (scalar(scene.imagePrompt) || scalar(scene.videoPrompt))) designs.set(n, scene);
      }
    }
    if (scalar(data.imagePrompt) || scalar(data.videoPrompt)) {
      const n = scenesByRef.get(refId ?? "") ?? number(data.sceneNumber) ?? nextScene;
      designs.set(n, data);
      nextScene = n + 1;
    }
  }

  const sections: StoryProgressSection[] = [];
  const scenes = rows(episode.scenes);
  for (const id of sectionOrder) {
    let items: StoryProgressItem[];
    switch (id) {
      case "plan":
        items = plan ? [plan] : [];
        break;
      case "outlines":
        items = renderOutlines([...outlineBatches.values()], locale);
        break;
      case "episode":
        items = renderEpisode(episode, locale);
        break;
      case "designs":
        items = [...designs].sort(([a], [b]) => a - b).map(([n, value]) =>
          renderDesign(n, scenes.find(scene => scene.sceneNumber === n) ?? {}, value, locale));
        break;
      default:
        items = [...assets[id]].map(([name, asset]) => renderAsset(id, name, asset, locale));
    }
    if (items.length) sections.push({ id, items });
  }
  return { sections };
}
