import { videoPromptMentionMatches, type VideoPromptMention } from "@/lib/media/video-prompt-mentions";

type ScriptTone = "heading" | "cast" | "action" | "speaker" | "direction" | "motion" | "time" | "voice";
type Run = { start: number; end: number; tone: ScriptTone };

const sceneNumber = "[0-9０-９一二三四五六七八九十百零〇两]+";
const heading = new RegExp(
  `^(?:(?:场次|场景|scene)\\s*${sceneNumber}|第\\s*${sceneNumber}\\s*场)(?=$|[\\s｜|:：.、·—-])`, "iu",
);
const fields: [RegExp, ScriptTone][] = [
  [/^(?:人物|角色|出场人物|道具|出场角色|characters|cast|props)$/iu, "cast"],
  [/^(?:画面与动作|画面动作|画面|动作|visual and action|visual\/action|action)$/iu, "action"],
  [/^(?:镜头表达|镜头|声音与氛围|声音\/氛围|声音|音效|视觉特效|特效|shot|camera|sound and atmosphere|sound|vfx|sfx)$/iu, "direction"],
  [/^(?:对白\/旁白|对白与旁白|对白|台词|旁白|dialogue\/narration|dialogue|voiceover|narration)$/iu, "speaker"],
];

// Require seconds or a timestamp at the end, so bare numbers and dates stay plain.
const timeRange = /^\s*([【[(]?(?:\d{1,2}:)?\d{1,3}(?:\.\d+)?(?:\s*(?:秒|s))?\s*[-–—~～至到]\s*(?:\d{1,2}:\d{2}(?:\.\d+)?|\d{1,3}(?:\.\d+)?\s*(?:秒|s(?![a-z])))[】\])]?)\s*[:：|｜]?\s*/iu;
// Match only shot and movement fragments. A long location or a character's name
// before a shot stays in the body color, even without a leading time range.
const shot = /(?:低机位|高机位|低角度|高角度|俯拍|仰拍|平视|双人|单人|正面|侧面|侧脸|侧身|背面|手部|面部|眼部|过肩|反打|微距|[\p{Script=Han}](?:沿|面|边)){0,2}(?:极?大?远景|大全景|全景|中全景|中远景|中景|中近景|极?近景|极?大?特写|过肩(?:镜头)?|正反打|微距|空镜头?)(?:侧拍|俯拍|仰拍)?|\b(?:(?:extreme |medium )?close[- ]?up|(?:medium |long |wide |full |establishing |reaction )shot|over[- ]the[- ]shoulder)\b/iu;
const cameraMove = /(?:镜头)?(?:手持)?(?:缓慢|缓缓|轻微|慢|轻)?(?:向[上下左右前后])?(?:推进|推近|推镜|拉远|拉镜|[横上下]摇|摇镜|横移|移镜|跟拍|轻跟|环绕|移焦|拉焦|焦点转移|推(?=至|到)|[轻缓微]推)(?=至|到|$)/u;
const standaloneMove = /^(?:手持|固定(?:机位|镜头|镜位)?|俯拍|仰拍|(?:slow |slowly )?(?:tilt (?:up|down)|pan(?: left| right)?|push[- ]in|pull[- ]out|dolly (?:in|out)|orbit|tracking(?: shot)?|handheld|(?:static|locked[- ]off)(?: camera)?|rack focus))$/iu;
const cameraLabel = /^(?:镜头|镜头表达|景别|运镜|camera|shot)$/iu;
// Consume quoted speech as a single token. Only unquoted text is captured.
const promptFragments = /“[^”]*”?|"[^"]*"?|「[^」]*」?|『[^』]*』?|‘[^’]*’?|([^“"「『‘，,。；;：:、·｜|.!?！？]+)/gu;

