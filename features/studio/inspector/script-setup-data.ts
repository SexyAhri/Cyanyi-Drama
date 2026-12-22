import type { StorySetup } from "@/lib/studio/production-input";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { StudioLocale } from "../types";

export const DEFAULT_SETUP: StorySetup = {
  genres: [], audience: [], characters: [], eras: [], hooks: [],
  episodeCount: 20, structure: "自动适配", storyIdea: "", artStyle: "realistic",
};

export const scriptChoices = {
  genres: {
    玄幻修仙: "Cultivation", 都市现实: "Urban life", 古装言情: "Period romance", 悬疑推理: "Mystery",
    科幻冒险: "Sci-fi adventure", 喜剧: "Comedy", 家庭伦理: "Family drama", 武侠江湖: "Wuxia",
    乡村种田: "Rural life", 年代生活: "Period drama", 奇幻童话: "Fairy tale", 青春校园: "Coming of age",
    轻喜爱情: "Romcom", 历史传奇: "Historical epic", 犯罪谍战: "Crime & espionage", 末世生存: "Survival",
    末世科幻: "Post-apocalyptic sci-fi", 惊悚怪谈: "Supernatural", 社会纪实: "Social realism", 女性成长: "Women's lives",
    职场行业: "Workplace", 宫廷权谋: "Court intrigue", 公路旅行: "Road movie", 医疗法庭: "Medical & legal",
    音乐歌舞: "Musical", 体育竞技: "Sports", 动物自然: "Nature", 美食治愈: "Food & comfort", 主旋律: "Public service",
    民俗传说: "Folklore", 文旅非遗: "Living heritage", 赛博朋克: "Cyberpunk", 日常群像: "Slice of life",
  },
  audience: {
    泛人群: "General", 女频: "Female-led", 男频: "Male-led", 合家欢: "Family", 青年: "Young adults",
    银发: "Older viewers", 出海: "International", 亲子: "Parents & kids", 职场人群: "Professionals",
    悬疑爱好者: "Mystery fans", 动漫观众: "Animation fans", 垂类受众: "Niche audiences",
  },
  eras: {
    现代: "Present day", 古代: "Ancient", 架空: "Imagined world", 民国: "Republican China", 近未来: "Near future",
    末世: "Post-apocalyptic", 上古神话: "Mythic age", 唐宋: "Tang & Song", 明清: "Ming & Qing", 蒸汽时代: "Steam age",
    "年代（60-70）": "1960s–70s", "年代（80-90）": "1980s–90s", 千禧年代: "2000s", 当代乡村: "Rural present",
    星际时代: "Interstellar", 平行世界: "Parallel world", 多时空穿越: "Time travel", 无明确年代: "Timeless",
  },
  characters: {
    小人物: "Underdog", 打工人: "Employee", 女强: "Independent woman", 不完美成长型: "Flawed hero",
    专业型: "Expert", 双强: "Equal partners", 群像: "Ensemble", 亦敌亦友: "Rivals & allies", 破裂的搭档: "Estranged partners",
    返乡青年: "Homecomer", 创业者: "Founder", 非遗传人: "Artisan", 侦探: "Detective", 记者: "Reporter",
    运动员: "Athlete", 厨师: "Chef", 成年学徒: "Apprentice", 异乡人: "Outsider", 退休老人: "Retiree", 天才: "Prodigy",
    腹黑: "Schemer", 黑莲花: "Hidden villain", 忠犬: "Loyal ally", 病娇: "Obsessive", 福宝: "Lucky charm", 大小姐: "Heiress",
    少爷: "Young heir", 王爷: "Prince", 王妃: "Princess", 皇帝: "Sovereign", 将军: "General", 修士: "Cultivator",
    龙王: "Dragon king", 医者: "Healer", 律师: "Lawyer", 警察: "Officer", 教师: "Teacher", 模特: "Model",
    人工智能: "AI", 非人主角: "Nonhuman lead", 不可靠证人: "Unreliable witness",
  },
  hooks: {
    隐藏身份: "Secret identity", 规则禁忌: "Forbidden rules", 双向救赎: "Mutual healing", 真爽成长: "Earned growth",
    时间循环: "Time loop", 先婚后爱: "Marriage first", 单元解谜: "Puzzle cases", 两难抉择: "Moral dilemma",
    限时任务: "Ticking clock", 记忆交易: "Traded memories", 代际和解: "Reconciliation", 失落的手艺: "Lost craft",
    身份互换: "Body swap", 群像时代切片: "Ensemble vignettes", 亲历行业细节: "Insider details", 器物金手指: "Magic artifact",
    收集升级: "Level up", 基建生存: "Rebuilding", 专业碾压: "Expertise wins", 马甲大佬: "Secret expert",
    重生复仇: "Second chance", 团宠被爱: "Found family", IP二创: "Reimagining", 穿越异世: "Another world",
    扮猪吃虎: "Hidden strength", 文化元素新用: "Heritage revived", 风格混搭: "Genre mash-up", 视觉奇观: "Spectacle",
    真假千金: "Switched heirs", 契约婚姻: "Contract marriage", 萌宝助攻: "Little matchmaker", 婆媳逆袭: "In-law rivalry",
    系统傍身: "Game system", 欢喜冤家: "Bickering couple", 普通人的处境: "Everyday struggles", 姐弟恋: "Age-gap romance",
    穿书: "Inside a book", 反向追凶: "Reverse whodunit", 复盘翻案: "Cold case", 意外同盟: "Unlikely allies",
  },
  tone: {
    温暖治愈: "Warm", 轻松幽默: "Playful", 热血昂扬: "Rousing", 克制写实: "Understated", 紧张压迫: "Tense",
    浪漫细腻: "Tender", 清冷诗意: "Poetic", 荒诞讽刺: "Satirical", 黑色幽默: "Dark comedy", 神秘诡谲: "Uncanny",
    苍凉悲壮: "Tragic", 怀旧: "Nostalgic", 甜中带涩: "Bittersweet", 欢快明亮: "Joyful",
  },
  pacing: {
    慢热递进: "Slow build", 张弛交替: "Alternating", 快节奏强冲突: "Fast conflict", 开场即危机: "Cold open",
    每集一转折: "Twist per episode", 留白长镜: "Long takes", 层层揭密: "Gradual reveal", 双线并进: "Dual timelines",
  },
  pointOfView: {
    主角限知: "Limited lead", 双主角交替: "Two leads", 群像多视角: "Ensemble", 第一人称: "First person",
    第三人称全知: "Omniscient", 不可靠叙述: "Unreliable narrator", 旁观者视角: "Observer", 伪纪录片: "Mockumentary",
  },
  ending: {
    完整收束: "Resolved", 开放结局: "Open", 阶段收束留续篇: "Season arc", 首尾呼应: "Full circle",
    反转揭晓: "Final twist", 有代价的胜利: "Costly victory", 温暖团圆: "Reunion", 悲剧: "Tragic",
  },
  structure: {
    自动适配: "Auto", 长线阶段式: "Long-running arcs", 三幕式: "Three acts", 五幕式: "Five acts",
    英雄旅程: "Hero’s journey", 平行结构: "Parallel", 交叉结构: "Interwoven", 非线性结构: "Nonlinear",
    环形结构: "Circular", 单元结构: "Episodic", 倒叙追因: "Reverse chronology", 起承转合: "Four movements",
  },
} as const;
export type ChoiceKey = keyof typeof scriptChoices;

