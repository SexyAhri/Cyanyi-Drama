export type VideoPromptMention = {
  name: string;
  kind: "character" | "location" | "prop" | "voice";
};

export function shotPromptMentions(shot: { characters: string[]; props: string[]; locationName: string | null }, voices: readonly string[] = []): VideoPromptMention[] {
  return [
    ...(shot.locationName ? [{ name: shot.locationName, kind: "location" as const }] : []),
    ...shot.characters.map(name => ({ name, kind: "character" as const })),
    ...shot.props.map(name => ({ name, kind: "prop" as const })),
    ...voices.map(name => ({ name, kind: "voice" as const })),
  ].filter(({ name }) => name.trim());
}

export function mentionToken({ name, kind }: VideoPromptMention) {
  return (kind === "voice" ? "#" : "@") + name;
}

export function videoPromptMentionMatches(value: string, mentions: readonly VideoPromptMention[]) {
  const tokens = new Map(mentions.map(mention => [mentionToken(mention), mention]));
  const variants = [...tokens.keys()].sort((a, b) => b.length - a.length).map(token => {
    const literal = token.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return /[A-Za-z0-9_]$/u.test(token) ? `${literal}(?![A-Za-z0-9_])` : literal;
  });
  if (!variants.length) return [];
  const speech = [...value.matchAll(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"|(?:【声音与台词】|\[Sound and speech\])[\s\S]*?(?:【声音与台词结束】|\[End sound and speech\])/gu)];
  return [...value.matchAll(new RegExp(`(?<![A-Za-z0-9_.])(?:${variants.join("|")})`, "gu"))]
    .filter(match => !speech.some(quote => match.index >= quote.index && match.index < quote.index + quote[0].length))
    .map(match => ({ start: match.index, end: match.index + match[0].length, ...tokens.get(match[0])! }));
}