function markCamera(line: string, offset: number, runs: Run[]) {
  for (const match of line.matchAll(promptFragments)) {
    const part = match[1]?.trim();
    if (!part) continue;
    const start = offset + match.index + match[0].indexOf(part);
    const frame = shot.exec(part);
    let end = 0;
    if (frame) {
      end = frame.index + frame[0].length;
      if (part[end] === "转") {
        const next = shot.exec(part.slice(end + 1));
        if (next?.index === 0) end += 1 + next[0].length;
      }
      runs.push({ start: start + frame.index, end: start + end, tone: "direction" });
    }
    const tail = part.slice(end).trimStart();
    const move = standaloneMove.exec(tail) ?? cameraMove.exec(tail);
    if (move && (frame || move.index === 0)) {
      const from = start + part.length - tail.length + move.index;
      runs.push({ start: from, end: from + move[0].length, tone: "motion" });
    }
    // A speaker label can introduce unquoted dialogue containing camera terms.
    if (!frame && !move && /^[:：](?!\s*[“"「『‘])/u.test(line.slice(match.index + match[0].length))) break;
  }
}

const promptLabel = /^(?:场景|风格|画风|构图|景别|运镜|光线|光影|色调|主体|环境|背景|负面提示词|scene|style|composition|lighting|subject|background|negative prompt)$/iu;

// Offsets follow the textarea's UTF-16 value, including unedited CRLF manuscripts.
export function scriptMarkup(value: string, format: "script" | "prompt" = "script", mentions?: readonly VideoPromptMention[]) {
  const text = value.replace(/\r\n?/g, "\n");
  const runs: Run[] = [];
  const scenes: { start: number; title: string }[] = [];
  let dialogue = false;
  let offset = 0;

  for (const line of text.split("\n")) {
    const start = offset;
    offset += line.length + 1;
    if (format === "prompt") {
      const time = timeRange.exec(line);
      if (time) {
        const timeStart = start + time[0].indexOf(time[1]);
        runs.push({ start: timeStart, end: timeStart + time[1].length, tone: "time" });
        markCamera(line.slice(time[0].length), start + time[0].length, runs);
        dialogue = false;
        continue;
      }
    }
    const label = line.trim().replace(/^(?:#{1,6}\s*|>\s*)?(?:\*{1,2}|_{1,2})?\s*/u, "")
      .replace(/(?:\*{1,2}|_{1,2})$/u, "").trimEnd();
    if (!label) {
      dialogue = false;
      continue;
    }
    if (heading.test(label) || /^(?:场次|场景|scene)\s*[｜|]/iu.test(label) ||
        /^(?:INT\.\/EXT|INT|EXT)\.\s+\S/iu.test(label)) {
      scenes.push({ start, title: label });
      runs.push({ start, end: start + line.length, tone: "heading" });
      dialogue = false;
      continue;
    }
    const colon = line.search(/[:：]/u);
    if (colon < 1) {
      if (format === "prompt" && !dialogue) markCamera(line, start, runs);
      continue;
    }
    const key = label.split(/[:：]/u, 1)[0].trim();
    const field = format === "prompt" && promptLabel.test(key) ? "cast" : fields.find(([pattern]) => pattern.test(key))?.[1];
    if (field) dialogue = field === "speaker";
    const tone = field ?? ((dialogue || scenes.length > 0) &&
      /^[\p{L}·][\p{L}\p{N} ·.'-]{0,25}(?:[（(][^()（）]{1,20}[）)])?$/u.test(key)
      ? "speaker" : undefined);
    if (tone) runs.push({ start, end: start + colon + 1, tone });
    if (format === "prompt" && !dialogue) {
      if (cameraLabel.test(key)) markCamera(line.slice(colon + 1), start + colon + 1, runs);
      else if (!tone) markCamera(line, start, runs);
    }
    if (dialogue) {
      const words = line.slice(colon + 1);
      const speakers = /(?:^|[;；])\s*(?:\*\*)?([\p{L}·][\p{L}\p{N} ·.'-]{0,25}(?:[（(][^()（）]{1,20}[）)])?[:：])/gu;
      for (const match of words.matchAll(speakers)) {
        const end = start + colon + 1 + match.index + match[0].length;
        runs.push({ start: end - match[1].length, end, tone: "speaker" });
      }
    }
  }
  if (mentions?.length) {
    const references: Run[] = videoPromptMentionMatches(text, mentions).map(({ start, end, kind }) => ({
      start, end, tone: kind === "voice" ? "voice" : "cast",
    }));
    const display = runs.filter(run => !references.some(ref => ref.start < run.end && run.start < ref.end));
    return { text, scenes, runs: [...display, ...references].sort((a, b) => a.start - b.start) };
  }
  return { text, scenes, runs };
}

export type ScriptMarkup = ReturnType<typeof scriptMarkup>;
