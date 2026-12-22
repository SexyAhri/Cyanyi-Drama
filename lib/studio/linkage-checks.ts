import { readContext, type VisualLink } from "@/lib/production/visual-bindings";
import { resolveShotProps } from "@/lib/production/shot-asset-links";

type Speech = { speaker: string; content: string; delivery: string };
export type CheckPanel = {
  description: string | null;
  imagePrompt: string | null;
  videoPrompt: string | null;
  firstLastFramePrompt: string | null;
  startStateJson: string | null;
  endStateJson: string | null;
  worldContextJson: string | null;
  motionBeatsJson: string | null;
  locationName: string | null;
  speakingCharacter: string | null;
  lipSyncText: string | null;
  subtitleText: string | null;
  voiceoverText: string | null;
  lipSyncAssetId: string | null;
  videoAssetId: string | null;
  clipId: string | null;
  episodeId: string;
  time: string;
  voiceLines: (Speech & { audioAssetId: string | null })[];
  profiles: Pick<VisualLink, "kind" | "name" | "cue">[];
};
type Issue = {
  area: "appearance" | "lighting" | "transition" | "frame" | "voice" | "lipsync";
  message: string;
  review: boolean;
};

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
const one = (values: string[]) => {
  const found = unique(values);
  return found.length === 1 ? found[0] : undefined;
};
const clean = (text: string) => text.normalize("NFKC").replace(/[\s\p{P}]/gu, "");
const excerpt = (text: string) => text.length > 20 ? text.slice(0, 20) + "…" : text;
const jump = /闪回|回忆|梦境|转场|切至翌日|次日|多年后|小时后|时间跳跃|flashback|time skip/iu;
const excluded = /不要|禁止|避免|不得|不能|不应|没有|并非|并未|尚未|还未|即将|准备|负面提示/u;

function state(raw: string | null, soleActor?: string) {
  const value = readContext(raw);
  const hands = soleActor && typeof value.hands === "string" && !value.hands.includes(soleActor)
    ? soleActor + value.hands : value.hands;
  return [value.body, hands, value.props].filter(part => typeof part === "string").join("。");
}

function openingAction(panel: CheckPanel) {
  let beats: unknown;
  try { beats = JSON.parse(panel.motionBeatsJson ?? "[]"); } catch { beats = []; }
  if (Array.isArray(beats) && typeof beats[0]?.action === "string") return beats[0].action as string;
  return panel.description?.split(/[；。\n]/u)[0] ?? "";
}

// A first-to-last prompt also describes a future state. Only compare an
// explicitly labelled opening, never the whole transition, with a still.
function firstFrame(panel: CheckPanel) {
  const opening = panel.firstLastFramePrompt?.match(/(?:首帧|起始帧|first frame)\s*[:：]\s*([^\n；。]+)/iu)?.[1];
  return [panel.imagePrompt, opening?.split(/尾帧|末帧|last frame/iu)[0]].filter(Boolean).join("。");
}

function dayPart(text: string) {
  const day = /白天|白昼|日间|清晨|上午|正午|中午|午后|下午|烈日|阳光|太阳高悬|日光(?!灯)|^日$|\b(?:day|daylight|sunlight|noon|morning)\b/iu;
  const night = /夜晚|深夜|午夜|黑夜|夜色|夜幕|夜空|月光|月色|夜$|\b(?:night|midnight|moonlight)\b/iu;
  const evidence = text.split(/[，,。；;\n]/u).filter(part => !excluded.test(part)).join("\n");
  if (day.test(evidence) === night.test(evidence)) return;
  const match = evidence.match(day) ?? evidence.match(night);
  return match && { part: day.test(evidence) ? "day" : "night", word: match[0] };
}

