export type ChannelGroupInfo = {
  id: string | null;
  name: string;
  multiplier: string;
  enabled: boolean;
  restricted: boolean;
  sortOrder: number;
};

export const defaultChannelGroup: ChannelGroupInfo = {
  id: null, name: "默认分组", multiplier: "1", enabled: true, restricted: false, sortOrder: 0,
};

export type GroupMember = { id: string; displayName: string; email: string | null };
export type ManagedChannelGroup = ChannelGroupInfo & {
  id: string;
  version: number;
  members: GroupMember[];
  channelIds: string[];
};

export type ChannelGroupDraft = {
  id?: string;
  name: string;
  multiplier: string;
  enabled: boolean;
  restricted: boolean;
  sortOrder: number;
  expectedVersion: number;
  memberIds: string[];
};

export function groupCaption(group: ChannelGroupInfo, en = false) {
  return (en && !group.id ? "Default" : group.name) + " · " + group.multiplier + "×";
}
