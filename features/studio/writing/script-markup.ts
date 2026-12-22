type ScriptTone = "heading" | "cast" | "action" | "speaker" | "direction";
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

// Offsets follow the textarea's UTF-16 value, including unedited CRLF manuscripts.
export function scriptMarkup(value: string) {
  const text = value.replace(/\r\n?/g, "\n");
  const runs: Run[] = [];
  const scenes: { start: number; title: string }[] = [];
  let dialogue = false;
  let offset = 0;

  for (const line of text.split("\n")) {
    const start = offset;
    offset += line.length + 1;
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
