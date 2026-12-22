export type ShotCue = {
  action: string;
  camera: string;
  cutBefore?: boolean;
  lineNumber?: number;
  startSecond?: number;
  endSecond?: number;
};

// Only whole camera fragments move out of action. Keep visible objects
// and changes in the environment, even when nobody is speaking.
const framing = /^(?:(?:低|高)角度|平视|俯拍|仰拍|固定|手持)?(?:大?远景|大全景|全景|中全景|中远景|中景|中近景|近景|大?特写|微距|过肩镜头|空镜头?|(?:extreme |medium )?close[- ]?up|(?:medium |long |wide |full |establishing |reaction )shot|over[- ]the[- ]shoulder)$/iu;
const technique = /^(?:固定|固定镜位|顺光照明|(?:固定|手持|高|低|平|侧|正面|侧面|俯视|仰视)(?:机位|镜头)|俯拍|仰拍|平拍|平视|俯视|仰视|低角度|高角度|正反打|反打|跟拍|推近|拉远|(?:缓慢|缓缓|轻微)?(?:向[上下左右前后])?(?:推镜|拉镜|摇镜|移镜|推进)|(?:高|低)?机位从[^。；，,]{1,20}(?:拍|拍摄)|(?:侧逆|逆|顺|顶|底|侧|柔|自然|环境|轮廓|背|冷|暖)光|浅景深|深景深|[0-9]+mm(?:镜头)?|(?:high|low|eye)[ -](?:angle|level)|(?:soft |side |natural |rim )?(?:backlight(?:ing)?|lighting)|static camera|handheld|shallow depth of field)$/iu;
// Split at punctuation, preserving the separator for the original prose.
// A decimal point inside a time or lens value is not a sentence boundary.
const separator = /([，,。；;\n]\s*|\.(?:\s+|$))/u;
function cameraTerm(fragment: string) {
  const part = fragment.trim()
    .replace(/^\d+(?:\.\d+)?\s*[-–—~至]\s*\d+(?:\.\d+)?\s*(?:秒|s)\s*[:：]?\s*/iu, "")
    .replace(/^(?:景别|机位|光线|镜头|camera)\s*[:：]\s*/iu, "");
  return framing.test(part) || technique.test(part) ? part : "";
}

export function dedupeFraming(text: string) {
  const parts = text.split(separator);
  let result = "", previous = "", join = "";
  for (let i = 0; i < parts.length; i += 2) {
    const term = cameraTerm(parts[i]).toLowerCase();
    if (!term || term !== previous) result += join + parts[i];
    previous = term;
    join = parts[i + 1] ?? "";
  }
  return result.trim();
}

const placeholder = /^(?:保持当前构图[，,]\s*延续动作|保持当前画面状态|hold the framing as the movement continues|hold the current visual state)[。.]?$/iu;

export function separateDirection(value: string, camera = "") {
  const zh = /\p{Script=Han}/u.test(value + camera);
  const directions = new Map<string, string>();
  const add = (term: string) => {
    if (term && !directions.has(term.toLowerCase())) directions.set(term.toLowerCase(), term);
  };
  const lens = camera.split(separator);
  for (let i = 0; i < lens.length; i += 2) add(cameraTerm(lens[i]) || lens[i].trim());
  const parts = value.split(separator);
  let action = "";
  for (let i = 0; i < parts.length; i += 2) {
    const term = cameraTerm(parts[i]);
    if (term) add(term);
    else action += parts[i] + (parts[i + 1] ?? "");
  }
  action = action.trim().replace(/[，,；;]+$/u, "");
  return {
    action: placeholder.test(action) ? "" : action,
    camera: [...directions.values()].join(zh ? "，" : ", "),
  };
}

export function actionPhrases(value: string) {
  return value.split(/(?<=[。！？；;])|(?<=[.!?])\s+/u)
    .map(part => part.trim().replace(/[；;]$/u, "")).filter(Boolean);
}

export function visibleCues(cues: ShotCue[], fallback: string, camera: string) {
  const result: ShotCue[] = [];
  let pending: ShotCue | undefined;
  for (const cue of cues) {
    const { action, camera: lens } = separateDirection(cue.action, cue.camera);
    const combined = pending ? separateDirection("", [pending.camera, lens].filter(Boolean).join(", ")).camera : lens;
    const next = { ...pending, ...cue, camera: combined, action };
    if (pending?.startSecond !== undefined) next.startSecond = pending.startSecond;
    if (!action) {
      pending = next;
      continue;
    }
    result.push({ ...next, camera: combined || camera });
    pending = undefined;
  }
  if (!result.length) {
    const base = separateDirection(fallback, pending?.camera || camera);
    if (base.action) result.push({ ...base, camera: base.camera || camera });
  } else if (pending) {
    const last = result.at(-1)!;
    last.camera = separateDirection("", last.camera + ", " + pending.camera).camera;
    if (pending.endSecond !== undefined) last.endSecond = pending.endSecond;
  }
  return result;
}
