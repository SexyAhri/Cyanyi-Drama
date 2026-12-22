"use client";

import { LockKeyhole } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { defaultChannelGroup, groupCaption, type ChannelGroupInfo } from "@/lib/channel-groups/contract";
import { cn } from "@/lib/utils";

export function GroupLabel({ group }: { group: ChannelGroupInfo }) {
  return <span className="flex min-w-0 items-center gap-1.5">
    {group.restricted && <LockKeyhole aria-label="指定账号" className="size-3 shrink-0 text-muted-foreground" />}
    <span className="truncate" title={group.name}>{group.name}</span>
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{group.multiplier}×</span>
    {!group.enabled && <span className="shrink-0 text-xs text-destructive">已停用</span>}
  </span>;
}

export function ChannelGroupSelect({ value, onChange, groups, label, all, className, disabled }: {
  value: string; onChange: (id: string) => void; groups: ChannelGroupInfo[]; label: string;
  all?: boolean; className?: string; disabled?: boolean;
}) {
  const options = [defaultChannelGroup, ...groups.filter(group => group.id)];
  const selected = options.find(group => (group.id ?? "default") === value);
  return <Select value={value} onValueChange={next => { if (next) onChange(next); }} disabled={disabled}>
    <SelectTrigger aria-label={label} className={cn("w-full min-w-0", className)}>
      <SelectValue className="truncate">{selected ? <GroupLabel group={selected} /> : all ? "全部分组" : "选择分组"}</SelectValue>
    </SelectTrigger>
    <SelectContent>
      {all && <SelectItem value="all">全部分组</SelectItem>}
      {options.map(group => <SelectItem key={group.id ?? "default"} value={group.id ?? "default"} label={groupCaption(group)}>
        <GroupLabel group={group} />
      </SelectItem>)}
    </SelectContent>
  </Select>;
}
