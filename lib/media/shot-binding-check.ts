import { readBindings, readContext } from "@/lib/production/visual-bindings";
import { prisma } from "@/lib/server/prisma";

/** A deleted asset and a later asset with its name are not interchangeable.
 * Validate only new submissions, leaving an already captured task immutable. */
export async function shotBindingsCurrent(owner: { userId: string; projectId: string }, raw?: string | null) {
  const { links } = readBindings(readContext(raw));
  if (!links.length) return true;
  return (await prisma.project.count({
    where: { id: owner.projectId, userId: owner.userId, AND: links.map(({ kind, id, name }) => {
      const relation = { some: { id, name } };
      if (kind === "character") return { characters: relation };
      if (kind === "location") return { locations: relation };
      return { props: relation };
    }) },
  })) === 1;
}
