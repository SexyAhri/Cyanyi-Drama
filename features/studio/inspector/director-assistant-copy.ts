import type { StudioAgentContext, StudioLocale } from "../types";

export const directorAssistantCopy = {
  "zh-CN": {
    title: "导演助手",
    description: "读取项目资料，提供创作建议并推进制作。",
    ask: "检查项目、讨论修改建议，或提出制作操作…",
    askAsset: "检查资产设定、参考图与使用情况，或给出修改建议…",
    assetHint: "修改资产设定请到资产编辑页，助手可以帮你起草。",
    send: "发送",
    selected: "当前选择",
    noSelection: "未选中对象",
    messages: "导演助手对话",
    model: "助手模型",
    working: "正在整理建议",
    empty: "这集，想怎么拍？",
    emptyCanvas: "从这个画面开始",
    canvas: "画布创作",
    episode: "整集",
    project: "项目",
    context: "当前上下文",
    inputHint: "Enter 发送 · Shift + Enter 换行",
    approvalHint: "修改会先展示，确认后执行",
    errorTitle: "回复未完成",
    errorDetails: "查看错误详情",
    errorRecovery: "你的输入已保留，可以调整后重新发送。",
    jump: "回到最新回复",
    draft: "填入输入框",
    needsApproval: "有操作待确认",
    noModel: "尚未选择模型",
    target: "修改目标",
    editShot: "编辑镜头内容",
    pickTarget: "选择镜头或画布节点",
    noTargets: "先在画布添加镜头或节点",
    targetHint: "点击画布卡片或在此选择，再输入修改要求。",
  },
  en: {
    title: "Director assistant",
    description: "Review project data, develop ideas, and advance production.",
    ask: "Review the project, discuss edits, or propose a production step…",
    askAsset: "Review asset settings, references and usage, or suggest changes…",
    assetHint: "The assistant can suggest changes. Apply asset edits in the asset editor.",
    send: "Send",
    selected: "Selected",
    noSelection: "No object selected",
    messages: "Director conversation",
    model: "Assistant model",
    working: "Preparing suggestions",
    empty: "How should this episode unfold?",
    emptyCanvas: "Start with this frame",
    canvas: "Canvas",
    episode: "Episode",
    project: "Project",
    context: "Current context",
    inputHint: "Enter to send · Shift + Enter for a new line",
    approvalHint: "Review changes before they are applied",
    errorTitle: "Reply interrupted",
    errorDetails: "View error details",
    errorRecovery: "Your input is preserved. Edit it and send again.",
    jump: "Jump to latest reply",
    draft: "Add to composer",
    needsApproval: "Action awaiting approval",
    noModel: "Select a model",
    target: "Editing target",
    editShot: "Edit shot details",
    pickTarget: "Choose a shot or canvas node",
    noTargets: "Add a shot or node to the canvas first",
    targetHint:
      "Select a canvas card or choose here, then describe your changes.",
  },
} as const;

export function getDirectorComposerCopy(
  context: StudioAgentContext,
  locale: StudioLocale,
  discussionOnly = false,
) {
  const text = directorAssistantCopy[locale];
  const assetSelected = ["character", "location", "prop"].includes(
    context.selection?.kind ?? "",
  );
  return {
    placeholder: assetSelected ? text.askAsset : discussionOnly
      ? locale === "en" ? "What would you like to explore or improve?" : "想推敲哪段剧情、人物或镜头？"
      : text.ask,
    hint: assetSelected ? text.assetHint : null,
  };
}

