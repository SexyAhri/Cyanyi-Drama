import { DEFAULT_SOUND_POLICY, soundPolicyInstructions, type SoundPolicy, type ConfiguredSpeechLine } from "@/lib/production-configuration/contract";
import { currentProductionConfiguration } from "@/lib/production-configuration/context";
import { validateSceneDialoguePrompt } from "@/lib/production/story-quality-contract";

export type VideoSpeechLine = {
  speaker: string;
  content: string;
  delivery: string;
  direction?: string;
  startSeconds?: number;
  endSeconds?: number;
};

const soundBlock = /(?:\r?\n|^)(?:【声音与台词】|\[Sound and speech\])\r?\n[\s\S]*?(?:【声音与台词结束】|\[End sound and speech\])/gu;

export function visualVideoPrompt(prompt: string) {
  return prompt.replace(soundBlock, "").trim();
}

export type VideoAudioInput = {
  speakingCharacter?: string | null;
  lipSyncText?: string | null;
  voiceoverText?: string | null;
  voiceoverCharacter?: string | null;
  voiceLines?: readonly VideoSpeechLine[];
  locale?: "zh" | "en";
  soundPolicy?: SoundPolicy;
};

/** Resolve the authoritative lines before slicing a legacy shot into requests. */
export function resolveVideoAudio(prompt: string, input: VideoAudioInput) {
  const en = input.locale === "en";
  const policy = input.soundPolicy ?? currentProductionConfiguration()?.snapshot.sound ?? DEFAULT_SOUND_POLICY;
  const lines = [...(policy.speechLines ?? input.voiceLines ?? [])];
  const dialogue = policy.speechLines ? undefined : input.lipSyncText;
  const voiceover = policy.speechLines ? undefined : input.voiceoverText;
  const covered = (text: string, isDialogue: boolean) =>
    lines.some((line) => line.content.trim() === text.trim()) ||
    lines.filter((line) => (line.delivery === "dialogue") === isDialogue)
      .map((line) => line.content).join("").replace(/\s/gu, "") === text.replace(/\s/gu, "");
  if (dialogue?.trim() && !covered(dialogue, true))
    lines.push({
      speaker: input.speakingCharacter?.trim() || (en ? "Speaker" : "说话角色"),
      content: dialogue,
      delivery: "dialogue",
    });
  if (voiceover?.trim() && !covered(voiceover, false))
    lines.push({
      speaker: input.voiceoverCharacter?.trim() || (en ? "Voiceover" : "画外音"),
      content: voiceover,
      delivery: input.voiceoverCharacter ? "inner_monologue" : "voiceover",
    });
  // Recover approved lines, including multiline dialogue, from standalone
  // canvas prompts when they are recompiled under another published policy.
  if (!lines.length && !policy.speechLines) for (const block of prompt.match(soundBlock) ?? []) {
    const patterns = [
      /(?:^|\n)([^\n]+?)(（对白）|（心声）|（旁白）| \((?:dialogue|inner monologue|narration)\))?[：:] ?“([\s\S]*?)”(?=[；;\r\n]|$)/gu,
      /(?:^|\n)([^\n]+?)(逐字说出原文对白一次|以心声／内心独白逐字朗读原文一次|以画外音／旁白逐字朗读原文一次)：“([\s\S]*?)”(?=[。；])/gu,
      /(?:^|\n)([^\n]+?) (speaks the original dialogue|delivers inner monologue|delivers off-screen narration) exactly once: “([\s\S]*?)”(?=[.;])/gu,
    ];
    const matches = patterns.flatMap(pattern => [...block.matchAll(pattern)]).sort((a, b) => a.index - b.index);
    for (const [, speaker, delivery, content] of matches) {
      if (!delivery && !/^(旁白|画外音)$/u.test(speaker)) continue;
      lines.push({ speaker, content, delivery: /对白|dialogue/u.test(delivery) ? "dialogue" : /心声|inner monologue/u.test(delivery) ? "inner_monologue" : "voiceover" });
    }
  }
  return { lines, policy };
}