function actorText(text: string, name: string, cast: string[]) {
  return text.split(/[。；;\n]/u).flatMap(sentence => {
    const subjects = cast.filter(actor => sentence.includes(actor));
    if (subjects.length !== 1 || subjects[0] !== name) return [];
    return sentence.split(/[，,]/u).filter(part => !excluded.test(part));
  }).join("，");
}

function costumeChange(baseline: string, current: string) {
  const hair = (text: string) => one(text.match(/长发|短发|光头/gu) ?? []);
  const before = hair(baseline), after = hair(current);
  if (before && after && before !== after) return [before, after];
  const attire = (text: string) => Array.from(text.matchAll(
    /([红蓝绿黑白灰紫黄粉棕橙])色?(?:的)?(?:长|短)?(袍|裙|衫|衣|外套|披风|西装|夹克|斗篷)/gu));
  const original = attire(baseline), shot = attire(current);
  for (const item of original) {
    const color = (items: RegExpMatchArray[]) => one(items.filter(i => i[2] === item[2]).map(i => i[1]));
    const found = color(shot);
    if (found && color(original) && item[1] !== found) return [item[0], shot.find(i => i[2] === item[2])![0]];
  }
}

function pose(text: string) {
  if (/从|正在|缓缓|起身时/u.test(text)) return;
  return one([
    /站立|站在|站着|立在|站稳/u.test(text) ? "站立" : "",
    /坐在|坐着|坐于|坐定|端坐|已坐下/u.test(text) ? "坐着" : "",
    /跪在|跪着|跪地|已跪下/u.test(text) ? "跪地" : "",
    /躺在|躺着|倒地|倒在地上/u.test(text) ? "躺倒" : "",
  ]);
}

function continuous(previous: CheckPanel, panel: CheckPanel) {
  if (!panel.locationName || panel.locationName !== previous.locationName ||
      jump.test([panel.description, panel.time, panel.imagePrompt].join(" "))) return false;
  if (panel.time && previous.time && panel.time !== previous.time) return false;
  return (panel.episodeId === previous.episodeId && panel.clipId && panel.clipId === previous.clipId) ||
    (panel.time.trim() && panel.time === previous.time);
}

