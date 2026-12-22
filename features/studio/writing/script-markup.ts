type ScriptTone = "heading" | "cast" | "action" | "speaker" | "direction" | "time";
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
const shotLead = /^(?=[^，,。；;：:｜|\n]{0,16}(?:近景|远景|中景|全景|特写|过肩|俯拍|仰拍|跟拍|推镜|固定镜头|close-up|wide shot|medium shot|over-the-shoulder))[^，,。；;：:｜|\n]{1,32}(?=[，,。；;：:｜|]|$)/iu;
const promptLabel = /^(?:场景|风格|画风|构图|景别|运镜|光线|光影|色调|主体|环境|背景|负面提示词|scene|style|composition|lighting|subject|background|negative prompt)$/iu;

// Offsets follow the textarea's UTF-16 value, including unedited CRLF manuscripts.
export function scriptMarkup(value: string, format: "script" | "prompt" = "script") {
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
        const afterTime = start + time[0].length;
        const shot = shotLead.exec(line.slice(time[0].length));
        if (shot) runs.push({ start: afterTime, end: afterTime + shot[0].length, tone: "direction" });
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
    if (colon < 1) continue;
    const key = label.split(/[:：]/u, 1)[0].trim();
    if (format === "prompt" && promptLabel.test(key)) {
      runs.push({ start, end: start + colon + 1, tone: "cast" });
      dialogue = false;
      continue;
    }
    const field = fields.find(([pattern]) => pattern.test(key));
    if (field) dialogue = field[1] === "speaker";
    const tone = field?.[1] ?? ((dialogue || scenes.length > 0) &&
      /^[\p{L}·][\p{L}\p{N} ·.'-]{0,25}(?:[（(][^()（）]{1,20}[）)])?$/u.test(key)
      ? "speaker" : undefined);
    if (tone) runs.push({ start, end: start + colon + 1, tone });
    if (dialogue) {
      const words = line.slice(colon + 1);
      const speakers = /(?:^|[;；])\s*(?:\*\*)?([\p{L}·][\p{L}\p{N} ·.'-]{0,25}(?:[（(][^()（）]{1,20}[）)])?[:：])/gu;
      for (const match of words.matchAll(speakers)) {
        const end = start + colon + 1 + match.index + match[0].length;
        runs.push({ start: end - match[1].length, end, tone: "speaker" });
      }
    }
  }
  return { text, scenes, runs };
}

export type ScriptMarkup = ReturnType<typeof scriptMarkup>;
