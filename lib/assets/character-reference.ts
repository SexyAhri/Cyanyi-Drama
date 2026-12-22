/** A primary name wins. Never treat a partial alias or an ambiguous alias as a match. */
export function characterReference<T extends { name: string; aliases?: string[] | string | null }>(
  people: T[], name: string,
): T | undefined {
  const value = name.trim();
  if (!value) return;
  const exact = people.find(person => person.name.trim() === value);
  if (exact) return exact;
  const matches = people.filter(person => {
    let aliases: unknown = person.aliases;
    if (typeof aliases === "string") {
      try { aliases = JSON.parse(aliases); } catch { return false; }
    }
    return Array.isArray(aliases) && aliases.some(alias => typeof alias === "string" && alias.trim() === value);
  });
  return matches.length === 1 ? matches[0] : undefined;
}
