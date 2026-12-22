"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { defaultChannelGroup, type ChannelGroupDraft, type GroupMember, type ManagedChannelGroup } from "@/lib/channel-groups/contract";
import { GroupLabel } from "./channel-group-select";
import { modelAdminApi, requestError } from "./model-admin-api";

const path = "/api/admin/channel-groups";
type Action = { type: "edit"; group?: ManagedChannelGroup } | { type: "delete"; group: ManagedChannelGroup };

function AccountPicker({ members, onChange }: { members: GroupMember[]; onChange: (next: GroupMember[]) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GroupMember[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void modelAdminApi<{ accounts: GroupMember[] }>(path + "?accounts=" + encodeURIComponent(query), { signal: controller.signal })
        .then(data => { if (!controller.signal.aborted) { setResults(data.accounts); setError(""); } })
        .catch(e => { if (!controller.signal.aborted) setError(requestError(e)); })
        .finally(() => { if (!controller.signal.aborted) setPending(false); });
    }, query ? 220 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, retry]);
  const remove = (id: string) => onChange(members.filter(member => member.id !== id));
  return <div className="grid min-w-0 gap-2">
    <Label htmlFor="group-account-search">可用账号 · {members.length}</Label>
    {members.length > 0 && <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
      {members.map(member => <Button key={member.id} type="button" variant="secondary" size="sm" className="max-w-full"
        aria-label={`移除 ${member.displayName} ${member.email || member.id}`} title={member.email || member.id} onClick={() => remove(member.id)}>
        <span className="truncate">{member.displayName || member.email || member.id}</span><X />
      </Button>)}
    </div>}
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input id="group-account-search" type="search" value={query} className="pl-8" placeholder="搜索昵称、邮箱或账号 ID"
        onChange={event => { setQuery(event.target.value); setPending(true); }} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
    </div>
    <div className="max-h-56 min-h-12 overflow-y-auto rounded-md bg-muted/40" aria-live="polite">
      {pending ? <p className="p-3 text-xs">正在查找账号…</p>
        : error ? <div className="p-2 text-sm">{error} <Button size="sm" variant="outline" type="button" onClick={() => { setPending(true); setRetry(x => x + 1); }}>重试</Button></div>
        : !results.length ? <p className="p-3 text-xs text-muted-foreground">未找到匹配账号</p>
        : results.map(account => <label key={account.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted">
          <Checkbox checked={members.some(m => m.id === account.id)} onCheckedChange={checked => checked ? onChange([...members, account]) : remove(account.id)} />
          <span className="min-w-0"><span className="block truncate">{account.displayName || "未命名"}</span>
            <span className="block truncate text-xs text-muted-foreground">{account.email || account.id}</span></span>
        </label>)}
    </div>
  </div>;
}

function newDraft(group?: ManagedChannelGroup): ChannelGroupDraft {
  return {
    id: group?.id, expectedVersion: group?.version ?? 0, name: group?.name ?? "", multiplier: group?.multiplier ?? "1",
    sortOrder: group?.sortOrder ?? 0, enabled: group?.enabled ?? true, restricted: group?.restricted ?? false,
    memberIds: group?.members.map(member => member.id) ?? [],
  };
}