/** Compile approved sound without inventing spoken story text. */
export function lockVideoAudioPerformance(prompt: string, input: VideoAudioInput = {}) {
  const { lines, policy } = resolveVideoAudio(prompt, input);
  const en = input.locale === "en";
  const base = removeLegacySilentVideoInstructions(visualVideoPrompt(prompt));
  const sound = soundPolicyInstructions(policy, en ? "en" : "zh");
  const enabled = lines.filter((line) => policy.mode === "native" && line.content.trim() &&
    (line.delivery === "dialogue" ? policy.dialogue : line.delivery === "inner_monologue" ? policy.innerMonologue : policy.voiceover));
  // Do not echo dialogue already spoken verbatim, in order, in a hand-written shot.
  const inline = enabled.length > 0 && enabled.every(line => line.delivery === "dialogue" &&
    !line.direction && !soundCueTiming(line, en) && base.includes(line.content)) &&
    !validateSceneDialoguePrompt(base, enabled).length;
  const spoken = inline ? [] : enabled.map((line) => {
    const delivery = line.delivery === "dialogue" ? (en ? "dialogue" : "对白")
      : line.delivery === "inner_monologue" ? (en ? "inner monologue" : "心声") : (en ? "narration" : "旁白");
    const unnamedNarration = line.delivery === "voiceover" && /^(旁白|画外音)$/u.test(line.speaker);
    const label = en ? `${line.speaker} (${delivery}): ` : unnamedNarration ? `${line.speaker}：` : `${line.speaker}（${delivery}）：`;
    const direction = line.direction ? (en ? "; performance: " : "；表演要求：") + line.direction : "";
    return `${label}“${line.content}”${soundCueTiming(line, en)}${direction}`;
  });
  return [
    base,
    en ? "[Sound and speech]" : "【声音与台词】",
    ...spoken,
    ...(policy.mode === "native" && (policy.dialogue || policy.voiceover || policy.innerMonologue) ? (policy.voiceProfiles ?? []).map(profile => {
      const directions = [
        profile.language && (en ? "Language " : "语言 ") + profile.language,
        profile.direction,
      ].filter(Boolean);
      return directions.length ? profile.speaker + (en ? ": " : "：") + directions.join(en ? ", " : "，") : "";
    }) : []),
    ...(policy.mode === "native" && policy.effects ? (policy.effectCues ?? []).map(cue =>
      (en ? "Action sound: " : "动作音效：") + cue.description + soundCueTiming(cue, en),
    ) : []),
    sound,
    en ? "[End sound and speech]" : "【声音与台词结束】",
  ].filter(Boolean).join("\n");
}

function soundCueTiming(cue: Pick<ConfiguredSpeechLine, "startSeconds" | "endSeconds">, en: boolean) {
  if (cue.startSeconds === undefined && cue.endSeconds === undefined) return "";
  return en ? `; time ${cue.startSeconds ?? 0}s–${cue.endSeconds === undefined ? "shot end" : `${cue.endSeconds}s`}` : `；时间 ${cue.startSeconds ?? 0}秒–${cue.endSeconds === undefined ? "镜头结束" : `${cue.endSeconds}秒`}`;
}

/** Remove old generation policy while preserving actions and quoted speech. */
export function removeLegacySilentVideoInstructions(prompt: string) {
  return prompt.split(/(“[^”]*”|<d>[\s\S]*?<\/d>|"[^"\n]*")/gu).map((part, index) => {
    if (index % 2) return part;
    return part
      .replace(/生成无声画面，不生成对白、旁白、字幕或水印。[\t ]*/gu, "")
      .replace(/(?:仅生成静音视频|输出无声画面|视频保持无声|不生成可辨识人声|不生成对白[、，]旁白)[。；;，,]?/gu, "")
      .replace(/(?:录音和精确口型(?:由后期加入|在后期加入)|声音和精确口型由后期处理)[。；;，,]?/gu, "")
      .replace(/Silent video; no generated dialogue, narration, subtitles or watermarks\./giu, "")
      .replace(/(?:Silent footage;|Keep footage silent;|The recorded voice and precise lip sync are added later\.|Speech audio and precise lip sync are added in post\.)/giu, "");
  }).join("").trim();
}