function checkVisual(panel: CheckPanel, previous?: CheckPanel): Issue[] {
  const issues: Issue[] = [];
  const review = (area: Issue["area"], message: string) => {
    if (!issues.some(issue => issue.area === area)) issues.push({ area, message, review: true });
  };
  const still = firstFrame(panel);
  const video = panel.videoPrompt?.split(/【声音与台词】|\[Sound and speech\]/u)[0] ?? "";
  const time = dayPart(panel.time);
  if (time && !jump.test(panel.description ?? "")) {
    for (const [label, text] of [["首帧", still], ["视频", video]]) {
      const lighting = dayPart(text);
      if (lighting && time.part !== lighting.part && !jump.test(text))
        review("lighting", "场次时间为「" + panel.time + "」，" + label + "写有「" + lighting.word + "」，请核对光线。");
    }
  }
  const adjacent = previous && continuous(previous, panel) ? previous : undefined;
  const actors = (p: CheckPanel) => p.profiles.filter(profile => profile.kind === "character");
  const cast = actors(panel).map(profile => profile.name);
  const previousCast = adjacent ? actors(adjacent).map(profile => profile.name) : [];
  const start = state(panel.startStateJson, one(cast)), action = openingAction(panel);
  const props = panel.profiles.filter(profile => profile.kind === "prop").map(profile => profile.name);
  const mentioned = (text: string) => resolveShotProps({ names: props, sceneProps: props, text });
  if (!/再次|重新|又一次/u.test(action)) {
    for (const clause of still.split(/[，,。；;\n]/u)) {
      const verb = clause.match(/已经?(拿起|放下|打开|关闭|合上|戴上|摘下|举起|收起|拔出|放回)/u)?.[1];
      if (!verb || excluded.test(clause)) continue;
      const matched = mentioned(clause).some(prop => action.split(/[，,。；;\n]/u)
        .some(part => !excluded.test(part) && part.includes(verb) && mentioned(part).includes(prop)));
      if (matched) review("frame", "首帧写有「" + excerpt(clause) + "」，请核对是否提前完成首拍「" + excerpt(action) + "」。");
    }
  }
  for (const { name, cue } of actors(panel)) {
    const current = (text: string) => actorText(text, name, cast);
    const prior = (text: string) => actorText(text, name, previousCast);
    const image = current(still);
    const baseline = cue?.split(/[，,；;。]/u).filter(part => !excluded.test(part)).join("，");
    const previousImage = adjacent ? prior(firstFrame(adjacent)) : "";
    if (!/换装|换上|换下|剪发|剃发|变身/u.test(action + still)) {
      for (const [source, reference] of [["设定", baseline ?? ""], ["上一镜", previousImage]]) {
        const changed = costumeChange(reference, image) ?? costumeChange(reference, current(video));
        if (changed) review("appearance", name + "的" + source + "写作「" + changed[0] + "」，本镜写作「" + changed[1] + "」，请核对造型。");
      }
    }
    const initial = pose(current(start)), frame = pose(image);
    if (initial && frame && initial !== frame)
      review("frame", name + "起始姿态为「" + initial + "」，首帧写作「" + frame + "」。");
    const move = current(action);
    if ((frame === "坐着" && /坐下|落座/u.test(move)) || (frame === "站立" && /站起|起身/u.test(move)) ||
        (frame === "跪地" && /跪下/u.test(move))) {
      if (initial !== frame) review("frame", "首帧中" + name + "已" + frame + "，请核对是否提前完成首拍「" + excerpt(move) + "」。");
    }
    if (!adjacent || !previousCast.includes(name)) continue;
    const priorEnd = prior(state(adjacent.endStateJson, one(previousCast)));
    const last = pose(priorEnd);
    const label = panel.episodeId === adjacent.episodeId ? "上一镜" : "上一集末镜";
    if (last && initial && last !== initial)
      review("transition", name + "在" + label + "结束时「" + last + "」，本镜开始时「" + initial + "」，请核对动作衔接。");
    for (const prop of props) {
      if (!adjacent.profiles.some(p => p.kind === "prop" && p.name === prop)) continue;
      const side = (text: string) => one(text.split(/[，,]/u).filter(part => /[左右]手/u.test(part) && mentioned(part).includes(prop))
        .flatMap(part => part.match(/[左右]手(?=(?:紧|仍|正|还)?[握拿持提托捧抓])/gu) ?? []));
      const before = side(priorEnd), after = side(current(start));
      if (before && after && before !== after)
        review("transition", name + "在" + label + "用" + before + "拿「" + prop + "」，本镜开始换成" + after + "，请核对换手动作。");
    }
  }
  return issues;
}

function ledgerLines(panel: CheckPanel): Speech[] {
  const ledger = readContext(panel.worldContextJson).dialogueLedger;
  if (Array.isArray(ledger) && ledger.length && ledger.every(line =>
    typeof line?.speaker === "string" && typeof line.content === "string" &&
    ["dialogue", "voiceover", "inner_monologue"].includes(line.delivery))) return ledger;
  // Legacy panels may only carry attributed subtitles. Unlabelled subtitles
  // are display copy and cannot establish who actually speaks.
  const lines = panel.subtitleText?.split(/\r?\n/u).filter(line => line.trim()) ?? [];
  const subtitles = lines.map(line => line.match(/^([^：:]{1,30})[：:]\s*(.+)$/u));
  if (subtitles.some(match => !match)) return [];
  return subtitles.map(match => ({
    speaker: match![1].trim(), content: match![2],
    delivery: /^(?:旁白|画外音|narrator|voiceover)$/iu.test(match![1].trim()) ? "voiceover" : "dialogue",
  }));
}

