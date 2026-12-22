"use client";

import { useState } from "react";
import { Copy, FolderInput, Folders, LoaderCircle, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TableRow, TableCell } from "@/components/ui/table";
import { defaultChannelGroup, type ChannelGroupInfo, type ManagedChannelGroup } from "@/lib/channel-groups/contract";
import { ChannelGroupSelect, GroupLabel } from "./channel-group-select";
import { ChannelGroupManager } from "./channel-group-manager";
import { modelAdminApi, requestError } from "./model-admin-api";

type ChannelItem = {
  id: string; name: string; baseUrl: string; group: ChannelGroupInfo; enabled: boolean; modelIds: string[];
  modelOptions: Array<{ id: string; name: string; modelId?: string }>;
};

export function ChannelList<T extends ChannelItem>({ channels, groups, adminId, loading, error, deletingId, protocol, onAdd, onEdit, onCopy, onDelete, onRefresh }: {
  channels: T[]; groups: ManagedChannelGroup[]; adminId: string; loading: boolean; error: string; deletingId: string | null;
  protocol: (channel: T) => string; onAdd: (group: ChannelGroupInfo) => void; onEdit: (channel: T) => void;
  onCopy: (channel: T) => void; onDelete: (channel: T) => Promise<boolean>; onRefresh: () => void;
}) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [manage, setManage] = useState(false);
  const [remove, setRemove] = useState<T | null>(null);
  const [move, setMove] = useState(false);
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [moveError, setMoveError] = useState("");
  const activeGroup = groups.find(group => group.id === filter);
  const groupKey = activeGroup || filter === "default" ? filter : "all";
  const search = query.trim().toLowerCase();
  const visible = channels.filter(channel => {
    if (groupKey !== "all" && (channel.group.id ?? "default") !== groupKey) return false;
    if (!search || [channel.name, channel.baseUrl, protocol(channel)].some(text => text.toLowerCase().includes(search))) return true;
    const ids = new Set(channel.modelIds);
    return channel.modelOptions.some(model => ids.has(model.id) && (model.modelId || model.name).toLowerCase().includes(search));
  });
  const checked = new Set(selected);
  const chosen = visible.filter(channel => checked.has(channel.id));
  const nextGroup = target === "default" ? defaultChannelGroup : groups.find(group => group.id === target);
  const affected = nextGroup ? chosen.filter(channel => channel.group.id !== nextGroup.id) : [];
  function refresh() { setSelected([]); onRefresh(); }
  async function moveChannels() {
    if (!nextGroup || !affected.length || saving) return;
    setSaving(true);
    setMoveError("");
    try {
      await modelAdminApi("/api/admin/channel-groups", { method: "PATCH", body: {
        groupId: nextGroup.id, channels: affected.map(channel => ({ id: channel.id, groupId: channel.group.id })),
      } });
      toast.success(`已将 ${affected.length} 个渠道移到「${nextGroup.name}」`);
      setMove(false);
      refresh();
    } catch (e) { setMoveError(requestError(e)); }
    finally { setSaving(false); }
  }
  const all = visible.length > 0 && chosen.length === visible.length;
  return <>
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <div className="relative min-w-0 basis-[calc(100%-2.75rem)] sm:max-w-sm sm:min-w-40 sm:flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="搜索渠道" className="pl-8" type="search" value={query} placeholder="渠道、协议或上游模型"
          onChange={event => { setQuery(event.target.value); setSelected([]); }} />
      </div>
      <Button variant="outline" size="icon" title="刷新" aria-label="刷新" disabled={loading} onClick={refresh}><RefreshCw className={loading ? "animate-spin" : ""} /></Button>
      <ChannelGroupSelect all label="筛选分组" groups={groups} value={groupKey} className="min-w-24 flex-1 sm:max-w-52"
        onChange={value => { setFilter(value); setSelected([]); }} />
      <div className="ml-auto flex gap-2">
        <Button variant="outline" onClick={() => setManage(true)} disabled={!adminId || loading}><Folders />分组管理</Button>
        <Button onClick={() => onAdd(activeGroup ?? defaultChannelGroup)} disabled={loading || !!error}><Plus />添加渠道</Button>
      </div>
    </div>
    {error && <div className="flex items-center gap-2 text-sm text-destructive" role="alert">{error}<Button variant="outline" size="sm" onClick={refresh}>重试</Button></div>}
    {chosen.length > 0 && <div className="flex shrink-0 items-center gap-2 text-sm">
      <span className="mr-auto">已选 {chosen.length} 个渠道</span>
      <Button size="sm" variant="ghost" onClick={() => setSelected([])}>取消选择</Button>
      <Button size="sm" variant="secondary" disabled={loading} onClick={() => { setMove(true); setTarget(""); setMoveError(""); }}><FolderInput />移动到分组</Button>
    </div>}
    <DataTable label="模型渠道" loading={loading} headers={[
      <Checkbox key="all" aria-label={`选择全部 ${visible.length} 个匹配渠道`} checked={all} indeterminate={!!chosen.length && !all}
        disabled={!visible.length || loading} onCheckedChange={value => setSelected(value ? visible.map(channel => channel.id) : [])} />,
      "渠道 / 协议", "分组 / 倍率", "接口地址", "模型数", <span key="actions" className="block pr-2 text-right">操作</span>,
    ]} empty={error ? "暂时无法加载渠道" : query || groupKey !== "all" ? "没有匹配的渠道" : "暂无渠道，点击「添加渠道」开始配置"}
      className="table-fixed [&_th:first-child]:w-9 [&_th:last-child]:w-28 [&_th:nth-child(5)]:w-20 max-lg:[&_tr>:nth-child(4)]:hidden max-md:[&_tr>:nth-child(5)]:hidden max-sm:[&_tr>:nth-child(3)]:hidden">
      {visible.map(channel => <TableRow key={channel.id} data-state={checked.has(channel.id) ? "selected" : undefined}>
        <TableCell><Checkbox aria-label={`选择渠道 ${channel.name}`} checked={checked.has(channel.id)}
          onCheckedChange={value => setSelected(list => value ? [...list, channel.id] : list.filter(id => id !== channel.id))} /></TableCell>
        <TableCell>
          <div className="flex items-center gap-1.5"><button type="button" onClick={() => onEdit(channel)} className="truncate text-left font-medium hover:underline" title={channel.name}>{channel.name}</button>
            {!channel.enabled && <span className="shrink-0 text-xs text-destructive">已停用</span>}</div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">{protocol(channel)}<span className="md:hidden"> · {channel.modelIds.length} 个模型</span></div>
          <div className="mt-1 text-xs sm:hidden"><GroupLabel group={channel.group} /></div>
        </TableCell>
        <TableCell><GroupLabel group={channel.group} /></TableCell>
        <TableCell className="truncate text-muted-foreground" title={channel.baseUrl}>{channel.baseUrl || "—"}</TableCell>
        <TableCell className="tabular-nums">{channel.modelIds.length}</TableCell>
        <TableCell><div className="flex justify-end gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => onEdit(channel)} title="编辑渠道" aria-label={`编辑渠道 ${channel.name}`}><Pencil /></Button>
          <Button variant="ghost" size="icon-sm" onClick={() => onCopy(channel)} title="复制渠道" aria-label={`复制渠道 ${channel.name}`}><Copy /></Button>
          <Button variant="ghost" size="icon-sm" onClick={() => setRemove(channel)} title="删除渠道" aria-label={`删除渠道 ${channel.name}`}><Trash2 /></Button>
        </div></TableCell>
      </TableRow>)}
    </DataTable>
    {manage && <ChannelGroupManager groups={groups} defaultCount={channels.filter(c => !c.group.id).length} adminId={adminId}
      onRefresh={refresh} onClose={() => setManage(false)} />}
    <Dialog open={move} onOpenChange={open => { if (!saving) setMove(open); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>移动到分组</DialogTitle>
          <DialogDescription className="max-h-24 overflow-auto break-words">已选 {chosen.length} 个渠道 · {chosen.map(channel => channel.name).join("、")}</DialogDescription>
        </DialogHeader>
        <ChannelGroupSelect groups={groups} label="目标分组" value={target} onChange={value => { setTarget(value); setMoveError(""); }} disabled={saving} />
        {nextGroup && <p className="text-sm text-muted-foreground">{!affected.length ? "所选渠道均已在此分组。" :
          !nextGroup.enabled ? "该组已停用，移入后渠道将不可用。" : nextGroup.restricted ? "移入后只有该组指定的账号可用。" :
          "移入后将按渠道原有权限开放，分组倍率为 " + nextGroup.multiplier + "×。"}</p>}
        {moveError && <p role="alert" className="text-sm text-destructive">{moveError}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setMove(false)}>取消</Button>
          <Button onClick={() => void moveChannels()} disabled={saving || !affected.length}>{saving && <LoaderCircle className="animate-spin" />}确认移动{affected.length ? ` ${affected.length} 个渠道` : ""}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={!!remove} onOpenChange={open => { if (!open && !deletingId) setRemove(null); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={!deletingId}>
        <DialogHeader><DialogTitle>删除渠道</DialogTitle>
          <DialogDescription className="break-words">确认删除「{remove?.name}」及其模型绑定？使用这个渠道的任务将无法继续。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setRemove(null)} disabled={!!deletingId}>取消</Button>
          <Button variant="destructive" disabled={!!deletingId} onClick={async () => {
            if (remove && await onDelete(remove)) { setRemove(null); refresh(); }
          }}>确认删除</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
