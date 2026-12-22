import { readBindings, readContext } from "@/lib/production/visual-bindings";
import type { Prisma } from "@prisma/client";

type AssetDependencyDatabase = Pick<
  Prisma.TransactionClient,
  "storyboardPanel" | "mediaAsset" | "editorProject"
>;

export type ChangedProjectAsset = {
  assetId?: string;
  kind: "character" | "location" | "prop";
  name: string;
  fields: string[];
};

export function storyboardPanelUsesChangedAsset(
  panel: { worldContextJson?: string | null; charactersJson: string | null; locationName: string | null; propsJson: string | null },
  asset: ChangedProjectAsset,
) {
  if (asset.assetId) {
    const links = readBindings(readContext(panel.worldContextJson)).links.filter(link => link.kind === asset.kind);
    if (links.some(link => link.id === asset.assetId)) return true;
    if (links.some(link => link.name === asset.name)) return false;
  }
  if (asset.kind === "character") return parseNames(panel.charactersJson).includes(asset.name);
  if (asset.kind === "location") return panel.locationName === asset.name;
  return parseNames(panel.propsJson).includes(asset.name);
}

export function selectedOutputs(panel: {
  imageAssetId: string | null; videoAssetId: string | null; lipSyncAssetId: string | null;
  videoSegments?: { videoAssetId: string | null }[];
}) {
  return [...new Set([panel.imageAssetId, panel.videoAssetId, panel.lipSyncAssetId,
    ...(panel.videoSegments ?? []).map(segment => segment.videoAssetId)].filter((id): id is string => !!id))];
}

export function protectedStatus(status?: string) {
  return !!status && ["approved", "locked", "confirmed", "final", "published"].includes(status);
}

/** Keep adopted media and approval states intact when their inputs change. */
export async function markAssetDependentPanelsStale(
  db: AssetDependencyDatabase,
  input: { userId: string; projectId: string; assets: ChangedProjectAsset[]; panelChanges?: Map<string, ChangedProjectAsset[]> },
) {
  const changedAssets = input.assets.filter((asset) => asset.name.trim() && asset.fields.length);
  if (!changedAssets.length && !input.panelChanges?.size) return { panelIds: [], episodeIds: [] };
  const panels = await db.storyboardPanel.findMany({
    where: { ...(input.panelChanges && { id: { in: [...input.panelChanges.keys()] } }), storyboard: { projectId: input.projectId, project: { userId: input.userId } } },
    select: {
      id: true,
      storyboard: { select: { episodeId: true, status: true } },
      status: true,
      updatedAt: true,
      worldContextJson: true,
      videoSegments: { select: { videoAssetId: true } },
      charactersJson: true,
      locationName: true,
      propsJson: true,
      imageAssetId: true,
      videoAssetId: true,
      lipSyncAssetId: true,
    },
  });
  const matches = (panel: typeof panels[number]) => input.panelChanges?.get(panel.id) ??
    changedAssets.filter(asset => storyboardPanelUsesChangedAsset(panel, asset));
  const affected = panels.filter(panel => matches(panel).length > 0);
  if (!affected.length) return { panelIds: [], episodeIds: [] };
  const panelIds = affected.map((panel) => panel.id);
  const episodeIds = [...new Set(affected.map((panel) => panel.storyboard.episodeId))];
  const mutable = affected.filter(panel => !protectedStatus(panel.status) && !protectedStatus(panel.storyboard.status));
  const stale: string[] = [];
  for (const panel of mutable) {
    const matched = matches(panel);
    if (!matched.every(asset => asset.assetId && asset.fields.length === 1 && asset.fields[0] === "visual_profile")) {
      stale.push(panel.id);
      continue;
    }
    const context = readContext(panel.worldContextJson);
    const previous = readBindings(context);
    const pending = [...new Set([...(previous.pending ?? []), ...matched.map(asset => asset.assetId!)])];
    const result = await db.storyboardPanel.updateMany({
      where: { id: panel.id, updatedAt: panel.updatedAt },
      data: { worldContextJson: JSON.stringify({ ...context, assetBindings: { ...previous, pending } }),
        ...(selectedOutputs(panel).length && { status: "stale" }) },
    });
    if (!result.count) throw new Error("分镜已在其他页面更新，请重新载入后再保存。");
  }
  if (stale.length) await db.storyboardPanel.updateMany({
    where: { id: { in: stale } },
    data: { status: "stale" },
  });
  const mediaAssetIds = [...new Set(affected.flatMap(selectedOutputs))];
  if (mediaAssetIds.length) {
    const mediaAssets = await db.mediaAsset.findMany({
      where: { id: { in: mediaAssetIds }, task: { userId: input.userId, projectId: input.projectId } },
      select: { id: true, metadataJson: true },
    });
    for (const media of mediaAssets) {
      const relatedPanels = affected.filter((panel) =>
        selectedOutputs(panel).includes(media.id),
      );
      const assetFields = relatedPanels.flatMap(matches)
        .flatMap((asset) => asset.fields.map((field) => `asset.${asset.kind}.${asset.name}.${field}`));
      const metadata = parseRecord(media.metadataJson);
      const previousStale = parseRecord(
        typeof metadata.productionConfigurationStale === "string"
          ? metadata.productionConfigurationStale
          : JSON.stringify(metadata.productionConfigurationStale ?? {}),
      );
      const previousFields = Array.isArray(previousStale.fields)
        ? previousStale.fields.filter((field): field is string => typeof field === "string")
        : [];
      metadata.productionConfigurationStale = {
        ...previousStale,
        fields: [...new Set([...previousFields, ...assetFields])],
        reason: "referenced_asset_changed",
        updatedAt: new Date().toISOString(),
      };
      await db.mediaAsset.update({
        where: { id: media.id },
        data: { metadataJson: JSON.stringify(metadata) },
      });
    }
  }
  await db.editorProject.updateMany({
    where: { episodeId: { in: episodeIds } },
    data: { renderStatus: "stale" },
  });
  return { panelIds, episodeIds };
}

function parseNames(value: string | null) {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseRecord(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}
