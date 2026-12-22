"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import type { WorkspaceSnapshot } from "../types";
import { createWorkspaceHistory, workspaceParams } from "../workspace-history";

type Navigation = {
  searchParams: URLSearchParams;
  replace: (params: URLSearchParams) => void;
};

export const WorkspaceNavigationContext = createContext<Navigation | null>(null);

export function useWorkspaceNavigation(userId: string, projectId: string, snapshot: WorkspaceSnapshot | null) {
  const history = useMemo(() => createWorkspaceHistory(userId, projectId), [userId, projectId]);
  const entry = useSyncExternalStore(history.subscribe, history.read, () => null);
  // For same-project links Next renders the destination before it updates window.location.
  const query = useSearchParams().toString() || entry;
  const searchParams = useMemo(() => snapshot
    ? workspaceParams(query, userId, snapshot)
    : new URLSearchParams(query ?? ""), [query, userId, snapshot]);

  useLayoutEffect(() => {
    if (snapshot) history.replace(searchParams);
  }, [history, searchParams, snapshot]);

  return useMemo(() => ({ ...history, searchParams }), [history, searchParams]);
}

// The settings panels also run outside a project, where their query stays in the URL.
export function useSettingsNavigation() {
  const workspace = useContext(WorkspaceNavigationContext);
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const replace = useCallback((params: URLSearchParams) => {
    router.replace(pathname + "?" + params, { scroll: false });
  }, [pathname, router]);
  return workspace ?? { searchParams, replace };
}
