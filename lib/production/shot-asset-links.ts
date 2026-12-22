type PropEvidence = {
  names: readonly string[];
  sceneProps: readonly string[];
  text: string;
  explicit?: readonly string[];
};

const words = new Intl.Segmenter("zh", { granularity: "word" });
const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase();
const latin = /[\p{Script=Latin}\p{N}_]/u;

// Only a registered compound supplies aliases. Neither substrings of an
// ordinary name nor individual characters of a compound are aliases.
function aliases(name: string) {
  const alias = name.match(/^(.+?)\s*\((?:别名|又名|又称|也称|aka|alias)[:\s]*([^()]+)\)$/u);
  if (alias) return alias.slice(1).map(part => part.trim()).filter(part => Array.from(part).length >= 2);
  if (!/[与和及、/&]|\s+and\s+/u.test(name)) return [];
  const normalized = Array.from(words.segment(name), part =>
    /^(?:与|和|及|以及)$/u.test(part.segment) ? "、" : part.segment).join("");
  const parts = normalized.split(/(?:[、/&]|\s+and\s+)/u).map(part => part.trim());
  return parts.length > 1 && parts.every(part => Array.from(part).length >= 2)
    ? [...new Set(parts)] : [];
}

/** Link visible action to project props. Scene membership ranks candidates,
 *  but alone does not place a prop in every shot. */
export function resolveShotProps({ names, sceneProps, text, explicit = [] }: PropEvidence): string[] {
  const scene = new Set(sceneProps);
  const registered = new Set(names.filter(name => name.trim()));
  const selected = new Set(explicit.filter(name => registered.has(name)));
  const source = normalize(text);
  const mentions = new Map<string, { exact: string[]; aliases: string[] }>();
  for (const name of names) {
    const key = normalize(name);
    if (!key) continue;
    for (const term of [key, ...aliases(key)]) {
      if (!source.includes(term)) continue;
      const match = mentions.get(term) ?? { exact: [], aliases: [] };
      (term === key ? match.exact : match.aliases).push(name);
      mentions.set(term, match);
    }
  }
  let singleCharacters: Set<number> | undefined;
  const occupied = new Set<number>();
  // A reference to a longer prop must not also activate a shorter name
  // embedded in it. A separate mention elsewhere can still select both.
  for (const term of [...mentions.keys()].sort((a, b) => b.length - a.length)) {
    const match = mentions.get(term)!;
    const candidates = match.exact.length ? match.exact : match.aliases;
    const local = candidates.filter(name => scene.has(name));
    const winner = candidates.length === 1 ? candidates[0] : local.length === 1 ? local[0] : null;
    for (let at = source.indexOf(term); at >= 0; at = source.indexOf(term, at + term.length)) {
      const end = at + term.length;
      if (occupied.has(at) || occupied.has(end - 1)) continue;
      if ((latin.test(term[0]) && latin.test(source[at - 1] ?? "")) ||
          (latin.test(term.at(-1)!) && latin.test(source[end] ?? ""))) continue;
      if (/^\p{Script=Han}$/u.test(term)) {
        // ICU sometimes treats a two-character verb + object as one word.
        // Only accept that form with a concrete handling verb.
        singleCharacters ??= new Set(Array.from(words.segment(source)).flatMap(item =>
          item.segment.length === 1 ? [item.index] :
            /^[拿握拔持挥举抽捧撑掏抓夹劈敲拾推拉收抱提][\p{Script=Han}]$/u.test(item.segment) ? [item.index + 1] : []));
        if (!singleCharacters.has(at) || /[摊铺店馆厂坊]/u.test(source[end] ?? "")) continue;
      }
      for (let i = at; i < end; i++) occupied.add(i);
      if (winner) selected.add(winner);
    }
  }
  return [...new Set([...sceneProps, ...names])].filter(name => selected.has(name));
}