export function ChannelGroupManager({ groups, defaultCount, adminId, onRefresh, onClose }: {
  groups: ManagedChannelGroup[]; defaultCount: number; adminId: string; onRefresh: () => void; onClose: () => void;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [draft, setDraft] = useState(newDraft);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const group = action?.group;
  function open(next: Action | null) {
    setAction(next);
    setDraft(newDraft(next?.group));
    setMembers(next?.group?.members ?? []);
    setDiscard(false);
    setError("");
  }
  function back() {
    if (saving) return;
    if (!action) return onClose();
    if (action.type === "edit" && JSON.stringify(draft) !== JSON.stringify(newDraft(group))) return setDiscard(true);
    open(null);
  }
  async function submit() {
    if (!action || saving) return;
    setSaving(true);
    setError("");
    try {
      if (action.type === "delete") {
        const { id, channelIds, version } = action.group;
        await modelAdminApi(path, { method: "DELETE", body: { id, channelIds, expectedVersion: version } });
        toast.success(channelIds.length ? `已删除分组，${channelIds.length} 个渠道已移回默认分组` : "已删除分组");
      } else {
        await modelAdminApi(path, { method: "PUT", body: { ...draft, memberIds: draft.restricted ? draft.memberIds : [] } });
        toast.success(group ? "已保存分组" : "已创建分组");
      }
      open(null);
      onRefresh();
    } catch (e) { setError(requestError(e)); }
    finally { setSaving(false); }
  }
  return <Sheet open onOpenChange={value => { if (!value) back(); }}>
    <SheetContent showCloseButton={!saving && !action} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[28rem]">
      <SheetHeader className="shrink-0 flex-row items-center gap-2">
        {action && <Button size="icon-sm" variant="ghost" aria-label="返回分组列表" onClick={back} disabled={saving}><ArrowLeft /></Button>}
        <SheetTitle>{!action ? "渠道分组" : action.type === "delete" ? "删除分组" : group ? "编辑分组" : "新建分组"}</SheetTitle>
      </SheetHeader>
      {!action ? <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <Button onClick={() => open({ type: "edit" })} className="mb-3 w-full" variant="outline"><Plus />新建分组</Button>
        <div className="px-2 py-3">
          <GroupLabel group={defaultChannelGroup} />
          <div className="mt-1 text-xs text-muted-foreground">{defaultCount} 个渠道 · 公开 · 固定倍率</div>
        </div>
        {groups.map(item => <div key={item.id} className="flex items-center gap-1 rounded-lg px-2 py-3 hover:bg-muted/60">
          <div className="min-w-0 flex-1">
            <GroupLabel group={item} />
            <div className="mt-1 text-xs text-muted-foreground">{item.channelIds.length} 个渠道 · {item.restricted ? `指定 ${item.members.length} 个账号` : "公开"} · 排序 {item.sortOrder}</div>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label={`编辑分组 ${item.name}`} onClick={() => open({ type: "edit", group: item })}><Pencil /></Button>
          <Button variant="ghost" size="icon-sm" aria-label={`删除分组 ${item.name}`} onClick={() => open({ type: "delete", group: item })}><Trash2 /></Button>
        </div>)}
      </div> : <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => { event.preventDefault(); if (!discard) void submit(); }}>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">
          {action.type === "delete" ? <div className="space-y-3 leading-6">
            <p className="break-words">确认删除「{action.group.name}」？</p>
            {action.group.channelIds.length > 0 && <p className="text-destructive">其中 {action.group.channelIds.length} 个渠道将回到公开的默认分组，分组倍率恢复为 1×。原分组的账号和停用限制将解除。</p>}
          </div> : <fieldset disabled={saving} className="grid min-w-0 gap-5">
            <div className="grid gap-2">
              <Label htmlFor="channel-group-name">分组名称</Label>
              <Input autoFocus id="channel-group-name" required maxLength={48} value={draft.name} placeholder="例如，内部制作"
                onChange={event => setDraft({ ...draft, name: event.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="channel-group-rate">分组倍率</Label>
                <Input id="channel-group-rate" inputMode="decimal" required value={draft.multiplier} onChange={event => setDraft({ ...draft, multiplier: event.target.value })} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="channel-group-order">排序（小号在前）</Label>
                <Input id="channel-group-order" type="number" min={0} max={999999} required value={Number.isNaN(draft.sortOrder) ? "" : draft.sortOrder}
                  onChange={event => setDraft({ ...draft, sortOrder: event.target.valueAsNumber })} />
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">生效单价 = 基价 × 全站倍率 × 分组倍率。填 0 时，已定价的模型免费。</p>
            </div>
            <label className="flex items-center justify-between gap-3">启用分组<Switch checked={draft.enabled} onCheckedChange={enabled => setDraft({ ...draft, enabled })} /></label>
            <label className="flex items-center justify-between gap-3">仅指定账号可用<Switch checked={draft.restricted} onCheckedChange={restricted => setDraft({ ...draft, restricted })} /></label>
            {draft.restricted && <AccountPicker members={members} onChange={next => {
              setMembers(next);
              setDraft({ ...draft, memberIds: next.map(m => m.id) });
            }} />}
            {draft.restricted && !draft.memberIds.includes(adminId) && <p className="text-xs text-muted-foreground">当前账号未入选，创作时无法使用此组。</p>}
            {group && group.channelIds.length > 0 && <p className="text-xs leading-5 text-muted-foreground">
              将影响 {group.channelIds.length} 个渠道。{!draft.enabled ? "停用后，待执行任务也不能调用这些渠道。" :
                !draft.restricted && group.restricted ? "保存后，原本有渠道权限的账号都能使用此组。" : "已提交任务的价格不变。"}
            </p>}
          </fieldset>}
        </div>
        <div className="grid shrink-0 gap-3 p-4">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {discard ? <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto">放弃修改？</span>
            <Button type="button" variant="outline" onClick={() => setDiscard(false)}>继续编辑</Button>
            <Button type="button" variant="destructive" onClick={() => open(null)}>放弃修改</Button>
          </div> : <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={back} disabled={saving}>取消</Button>
            <Button type="submit" variant={action.type === "delete" ? "destructive" : "default"} disabled={saving}>
              {saving && <LoaderCircle className="animate-spin" />}{action.type === "delete" ? "确认删除" : "保存分组"}
            </Button>
          </div>}
        </div>
      </form>}
    </SheetContent>
  </Sheet>;
}
