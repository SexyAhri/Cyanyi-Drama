import type { StudioAgentContext, StudioLocale, StudioModelOption, StudioStageId, WorkspaceSnapshot } from "../types";

export type DirectorToolProps = {
  snapshot: WorkspaceSnapshot;
  context: StudioAgentContext;
  locale: StudioLocale;
  model?: StudioModelOption;
  models: StudioModelOption[];
  instruction?: string;
  onRefresh: () => Promise<unknown> | void;
  beforeSend?: () => Promise<boolean>;
  onLocate: (episodeId: string, panelId?: string, stageId?: StudioStageId,
    focus?: { assetId?: string; media?: "image" | "video" }) => void;
  onDraft: (message: string) => void;
  onTasks: (episodeId?: string) => void;
};