export const setupLabels: Record<ChoiceKey, [string, string]> = {
  genres: ["题材", "Genres"], audience: ["目标受众", "Audience"], characters: ["角色设定", "Characters"],
  eras: ["时代背景", "Era"], hooks: ["核心看点", "Hooks"], tone: ["情绪基调", "Tone"],
  pacing: ["节奏", "Pacing"], pointOfView: ["叙事视角", "Point of view"], ending: ["结局方向", "Ending"],
  structure: ["剧本结构", "Structure"],
};

export function choiceLabel(key: ChoiceKey, value: string, locale: StudioLocale) {
  const options: Readonly<Record<string, string>> = scriptChoices[key];
  return locale === "en" && Object.hasOwn(options, value) ? options[value] : value;
}

type Inspiration = {
  title: string;
  titleEn: string;
  idea: string;
  ideaEn: string;
  image: string;
  settings: Pick<StorySetup, "genres" | "characters" | "eras" | "hooks" | "tone">;
};

// These are editable starting points, independent of the project's art direction.
export const SCRIPT_TRENDING_TOPICS: readonly Inspiration[] = [
  {
    title: "玄幻修仙逆袭", titleEn: "Cultivation comeback", image: "eastern-fantasy-3d",
    idea: "废灵根的守库人能听见残器的遗言。他替一把断剑送信，才知道自己的师父是百年前被抹去的宗主。",
    ideaEn: "A storekeeper can hear the last wishes of broken artifacts. Delivering a sword’s letter reveals the erased past of his master.",
    settings: {
      genres: ["玄幻修仙"],
      characters: ["修士", "小人物"],
      eras: ["架空"],
      hooks: ["器物金手指", "真爽成长"],
      tone: ["热血昂扬"],
    },
  },
  {
    title: "古代女频甜宠", titleEn: "The borrowed marriage", image: "soft-light-costume-romance",
    idea: "女账房与落魄世子假成亲，共查一笔失踪的赈粮。每揭开一层假账，就得向对方交代一个真秘密。",
    ideaEn: "A bookkeeper and a fallen heir fake a marriage to find stolen grain. Each discovery demands a true confession.",
    settings: {
      genres: ["古装言情", "悬疑推理"],
      characters: ["双强"],
      eras: ["古代"],
      hooks: ["先婚后爱", "契约婚姻"],
      tone: ["浪漫细腻"],
    },
  },
  {
    title: "现实职场成长", titleEn: "Workplace stories", image: "urban-realism",
    idea: "夜班骑手接手一家濒临关门的配送站。为了保住同事的饭碗，她得推翻自己曾经创下的速度纪录。",
    ideaEn: "A night courier takes over a failing depot. To save the team, she must overturn the speed record she set.",
    settings: {
      genres: ["都市现实", "职场行业"],
      characters: ["打工人", "女强"],
      eras: ["现代"],
      hooks: ["亲历行业细节", "普通人的处境"],
      tone: ["克制写实"],
    },
  },
  {
    title: "规则怪谈悬疑", titleEn: "The night shift", image: "dark-horror",
    idea: "旧旅馆规定夜班不得为熟人开门。停电那晚，门外父亲的声音说出了只有两人知道的暗号。",
    ideaEn: "An inn forbids the night clerk from opening the door to anyone familiar. During a blackout, a voice outside says the family password.",
    settings: {
      genres: ["惊悚怪谈", "悬疑推理"],
      characters: ["小人物"],
      eras: ["现代"],
      hooks: ["规则禁忌"],
      tone: ["神秘诡谲"],
    },
  },
  {
    title: "年代乡村种田", titleEn: "A village seed bank", image: "realistic",
    idea: "山村最后一间粮仓即将拆除，返乡农技员决定在春播前集齐散落各家的老种子，也慢慢拼出母亲的往事。",
    ideaEn: "An agronomist returns to save a seed bank before planting season. Each family’s seeds hold part of her mother’s story.",
    settings: {
      genres: ["乡村种田", "年代生活"],
      characters: ["返乡青年", "专业型"],
      eras: ["年代（80-90）"],
      hooks: ["收集升级", "代际和解"],
      tone: ["温暖治愈", "怀旧"],
    },
  },
  {
    title: "末世生存基建", titleEn: "The last greenhouse", image: "ultra-realistic-3d",
    idea: "漫长寒冬里，一名维修工要把废弃车站改成温室。仅有的一台发电机只能供给育苗床或附近的救援信标。",
    ideaEn: "A mechanic turns an abandoned station into a greenhouse. One generator must power either the seedlings or a rescue beacon.",
    settings: {
      genres: ["末世生存", "末世科幻"],
      characters: ["专业型", "群像"],
      eras: ["末世"],
      hooks: ["基建生存", "两难抉择"],
      tone: ["紧张压迫"],
    },
  },
  {
    title: "非遗国潮视觉", titleEn: "Fresco restorers", image: "chinese-mural",
    idea: "壁画修复师在颜料底层发现一支消失的舞谱。她与坚持传统的父亲决定在石窟封闭前完成最后一次演出。",
    ideaEn: "A restorer uncovers a forgotten dance beneath a fresco. She and her father have one chance to perform it before the cave closes.",
    settings: {
      genres: ["文旅非遗", "历史传奇"],
      characters: ["非遗传人"],
      eras: ["现代"],
      hooks: ["文化元素新用", "失落的手艺"],
      tone: ["清冷诗意"],
    },
  },
  {
    title: "重生复仇爽剧", titleEn: "The missing ledger", image: "cold-court-intrigue",
    idea: "重回被逐出宫的前一夜，掌印女官放弃了自证清白的机会，请当年的仇人一起追查失踪的账簿。",
    ideaEn: "Reliving the night before exile, a court official enlists her old enemy to find the missing ledger instead of pleading innocence.",
    settings: {
      genres: ["宫廷权谋"],
      characters: ["女强", "亦敌亦友"],
      eras: ["架空"],
      hooks: ["重生复仇", "意外同盟"],
      tone: ["紧张压迫"],
    },
  },
  {
    title: "仙门团宠日常", titleEn: "A tiny guardian", image: "fantasy-3d-animation",
    idea: "不会御剑的小徒弟收留了一只只吃噩梦的灵兽，从此全宗门最不肯说出口的烦恼都找上了他。",
    ideaEn: "An apprentice shelters a creature that eats nightmares and inherits the unspoken worries of the entire sect.",
    settings: {
      genres: ["玄幻修仙", "喜剧"],
      characters: ["成年学徒", "非人主角"],
      eras: ["架空"],
      hooks: ["团宠被爱"],
      tone: ["温暖治愈", "轻松幽默"],
    },
  },
  {
    title: "赛博记忆交易", titleEn: "Memory exchange", image: "cyberpunk-sci-fi",
    idea: "城市允许用记忆抵债。替人修补记忆的技师发现，三名陌生人都卖过她童年的同一个下午。",
    ideaEn: "Memories pay off debts. A memory technician finds three strangers have sold the same afternoon from her own childhood.",
    settings: {
      genres: ["科幻冒险", "赛博朋克"],
      characters: ["专业型"],
      eras: ["近未来"],
      hooks: ["记忆交易", "隐藏身份"],
      tone: ["神秘诡谲"],
    },
  },
  {
    title: "雨夜旧案", titleEn: "Rain on the harbour", image: "retro-hong-kong-cinema",
    idea: "末班渡轮即将停运。一名老警员在遗失物里发现了十年前结案时亲手销毁的录音带。",
    ideaEn: "On the final ferry crossing, a retired officer finds a tape he destroyed when a case closed ten years ago.",
    settings: {
      genres: ["犯罪谍战", "悬疑推理"],
      characters: ["警察", "退休老人"],
      eras: ["年代（80-90）"],
      hooks: ["复盘翻案"],
      tone: ["怀旧", "紧张压迫"],
    },
  },
  {
    title: "江湖小人物", titleEn: "A ferryman’s oath", image: "realistic-wuxia",
    idea: "一个不学武的渡船人答应把两名仇家送过江。江心起雾后，船上多出一柄失传已久的剑。",
    ideaEn: "A ferryman agrees to carry two enemies across a river. When the fog rolls in, a long-lost sword appears on deck.",
    settings: {
      genres: ["武侠江湖", "悬疑推理"],
      characters: ["小人物", "亦敌亦友"],
      eras: ["古代"],
      hooks: ["意外同盟", "隐藏身份"],
      tone: ["苍凉悲壮"],
    },
  },
  {
    title: "海边青春公路", titleEn: "Across the coast", image: "japanese-anime",
    idea: "毕业前，三位朋友沿海岸寻找十五年前被冲走的邮筒。寄出的最后一封信里写着他们不同版本的约定。",
    ideaEn: "Before graduation, three friends follow the coast in search of a lost mailbox and three versions of the same promise.",
    settings: {
      genres: ["青春校园", "公路旅行"],
      characters: ["群像"],
      eras: ["现代"],
      hooks: ["群像时代切片"],
      tone: ["甜中带涩"],
    },
  },
  {
    title: "银发暖心喜剧", titleEn: "The last repair shop", image: "stylized-3d",
    idea: "退休钟表匠开了一家只修旧物、不收钱的小店。来客要用一段难以开口的往事换一次修理。",
    ideaEn: "A retired clockmaker repairs beloved objects in exchange for a story the owner has never told.",
    settings: {
      genres: ["家庭伦理", "喜剧"],
      characters: ["退休老人"],
      eras: ["现代"],
      hooks: ["单元解谜", "代际和解"],
      tone: ["温暖治愈"],
    },
  },
  {
    title: "悬疑单元剧", titleEn: "Cases in the rain", image: "chinese-cool-mystery",
    idea: "一名记者追踪同一条被反复撤回的寻人启事。每个来认领启事的人，都讲出了不同的失踪者。",
    ideaEn: "A journalist tracks a missing-person notice that keeps getting withdrawn. Each caller describes a different person.",
    settings: {
      genres: ["悬疑推理", "社会纪实"],
      characters: ["记者", "不可靠证人"],
      eras: ["现代"],
      hooks: ["单元解谜", "反向追凶"],
      tone: ["克制写实"],
    },
  },
  {
    title: "奇幻民俗志", titleEn: "Tales of the river", image: "chinese-ink",
    idea: "江上送信人走过十二座渡口，送给亡者的信却一封封寄了回来。每封回信都会改变一条乡俗。",
    ideaEn: "A courier carries letters to the dead through twelve river towns. Each reply changes one local custom.",
    settings: {
      genres: ["民俗传说", "奇幻童话"],
      characters: ["异乡人"],
      eras: ["古代"],
      hooks: ["规则禁忌", "文化元素新用"],
      tone: ["清冷诗意"],
    },
  },
];