// Split and merged recordings covering the same consecutive words count as
// equal. Preserve speaker order and repeated lines.
function speechByTurn(lines: Speech[]) {
  const turns: Speech[] = [];
  for (const line of lines) {
    const prior = turns.at(-1);
    if (prior && prior.speaker === line.speaker && prior.delivery === line.delivery) prior.content += line.content;
    else turns.push({ ...line });
  }
  return turns;
}

function checkAudio(panel: CheckPanel): Issue[] {
  const issues: Issue[] = [];
  const report = (area: "voice" | "lipsync", message: string, review = false) => {
    if (!issues.some(issue => issue.area === area)) issues.push({ area, message, review });
  };
  const ledger = ledgerLines(panel);
  const expected = speechByTurn(ledger);
  const recorded = speechByTurn(panel.voiceLines);
  if (expected.length) {
    const turn = (line: Speech) => line.speaker + "「" + excerpt(line.content) + "」";
    for (let i = 0; i < Math.max(expected.length, recorded.length); i++) {
      const a = expected[i], b = recorded[i];
      if (!b) report("voice", "本镜台词" + turn(a) + "未关联对应配音台词。");
      else if (!a) report("voice", "配音台词" + turn(b) + "未出现在本镜台词中。");
      else if (a.speaker !== b.speaker || clean(a.content) !== clean(b.content))
        report("voice", "本镜台词为" + turn(a) + "，关联的配音台词为" + turn(b) + "。");
      else if (a.delivery !== b.delivery)
        report("voice", turn(a) + "在台词和配音中的发声方式不同，请核对对白、旁白或心声。", true);
      else continue;
      break;
    }
  }
  const spokenText = (lines: Speech[]) => clean(lines.map(line => line.content).join(""));
  const source = ledger.length ? ledger : panel.voiceLines;
  const dialogue = source.filter(line => line.delivery === "dialogue");
  const narration = source.filter(line => line.delivery !== "dialogue");
  if (panel.voiceoverText?.trim() && narration.length &&
      ![spokenText(narration), spokenText(narration.filter(line => line.delivery === "voiceover"))].includes(clean(panel.voiceoverText)))
    report("voice", "画外音「" + excerpt(panel.voiceoverText) + "」与本镜旁白或心声的台词不同。");
  const missing = panel.voiceLines.filter(line => !line.audioAssetId);
  if (missing.length && missing.length < panel.voiceLines.length)
    report("voice", "本镜已有部分配音，另有 " + missing.length + " 条未关联音频，请核对是否需要补录。", true);

  // Native sound and multi-speaker shots need not have a separate lip-sync
  // asset or a single speakingCharacter. Check explicit assignments only.
  const actor = panel.speakingCharacter?.trim();
  const assigned = actor ? dialogue.filter(line => line.speaker === actor) : dialogue;
  if (panel.lipSyncAssetId && !panel.videoAssetId)
    report("lipsync", "已有口型成片，本镜未关联原视频。");
  else if ((panel.lipSyncAssetId || panel.lipSyncText?.trim()) && !dialogue.length && narration.length)
    report("lipsync", "本镜仅有旁白或心声，仍关联了口型，请核对是否需要。", true);
  else if (actor && dialogue.length && !assigned.length)
    report("lipsync", "口型指定给「" + actor + "」，本镜对白由「" + unique(dialogue.map(line => line.speaker)).join("、") + "」说出。");
  else if (panel.lipSyncText?.trim() && one(assigned.map(line => line.speaker)) &&
      clean(panel.lipSyncText) !== spokenText(assigned))
    report("lipsync", "口型文本「" + excerpt(panel.lipSyncText) + "」与" + assigned[0].speaker + "的对白「" +
      excerpt(assigned.map(line => line.content).join("")) + "」不同。");
  return issues;
}

export function checkShot(panel: CheckPanel, previous?: CheckPanel): Issue[] {
  return [...checkVisual(panel, previous), ...checkAudio(panel)];
}
