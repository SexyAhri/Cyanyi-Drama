import { Prisma } from "@prisma/client";
import { z } from "zod";
import { BillingError } from "@/lib/billing/errors";
import { parsePriceMultiplier } from "@/lib/billing/price-multiplier";
import { billingTransaction } from "@/lib/billing/transaction";
import { manageableChannelWhere } from "@/lib/server/channel-access";
import { prisma } from "@/lib/server/prisma";
import { defaultChannelGroup, type ChannelGroupInfo, type ManagedChannelGroup } from "./contract";

const id = z.string().trim().min(1).max(200);
const expectedVersion = z.number().int().nonnegative();
const groupInput = z.object({
  id: id.optional(), name: z.string().trim().min(1).max(48), multiplier: z.union([z.number(), z.string()]),
  sortOrder: z.number().int().min(0).max(999999), enabled: z.boolean(), restricted: z.boolean(),
  memberIds: z.array(id).max(1000), expectedVersion,
}).strict();
const moveInput = z.object({
  groupId: id.nullable(),
  channels: z.array(z.object({ id, groupId: id.nullable() }).strict()).min(1).max(500),
}).strict();
const removeInput = z.object({ id, expectedVersion, channelIds: z.array(id) }).strict();
const memberSelect = { id: true, displayName: true, email: true } as const;
export const groupSelect = {
  id: true, name: true, multiplier: true, enabled: true, restricted: true, sortOrder: true,
} as const;

export function groupInfo(group: Prisma.ChannelGroupGetPayload<{ select: typeof groupSelect }> | null): ChannelGroupInfo {
  if (!group) return defaultChannelGroup;
  return { id: group.id, name: group.name, multiplier: group.multiplier.toFixed(), enabled: group.enabled,
    restricted: group.restricted, sortOrder: group.sortOrder };
}

export async function listGroups(adminId: string): Promise<ManagedChannelGroup[]> {
  const groups = await prisma.channelGroup.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { ...groupSelect, version: true,
      members: { select: memberSelect, orderBy: { id: "asc" } },
      channels: { where: manageableChannelWhere(adminId), select: { id: true } },
    },
  });
  return groups.map(group => ({ ...groupInfo(group), id: group.id, version: group.version,
    members: group.members, channelIds: group.channels.map(c => c.id) }));
}

export function searchGroupMembers(query: string) {
  const term = query.trim().slice(0, 200);
  return prisma.user.findMany({
    where: { anonymous: false, ...(term ? { OR: [
      { displayName: { contains: term, mode: "insensitive" } },
      { email: { contains: term, mode: "insensitive" } }, { id: term },
    ] } : {}) },
    orderBy: [{ displayName: "asc" }, { id: "asc" }], take: 30, select: memberSelect,
  });
}

const stale = () => new BillingError("分组或所属渠道已变更，请刷新后重试。", 409);

export async function saveGroup(raw: unknown) {
  const result = groupInput.safeParse(raw);
  if (!result.success) throw new BillingError("请检查分组名称、倍率、排序和账号。");
  const { id: groupId, name, memberIds, restricted, enabled, sortOrder, expectedVersion } = result.data;
  if (name === defaultChannelGroup.name) throw new BillingError("默认分组名称已保留。");
  if (restricted && !memberIds.length) throw new BillingError("请至少指定一个可用账号。");
  const multiplier = parsePriceMultiplier(result.data.multiplier);
  const members = restricted ? [...new Set(memberIds)].map(id => ({ id })) : [];
  const data = { name, multiplier, sortOrder, enabled, restricted };
  try {
    return await billingTransaction(async tx => {
      if (members.length && await tx.user.count({ where: { id: { in: memberIds }, anonymous: false } }) !== members.length)
        throw new BillingError("指定账号不存在或已失效。");
      if (!groupId) {
        if (expectedVersion !== 0) throw stale();
        return tx.channelGroup.create({ data: { ...data, members: { connect: members } }, select: { id: true } });
      }
      return tx.channelGroup.update({
        where: { id: groupId, version: expectedVersion },
        data: { ...data, members: { set: members }, version: { increment: 1 } }, select: { id: true },
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") throw new BillingError("已有同名分组，请换一个名称。", 409);
      if (error.code === "P2025") throw stale();
    }
    throw error;
  }
}

export async function checkGroup(tx: Prisma.TransactionClient, groupId: string | null) {
  if (groupId !== null && !await tx.channelGroup.findUnique({ where: { id: groupId }, select: { id: true } }))
    throw new BillingError("目标分组已不存在，请刷新后重试。", 409);
}

export async function moveChannels(adminId: string, raw: unknown) {
  const result = moveInput.safeParse(raw);
  if (!result.success) throw new BillingError("请选择要移动的渠道和目标分组。");
  const { groupId, channels } = result.data;
  return billingTransaction(async tx => {
    await checkGroup(tx, groupId);
    const moved = await tx.channel.updateMany({
      where: { ...manageableChannelWhere(adminId), AND: [{ OR: channels }] }, data: { groupId },
    });
    if (moved.count !== channels.length) throw stale();
    return { count: moved.count };
  });
}

export async function deleteGroup(adminId: string, raw: unknown) {
  const result = removeInput.safeParse(raw);
  if (!result.success) throw new BillingError("请刷新后重新选择分组。");
  const { id: groupId, expectedVersion, channelIds } = result.data;
  return billingTransaction(async tx => {
    const current = await tx.channelGroup.findUnique({ where: { id: groupId }, select: {
      version: true, _count: { select: { channels: true } },
    } });
    if (!current || current.version !== expectedVersion || current._count.channels !== channelIds.length) throw stale();
    if (channelIds.length) {
      const moved = await tx.channel.updateMany({
        where: { ...manageableChannelWhere(adminId), groupId, id: { in: channelIds } }, data: { groupId: null },
      });
      if (moved.count !== channelIds.length) throw stale();
    }
    const deleted = await tx.channelGroup.deleteMany({ where: { id: groupId, version: expectedVersion } });
    if (!deleted.count) throw stale();
    return { count: channelIds.length };
  });
}
