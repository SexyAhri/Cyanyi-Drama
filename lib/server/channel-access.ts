import type { Prisma } from "@prisma/client";

export function accessibleChannelWhere(
  userId: string,
  id?: string,
): Prisma.ChannelWhereInput {
  return {
    ...(id ? { id } : {}),
    enabled: true,
    OR: [{ scope: "SYSTEM" }, { scope: "USER", userId }],
    AND: [{
      OR: [
        { groupId: null },
        { group: { is: { enabled: true, OR: [
          { restricted: false },
          { members: { some: { id: userId, anonymous: false } } },
        ] } } },
      ],
    }],
  };
}

export function manageableChannelWhere(
  adminUserId: string,
  id?: string,
): Prisma.ChannelWhereInput {
  return {
    ...(id ? { id } : {}),
    OR: [{ scope: "SYSTEM" }, { scope: "USER", userId: adminUserId }],
  };
}
