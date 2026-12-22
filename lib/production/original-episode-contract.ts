import type { StoryPackage } from "./story-package-contract";
import { sceneCastWithSpeakers } from "./story-scene-references";

/** Normalize presentation differences without inventing new story assets. */
export function normalizeOriginalEpisode(
  episode: StoryPackage["firstEpisode"],
  story: StoryPackage,
  locale: "zh" | "en",
) {
  const key = (name: string) => name.normalize("NFKC").trim().replace(/[\s「」『』“”"']/gu, "").toLocaleLowerCase();
  const base = (name: string) => key(name).replace(/\([^()]*\)/gu, "");
  const names = {
    character: story.characters.map((item) => item.name),
    location: story.locations.map((item) => item.name),
    prop: story.props.map((item) => item.name),
  };
  function canonical(kind: keyof typeof names, name: string) {
    const exact = names[kind].find((candidate) => key(candidate) === key(name));
    if (exact) return exact;
    // A shortened name is safe only when it equals one unique canonical base name.
    const candidates = names[kind].filter((candidate) => base(candidate) === key(name));
    return candidates.length === 1 ? candidates[0] : name;
  }
  const labels = locale === "zh"
    ? { character: "角色参考", location: "场景参考", prop: "道具参考" }
    : { character: "character reference", location: "location reference", prop: "prop reference" };
  const scenes = episode.scenes.map((scene) => {
    const dialogue = scene.dialogue.map((line) => ({ ...line, speaker: canonical("character", line.speaker) }));
    const characters = sceneCastWithSpeakers(
      scene.characters.map((name) => canonical("character", name)), dialogue, names.character,
    );
    const normalized = {
      ...scene,
      characters,
      location: canonical("location", scene.location),
      props: scene.props.map((name) => canonical("prop", name)),
      dialogue,
      productionDesign: scene.productionDesign && {
        ...scene.productionDesign,
        acting: scene.productionDesign.acting.map(actor => ({ ...actor, name: canonical("character", actor.name) })),
      },
    };
    const slots = scene.imageReferenceSlots.map((slot) => ({ ...slot, name: canonical(slot.kind, slot.name) }));
    // Preserve existing numeric references, including non-sequential model-supplied slots.
    let lastNumber = slots.reduce((max, slot) => Math.max(max, slot.number), 0);
    for (const name of characters) {
      if (names.character.includes(name) && !slots.some(slot => slot.kind === "character" && slot.name === name))
        slots.push({ kind: "character", name, number: ++lastNumber });
    }
    const missing = slots.filter((slot) => {
      if (!names[slot.kind].includes(slot.name)) return false;
      const marker = locale === "zh"
        ? new RegExp(`图片\\s*${slot.number}\\s*[（(]`)
        : new RegExp(`Image\\s*${slot.number}\\s*\\(`, "i");
      return !marker.test(scene.videoPrompt);
    });
    const bindings = missing.map((slot) => locale === "zh"
      ? `图片 ${slot.number}（${labels[slot.kind]}：${slot.name}）`
      : `Image ${slot.number} (${labels[slot.kind]}: ${slot.name})`);
    return {
      ...normalized,
      imageReferenceSlots: slots,
      videoPrompt: bindings.length
        ? `${locale === "zh" ? "参考图槽位（待绑定）" : "Reference slots (awaiting binding)"}: ${bindings.join("; ")}\n${scene.videoPrompt}`
        : scene.videoPrompt,
    };
  });
  return { ...episode, scenes };
}