export function getDirectorSuggestions(
  context: StudioAgentContext,
  locale: StudioLocale,
) {
  const t = (zh: string, en: string) => (locale === "en" ? en : zh);
  if (
    ["character", "location", "prop"].includes(context.selection?.kind ?? "")
  )
    return [
      {
        title: t("完善形象", "Refine appearance"),
        prompt: t(
          "根据当前选中的角色或场景设定，给出具体的形象与风格建议。",
          "Suggest concrete appearance and style improvements from the selected asset's available description.",
        ),
      },
      {
        title: t("检查使用", "Check usage"),
        prompt: t(
          "检查当前资产是否选好了参考图片，以及哪些镜头或节点正在引用它，给出下一步建议。",
          "Check the selected asset's reference image and which shots or nodes use it. Suggest the next step.",
        ),
      },
      {
        title: t("如何复用", "Reuse this asset"),
        prompt: t(
          "告诉我怎么把当前角色或场景用于镜头，并在后续画面中保持一致。",
          "Explain how to use this character or location in shots and maintain consistency across later images.",
        ),
      },
    ];
  if (context.view === "canvas" && context.canvasNodeId)
    return [
      {
        title: t("完善画面", "Refine this frame"),
        prompt: t(
          "分析当前选中的节点及其引用，建议如何改善构图、人物表演和画面一致性。先给出建议。",
          "Review the selected node and its references. Suggest improvements to composition, performance, and visual consistency.",
        ),
      },
      {
        title: t("调整提示词", "Refine the prompt"),
        prompt: t(
          "请为当前选中节点提出一版更自然、动作更连贯的提示词草稿，保留角色和场景设定，展示修改前后供我确认。",
          "Propose a more natural, continuous prompt for the selected node. Preserve the characters and setting, and show the changes for review.",
        ),
      },
      {
        title: t("检查引用", "Check references"),
        prompt: t(
          "检查当前节点的角色、场景、首尾帧和台词音频引用，说明有没有缺失或不兼容的输入。",
          "Check the selected node's characters, setting, frames, and dialogue references for missing or incompatible inputs.",
        ),
      },
    ];
  if (context.view === "canvas") return [
    { title: t("梳理画布", "Review canvas"), prompt: t("按当前画布中能读取的节点梳理制作顺序，指出需要补齐的引用。", "Review the available canvas nodes and missing references in production order.") },
    { title: t("检查一致性", "Check consistency"), prompt: t("对照已保存的人物设定、画风和镜头，找出需要统一的地方。", "Compare the saved characters, visual style and available shots for consistency.") },
    { title: t("下一步怎么拍", "Plan the next shot"), prompt: t("根据本集已有内容，给我一版可执行的拍摄顺序和第一镜的构图。", "Use the available episode material to suggest a shooting order and opening composition.") },
  ];
  if (!context.episodeId && !context.selection && context.stageId !== "writing") return [
    { title: t("梳理全剧进度", "Series progress"), prompt: t("根据项目内可见的集数、制作资料和任务，按优先级列出接下来要处理的事。", "Review available episodes, production records and tasks. Prioritize the next steps for the series.") },
    { title: t("检查跨集一致性", "Continuity across episodes"), prompt: t("对照可见的分集资料和人物设定，找出跨集衔接中需要核对的地方，标明缺失的资料。", "Compare available episode outlines and character details. Flag continuity issues and gaps in the records.") },
    { title: t("统一全剧画风", "Series visual direction"), prompt: t("从项目画风和已有角色、场景出发，整理一版可跨集复用的色彩、灯光和服化道建议。", "Use the project style and available cast and settings to suggest consistent colour, lighting, costume and prop choices.") },
  ];
  if (context.stageId === "writing") {
    const scene = context.selection?.kind === "clip";
    return [
      {
        title: scene ? t("推敲这场戏", "Shape this scene") : t("试写两种开场", "Try two openings"),
        prompt: scene
          ? t("对照当前场次，找出人物目的和冲突升级的转折。试写一版更有张力的动作和对白，先放在对话里。", "Identify the objective and turning point of this scene. Draft more tense action and dialogue in the chat.")
          : t("结合已有正文或剧本设定，试写两种不同的开场。各用一段动作和对白，说明哪种更能留住观众。", "Draft two different openings using the script or setup. Give action and dialogue for each and explain which holds attention better."),
      },
      { title: t("理清人物动机", "Trace motivations"), prompt: t("主角最想得到什么？谁会阻止，代价是什么？用一场戏让两个人的动机正面相撞。", "What does the lead want, who resists and at what cost? Draft a scene where their motives collide.") },
      { title: t("打磨结尾悬念", "Sharpen the ending"), prompt: t("根据目前的冲突设计一个由人物选择引发的结尾悬念，再给一个更克制的备选。", "Design an ending hook driven by a character decision and suggest a subtler alternative.") },
    ];
  }
  if (context.stageId === "assets") return [
    { title: t("找出缺图资产", "Find missing visuals"), prompt: t("按本集的出场情况，列出尚缺可用图片的角色、场景、道具，并说明检查范围。", "List characters, locations and props missing usable images, in appearance order. State the available coverage.") },
    { title: t("统一角色造型", "Align character looks"), prompt: t("结合项目画风，比较主要角色的外观、衣着和辨识度，给出可直接使用的造型描述。", "Compare the main cast’s clothes and silhouettes against the project style. Draft distinct visual descriptions.") },
    { title: t("整理场景和道具", "Plan environments and props"), prompt: t("列出可跨镜头复用的场景与关键道具，指出哪些状态变化需要另做一版。", "Identify recurring locations and props. Which state changes require a new version?") },
  ];
  if (context.stageId === "delivery") return [
    { title: t("导出前检查", "Preflight the cut"), prompt: t("按当前保存的时间线、镜头和声音状态，列出导出前需要处理的缺口，区分阻塞项和可选改进。", "Check the saved timeline, shot and audio records for export blockers and optional improvements.") },
    { title: t("检查剪辑节奏", "Review edit pacing"), prompt: t("按已有镜头时长和剧情转折，建议哪里可以缩短，哪里值得留白。请标出对应镜号。", "Use recorded shot lengths and story turns to suggest cuts and pauses by shot number.") },
    { title: t("核对字幕和声音", "Check subtitles and audio"), prompt: t("对照台词、字幕时间和配音记录，找出可能错位或遗漏的地方。", "Cross-check dialogue, subtitle times and voice records for gaps or timing issues.") },
  ];
  if (context.stageId === "storyboard" || context.stageId === "shots")
    return [
      {
        title: context.stageId === "storyboard" ? t("调整景别与构图", "Framing and composition") : t("镜头动作与表演", "Movement and performance"),
        prompt: t(
          "根据当前镜头与已有制作状态，给出构图、镜头运动和人物表演建议。",
          "Suggest composition, camera movement, and performance for the current shot, using the available production state.",
        ),
      },
      {
        title: t("衔接检查", "Continuity review"),
        prompt: t(
          "检查当前可见的镜头衔接信息，指出角色位置、动作、视线和场景连续性需要确认的地方。没有数据的部分请明确说明。",
          "Review available shot continuity: position, movement, eyelines, and setting. Identify missing information explicitly.",
        ),
      },
      {
        title: context.selection?.metadata?.mediaKind === "image" ? t("打磨首帧提示词", "First frame prompt") : t("打磨视频提示词", "Video prompt"),
        prompt: context.selection?.metadata?.mediaKind === "image"
          ? t("按当前镜头起始状态写一版首帧图片提示词，明确人物位置、视线和光线。", "Draft a first-frame prompt from the shot’s start state with positions, eyelines and light.")
          : t("将当前镜头的动作拆成有时间顺序的提示词，保持人物、场景与首尾状态一致。", "Draft a time-ordered motion prompt preserving characters, setting and start and end states."),
      },
    ];
  if (context.stageId === "audio")
    return [
      {
        title: t("台词表演", "Dialogue performance"),
        prompt: t(
          "根据当前可见的台词与镜头信息，给出演员语气、停顿与节奏建议。",
          "Suggest delivery, pauses, and pacing from the available dialogue and shot information.",
        ),
      },
      {
        title: t("口型检查", "Lip sync review"),
        prompt: t(
          "检查当前声音阶段可见的任务与素材状态，说明口型生成还缺什么，特别关注说话人与台词对应。",
          "Review the audio stage for lip sync prerequisites, especially speaker and dialogue alignment.",
        ),
      },
      {
        title: t("失败原因", "Review failures"),
        prompt: t(
          "分析声音阶段失败任务的可见错误，并建议下一步。",
          "Explain visible errors in failed audio tasks and suggest next steps.",
        ),
      },
    ];
  return [
    {
      title: t("制作进度", "Production status"),
      prompt: t(
        "总结当前剧集与阶段的制作进度，指出接下来最应该处理的事情。",
        "Summarize this episode's production state and recommend the next step.",
      ),
    },
    {
      title: t("创作建议", "Creative direction"),
      prompt: t(
        "根据当前项目、阶段和选中对象，给出具体的创作建议；缺少的信息请说明。",
        "Give concrete creative advice from the current project, stage, and selection. Identify missing information.",
      ),
    },
    {
      title: t("检查问题", "Review issues"),
      prompt: t(
        "检查当前阶段的失败、阻塞和待确认内容，给出处理顺序。",
        "Review failures, blockers, and pending decisions in this stage, and prioritize them.",
      ),
    },
  ];
}