export function setupFromInspiration(current: StorySetup, topic: Inspiration, locale: StudioLocale) {
  const previous = SCRIPT_TRENDING_TOPICS.find(item =>
    item.idea === current.storyIdea.trim() || item.ideaEn === current.storyIdea.trim());
  const suggestion = locale === "en" ? topic.ideaEn : topic.idea;
  return {
    ...current,
    ...topic.settings,
    storyIdea: !current.storyIdea.trim() || previous ? suggestion : current.storyIdea,
  };
}

export function describeSetup(value: StorySetup, locale: StudioLocale) {
  const en = locale === "en";
  const constraints = value.productionConstraints;
  const time = constraints?.targetDurationSeconds;
  return [
    value.genres.map(item => choiceLabel("genres", item, locale)).join(" + "),
    value.episodeCount + (en ? " episodes" : " 集"),
    time ? time + (en ? "s each" : " 秒/集") : "",
    value.structure !== "自动适配" && choiceLabel("structure", value.structure, locale),
  ].filter(Boolean).join(" · ");
}

export function setupBrief(setup: StorySetup, locale: StudioLocale) {
  const en = locale === "en";
  const rows: Array<[string, string | undefined]> = [
    [en ? "Story idea" : "故事创意", setup.storyIdea],
  ];
  for (const key of Object.keys(setupLabels) as ChoiceKey[]) {
    const selected = setup[key];
    if (!selected?.length) continue;
    const values = Array.isArray(selected) ? selected : [selected];
    rows.push([setupLabels[key][en ? 1 : 0],
      values.map(item => choiceLabel(key, item, locale)).join(en ? ", " : "、")]);
  }
  const constraints = setup.productionConstraints;
  const policy = constraints?.propPolicy;
  rows.push(
    [en ? "Creative notes" : "创作要求", setup.creativeNotes],
    [en ? "Project art style" : "项目画风", getProjectArtStyleLabel(setup.artStyle, en ? "en" : "zh")],
    [en ? "Episode count" : "集数", String(setup.episodeCount)],
    [en ? "Seconds per episode" : "单集秒数", constraints?.targetDurationSeconds?.toString()],
    [en ? "Scenes in episode 1" : "首集场次", constraints?.sceneCount?.toString()],
    [en ? "Characters" : "角色数量", constraints?.characterCount?.toString()],
    [en ? "Locations" : "地点数量", constraints?.locationCount?.toString()],
    [en ? "Props" : "道具", policy && propLabels[policy][en ? 1 : 0]],
  );
  return rows.filter(([, text]) => text).map(([label, text]) => label + (en ? ": " : "：") + text).join("\n");
}

export const propLabels = {
  standard: ["按剧情建档", "By story needs"],
  minimal: ["仅关键道具", "Key props only"],
  inline: ["只写进场景", "Keep in scenes"],
} as const;
