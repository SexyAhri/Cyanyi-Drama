import { prisma } from "@/lib/server/prisma";
import type { SoundPolicy } from "@/lib/production-configuration/contract";
import type { MediaReferenceAudio } from "@/lib/providers/media/types";
import type { VideoProductionCapabilities } from "./video-production-capabilities";
import { ConfigurationError } from "@/lib/production-configuration/store";
import { videoPromptMentionMatches } from "./video-prompt-mentions";

export const videoVoiceLinesSelect = {
  speaker: true, content: true, delivery: true, voiceProfilePrompt: true, voicePreset: {
    select: { id: true, userId: true, projectId: true, language: true, description: true, sampleAssetId: true },
  },
} as const;

type ShotVoiceLine = {
  speaker: string; delivery: string; voiceProfilePrompt?: string | null;
  voicePreset?: { id: string; userId: string; projectId: string | null; language: string | null;
    description: string | null; sampleAssetId: string | null } | null;
};

export function shotVideoVoices(owner: { userId: string; projectId: string }, sound: SoundPolicy, lines: readonly ShotVoiceLine[] = []) {
  if (sound.mode !== "native") return [];
  const profiles = new Map(sound.voiceProfiles?.map(profile => [profile.speaker, profile]));
  for (const line of lines) {
    const authorized = line.voicePreset?.userId === owner.userId &&
      (!line.voicePreset.projectId || line.voicePreset.projectId === owner.projectId) ? line.voicePreset : undefined;
    const speaker = line.speaker;
    const enabled = line.delivery === "dialogue" ? sound.dialogue : line.delivery === "inner_monologue" ? sound.innerMonologue : sound.voiceover;
    const direction = (line.voiceProfilePrompt || authorized?.description || "").slice(0, 2000);
    if (enabled && !profiles.has(speaker) && (authorized?.sampleAssetId || authorized?.language || direction)) {
      profiles.set(speaker, { speaker, language: authorized?.language ?? "", direction,
        ...(authorized?.sampleAssetId && { voicePresetId: authorized.id }) });
    }
  }
  return [...profiles.values()];
}

export function soundWithVideoMentions(sound: SoundPolicy, profiles: ReturnType<typeof shotVideoVoices>, prompt: string, samples: boolean) {
  const matches = new Set(videoPromptMentionMatches(prompt, profiles.map(({ speaker }) => ({ name: speaker, kind: "voice" }))).map(match => match.name));
  const extra = profiles.filter(profile => matches.has(profile.speaker) && !sound.voiceProfiles?.some(item => item.speaker === profile.speaker));
  return extra.length ? { ...sound, voiceProfiles: [...(sound.voiceProfiles ?? []), ...extra.map(profile =>
    samples ? profile : { ...profile, voicePresetId: undefined })] } : sound;
}

export function videoVoicePresetIds(sound: SoundPolicy) {
  return [...new Set((sound.voiceProfiles ?? []).flatMap(profile => profile.voicePresetId ? [profile.voicePresetId] : []))];
}

export async function resolveVideoVoiceReferences(
  userId: string,
  sound: SoundPolicy,
  capabilities: VideoProductionCapabilities,
  projectId?: string,
) {
  if (
    sound.mode !== "native" ||
    !(sound.dialogue || sound.voiceover || sound.innerMonologue)
  )
    return [];
  const ids = videoVoicePresetIds(sound);
  if (!ids.length) return [];
  const presets = await prisma.voicePreset.findMany({
    where: { id: { in: ids }, userId, ...(projectId && { OR: [{ projectId }, { projectId: null }] }) },
    select: {
      id: true,
      sampleAsset: {
        select: {
          storageKey: true,
          url: true,
          mimeType: true,
          task: { select: { userId: true } },
        },
      },
    },
  });
  if (presets.length !== ids.length)
    throw new ConfigurationError("声音预设不存在或无权使用", 400);
  if (!capabilities.referenceAudio)
    throw new ConfigurationError(
      "当前视频模型没有已接线的参考音频能力，请移除声音预设选择或更换模型；声音文字要求仍可使用",
      400,
    );
  if (presets.length > capabilities.maxReferenceAudios)
    throw new ConfigurationError(
      `当前模型最多支持 ${capabilities.maxReferenceAudios} 个参考音频，请减少角色声音预设`,
      400,
    );
  return ids.map((id) => {
    const asset = presets.find(preset => preset.id === id)?.sampleAsset;
    if (
      !asset ||
      asset.task.userId !== userId ||
      (!asset.storageKey && !asset.url)
    )
      throw new ConfigurationError(
        "所选声音预设缺少可访问的参考音频，视频模型无法直接使用独立配音的声音 ID",
        400,
      );
    return {
      url: asset.storageKey ? `stored:${asset.storageKey}` : asset.url!,
      ...(asset.storageKey ? { storageKey: asset.storageKey } : {}),
      ...(asset.mimeType ? { mimeType: asset.mimeType } : {}),
    } satisfies MediaReferenceAudio;
  });
}
