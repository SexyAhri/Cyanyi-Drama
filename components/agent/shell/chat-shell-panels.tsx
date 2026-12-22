"use client";

import {
  Archive,
  ArchiveRestore,
  Bot,
  Check,
  MessageSquare,
  Pin,
  Search,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { AgentSettingsDialog } from "./agent-settings-dialog";
import type { ShellCopy } from "./chat-shell-i18n";
import type {
  ModelOption,
  ChannelModelUpdate,
  RuntimeConnectionSettings,
  ShellThread,
  ShellUser,
} from "./chat-shell-types";
import type { ShellSettings } from "./shell-settings";

export type ShellPanel = "archive" | "help" | "search" | "settings";

type ChatShellPanelsProps = {
  activeThreadId: string | null;
  appVersion?: string;
  archivedThreads: ShellThread[];
  copy: ShellCopy;
  models: ModelOption[];
  onOpenChange: (panel: ShellPanel | null) => void;
  onRuntimeConnectionClear: () => void;
  onRuntimeConnectionChange: (settings: RuntimeConnectionSettings) => void;
  onModelsChange?: (update: ChannelModelUpdate) => void;
  onTestRuntimeConnection: () => void;
  onSearchChange: (value: string) => void;
  onSelectThread: (threadId: string) => void;
  onSettingsChange: (settings: ShellSettings) => void;
  onUnarchiveThread?: (threadId: string) => void;
  openPanel: ShellPanel | null;
  searchQuery: string;
  searchResults: ShellThread[];
  runtimeConnection: RuntimeConnectionSettings;
  settings: ShellSettings;
  user?: ShellUser | null;
};

export function ChatShellPanels({
  activeThreadId,
  appVersion,
  archivedThreads,
  copy,
  models,
  onOpenChange,
  onRuntimeConnectionClear,
  onRuntimeConnectionChange,
  onModelsChange,
  onSearchChange,
  onSelectThread,
  onSettingsChange,
  onTestRuntimeConnection,
  onUnarchiveThread,
  openPanel,
  searchQuery,
  searchResults,
  runtimeConnection,
  settings,
  user,
}: ChatShellPanelsProps) {
  return (
    <>
      <ShellDialog
        description={copy.searchDescription}
        icon={<Search />}
        onOpenChange={(open) => onOpenChange(open ? "search" : null)}
        open={openPanel === "search"}
        title={copy.searchChats}
      >
        <Input
          aria-label={copy.searchChats}
          autoFocus
          className="shrink-0"
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={copy.searchPlaceholder}
          value={searchQuery}
        />
        <ThreadList
          activeThreadId={activeThreadId}
          emptyLabel={copy.noMatchingChats}
          items={searchResults}
          onSelect={(threadId) => {
            onSelectThread(threadId);
            onOpenChange(null);
          }}
        />
      </ShellDialog>

      <ShellDialog
        description={copy.archiveDescription}
        icon={<Archive />}
        onOpenChange={(open) => onOpenChange(open ? "archive" : null)}
        open={openPanel === "archive"}
        title={copy.archivedChats}
      >
        <ThreadList
          activeThreadId={activeThreadId}
          emptyLabel={copy.archiveEmpty}
          items={archivedThreads}
          onRestore={onUnarchiveThread}
          onSelect={(threadId) => {
            onSelectThread(threadId);
            onOpenChange(null);
          }}
        />
      </ShellDialog>

      <ShellDialog
        description={copy.helpDescription}
        icon={<Bot />}
        onOpenChange={(open) => onOpenChange(open ? "help" : null)}
        open={openPanel === "help"}
        title={copy.help}
      >
        <div className="grid gap-2 overflow-y-auto text-sm">
          <HelpRow label={copy.helpNewChat} value={copy.helpNewChatValue} />
          <HelpRow label={copy.helpSearch} value={copy.helpSearchValue} />
          <HelpRow label={copy.helpSettings} value={copy.helpSettingsValue} />
          {appVersion && <HelpRow label={copy.projectVersion} value={`v${appVersion}`} />}
        </div>
      </ShellDialog>

      <AgentSettingsDialog
        copy={copy}
        models={models}
        onModelsChange={onModelsChange}
        onOpenChange={(open) => onOpenChange(open ? "settings" : null)}
        onRuntimeConnectionChange={onRuntimeConnectionChange}
        onRuntimeConnectionClear={onRuntimeConnectionClear}
        onSettingsChange={onSettingsChange}
        onTestRuntimeConnection={onTestRuntimeConnection}
        open={openPanel === "settings"}
        runtimeConnection={runtimeConnection}
        settings={settings}
        user={user}
      />
    </>
  );
}

function ShellDialog({
  className,
  children,
  description,
  icon,
  onOpenChange,
  open,
  title,
}: React.PropsWithChildren<{
  className?: string;
  description: string;
  icon: React.ReactNode;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}>) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className={cn("max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-lg", className)}>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">
              {icon}
            </div>
            <DialogTitle>{title}</DialogTitle>
          </div>
          <DialogDescription className="sr-only">{description}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 min-w-0 flex-col gap-3">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

function ThreadList({
  activeThreadId,
  emptyLabel,
  items,
  onRestore,
  onSelect,
}: {
  activeThreadId: string | null;
  emptyLabel: string;
  items: ShellThread[];
  onRestore?: (threadId: string) => void;
  onSelect: (threadId: string) => void;
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="min-h-0 space-y-1 overflow-y-auto overscroll-contain">
      {items.map((item) => {
        const Icon = item.archived ? Archive : item.pinned ? Pin : item.icon ?? MessageSquare;

        return (
          <div className="relative" key={item.id}>
            <Button
              aria-current={item.id === activeThreadId ? "true" : undefined}
              className={cn("h-10 w-full justify-start px-2 aria-current:bg-accent aria-current:text-primary", onRestore && "pr-9")}
              onClick={() => onSelect(item.id)}
              title={item.title}
              type="button"
              variant="ghost"
            >
              <Icon />
              <span className="truncate">{item.title}</span>
              {item.id === activeThreadId && <Check className="ml-auto" />}
            </Button>
            {onRestore ? (
              <Button
                aria-label="Unarchive chat"
                className="absolute right-1 top-1"
                onClick={(event) => {
                  event.stopPropagation();
                  onRestore(item.id);
                }}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <ArchiveRestore />
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function HelpRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-baseline gap-2">
      <span className="font-medium">{label}</span>
      <span className="text-muted-foreground">{value}</span>
    </div>
  );
}
