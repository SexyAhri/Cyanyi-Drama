"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import {
  Copy,
  Eye,
  EyeOff,
  ListFilter,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { channelBaseUrl, providerDestinationChanged } from "@/lib/providers/endpoint";
import { isOfficialVideoProtocol, officialEndpointValid, officialVideoCapabilities, officialVideoService, officialVideoServices } from "@/lib/providers/media/official/catalog";
import { submitCredentials } from "@/lib/auth/credential-request";
import { TableRow, TableCell } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AUTODL_COMFYUI_BASE_URL } from "@/lib/providers/media/autodl-comfyui-workflows";
import { BAILIAN_DASHSCOPE_BASE_URL_PLACEHOLDER } from "@/lib/providers/media/bailian-dashscope-models";
import {
  AGNES_AI_BASE_URL,
  AGNES_AI_MODELS,
} from "@/lib/providers/agnes-ai";

import type { ShellCopy } from "./chat-shell-i18n";
import type {
  ModelOption,
  ChannelModelUpdate,
  ChannelProtocol,
  RuntimeConnectionSettings,
} from "./chat-shell-types";

type ChannelConfig = {
  id: string;
  name: string;
  protocol: ChannelProtocol;
  baseUrl: string;
  apiKey: string;
  apiKeys: string[];
  apiKeyMode: "single" | "batch";
  configuredApiKeyCount: number;
  modelIds: string[];
  modelOptions: ModelOption[];
  modelCapabilities: Record<string, ChannelCapability[]>;
};

type ChannelCapability = "image" | "video" | "text" | "audio";

type ApiChannel = {
  id: string;
  name: string;
  protocol: ChannelProtocol;
  baseUrl: string;
  apiKeys: string[];
  apiKeyCount?: number;
  models?: Array<ModelOption & { selected?: boolean }>;
};

const defaultCapabilities: ChannelCapability[] = [
  "image",
  "video",
  "text",
  "audio",
];

type ChannelDraft = ChannelConfig;

type ChannelSettingsPanelProps = {
  copy: ShellCopy;
  models: ModelOption[];
  onRuntimeConnectionChange: (settings: RuntimeConnectionSettings) => void;
  onRuntimeConnectionClear: () => void;
  onModelsChange?: (update: ChannelModelUpdate) => void;
  onRefreshModels?: () => void;
  runtimeConnection: RuntimeConnectionSettings;
  showToolbar?: boolean;
};

export type ChannelSettingsPanelHandle = {
  openCreate: () => void;
};

export const ChannelSettingsPanel = forwardRef<
  ChannelSettingsPanelHandle,
  ChannelSettingsPanelProps
>(function ChannelSettingsPanel(
  {
    copy,
    models,
    onRuntimeConnectionChange,
    onRuntimeConnectionClear,
    onModelsChange,
    runtimeConnection,
    showToolbar = true,
  },
  ref,
) {
  const [channels, setChannels] = useState<ChannelConfig[]>(() =>
    createInitialChannels(copy, runtimeConnection, models),
  );
  const [draft, setDraft] = useState<ChannelDraft | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<"create" | "edit">("create");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [catalogModels, setCatalogModels] = useState<Array<{ id: string; name: string; enabled: boolean; capabilities: string[] }>>([]);
  const [catalogError, setCatalogError] = useState("");
  const saved = draft && editorMode === "edit" ? channels.find(item => item.id === draft.id) : undefined;
  const endpoint = draft && channelBaseUrl(draft.baseUrl);
  const official = officialVideoService(draft?.protocol);
  const invalidEndpoint = !!draft && !endpoint;
  const needsNewKey = !!(draft && saved && !invalidEndpoint && (saved.protocol !== draft.protocol || providerDestinationChanged(saved.baseUrl, draft.baseUrl)));
  const endpointError = invalidEndpoint ? copy.settingsChannelUnsafeUrl
    : official && endpoint && !officialEndpointValid(official.protocol, endpoint)
      ? official.protocol === "vertex-veo" ? "请在地址中填入真实的 Google Cloud 项目 ID" : "请使用该服务的官方地址"
    : needsNewKey && !draft?.apiKey.trim() ? copy.settingsChannelRekey : "";
  useEffect(() => {
    if (!editorOpen) return;
    let cancelled = false;
    void fetch("/api/model-catalog", { cache: "no-store" }).then(async response => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message ?? "读取统一模型失败");
      if (!cancelled) { setCatalogModels(payload.models ?? []); setCatalogError(""); }
    }).catch(error => { if (!cancelled) setCatalogError(error instanceof Error ? error.message : "读取统一模型失败"); });
    return () => { cancelled = true; };
  }, [editorOpen]);
  const notifyRuntimeChannel = useCallback(
    (channel: ChannelConfig) => {
      onModelsChange?.({
        channelId: channel.id,
        channelName: channel.name,
        protocol: normalizeProtocol(channel.protocol),
        baseUrl: channel.baseUrl,
        apiKey: getPrimaryApiKey(channel),
        apiKeys: channel.apiKeys,
        models: channel.modelOptions.filter((model) =>
          channel.modelIds.includes(model.id),
        ),
      });
    },
    [onModelsChange],
  );

  useEffect(() => {
    setChannels((current) =>
      current.map((channel) =>
        channel.id === "default"
          ? {
              ...channel,
              baseUrl: runtimeConnection.baseUrl || channel.baseUrl,
              apiKey: runtimeConnection.apiKey || channel.apiKey,
              apiKeys: normalizeApiKeys(
                channel.apiKeys,
                runtimeConnection.apiKey || channel.apiKey,
              ),
              modelIds:
                models.filter((model) => model.channelId === channel.id)
                  .length > 0 && channel.modelIds.length === 0
                  ? models
                      .filter((model) => model.channelId === channel.id)
                      .map((model) => model.id)
                  : channel.modelIds,
              modelOptions: dedupeModels([
                ...channel.modelOptions,
                ...models.filter((model) => model.channelId === channel.id),
              ]),
            }
          : channel,
      ),
    );
  }, [models, runtimeConnection.apiKey, runtimeConnection.baseUrl]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/channels", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Failed to load channels.");
        return (await response.json()) as { channels?: ApiChannel[] };
      })
      .then((payload) => {
        if (
          cancelled ||
          !Array.isArray(payload.channels) ||
          payload.channels.length === 0
        )
          return;
        const next = payload.channels.map((channel) =>
          toChannelConfig(channel),
        );
        setChannels(next);
        for (const channel of next) {
          notifyRuntimeChannel(channel);
        }
      })
      .catch((error) => {
        toast.error(
          error instanceof Error
            ? error.message
            : copy.settingsChannelLoadError,
        );
      });
    return () => {
      cancelled = true;
    };
  }, [copy.settingsChannelLoadError, notifyRuntimeChannel]);

  useEffect(() => {
    for (const channel of channels) {
      if (
        !channel.baseUrl ||
        !getPrimaryApiKey(channel) ||
        channel.modelOptions.length === 0
      ) {
        continue;
      }

      onModelsChange?.({
        channelId: channel.id,
        channelName: channel.name,
        protocol: normalizeProtocol(channel.protocol),
        baseUrl: channel.baseUrl,
        apiKey: getPrimaryApiKey(channel),
        apiKeys: channel.apiKeys,
        models: channel.modelOptions.filter((model) =>
          channel.modelIds.includes(model.id),
        ),
      });
    }
    // Restore persisted channel routes once when the settings panel mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const modelMap = useMemo(
    () =>
      new Map(
        models
          .concat(draft?.modelOptions ?? [])
          .map((model) => [model.id, model]),
      ),
    [draft?.modelOptions, models],
  );

  function openNewChannel() {
    setEditorMode("create");
    setDraft({
      id: `channel-${Date.now()}`,
      name: `${copy.settingsNewChannel}`,
      protocol: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "",
      apiKeys: [""],
      apiKeyMode: "single",
      configuredApiKeyCount: 0,
      modelIds: [],
      modelOptions: [],
      modelCapabilities: {},
    });
    setEditorOpen(true);
  }

  useImperativeHandle(ref, () => ({ openCreate: openNewChannel }));

  function openEditChannel(channel: ChannelConfig) {
    setEditorMode("edit");
    setDraft({
      ...channel,
      modelIds: [...channel.modelIds],
      modelOptions: [...channel.modelOptions],
      modelCapabilities: cloneCapabilities(channel.modelCapabilities),
    });
    setEditorOpen(true);
  }

  function selectProtocol(protocol: ChannelProtocol) {
    setDraft(current => {
      if (!current || current.protocol === protocol) return current;
      const service = officialVideoService(protocol);
      const restoring = saved?.protocol === protocol;
      const previousName = officialVideoService(current.protocol)?.name ?? copy.settingsNewChannel;
      return {
        ...current, protocol, apiKey: "", apiKeys: [],
        name: current.name === previousName && !saved ? service?.name ?? copy.settingsNewChannel : current.name,
        baseUrl: restoring ? saved.baseUrl : defaultBaseUrlForProtocol(protocol),
        configuredApiKeyCount: restoring ? saved.configuredApiKeyCount : 0,
        modelOptions: restoring ? saved.modelOptions : [],
        modelIds: restoring ? saved.modelIds : [],
        modelCapabilities: restoring ? saved.modelCapabilities : {},
      };
    });
  }

  function applyAgnesPreset() {
    setDraft((current) =>
      current
        ? {
            ...current,
            name:
              current.name === copy.settingsNewChannel
                ? "Agnes AI"
                : current.name,
            protocol: "openai-compatible",
            baseUrl: AGNES_AI_BASE_URL,
            apiKey: "",
            apiKeys: [],
            modelOptions: dedupeModels([
              ...current.modelOptions,
              ...AGNES_AI_MODELS,
            ]),
            modelIds: AGNES_AI_MODELS.map((model) => model.id),
          }
        : current,
    );
  }

  function copyChannel(channel: ChannelConfig) {
    const id = `channel-${crypto.randomUUID()}`;
    const name = `${channel.name} ${copy.settingsChannelCopySuffix}`;

    setEditorMode("create");
    setDraft({
      ...channel,
      id,
      name,
      apiKey: "",
      apiKeys: [],
      apiKeyMode: channel.apiKeyMode,
      configuredApiKeyCount: 0,
      modelIds: [],
      modelOptions: [],
      modelCapabilities: {},
    });
    setEditorOpen(true);
  }

  function closeEditor() {
    setEditorOpen(false);
    setDraft(null);
  }

  async function saveDraft() {
    if (!draft || endpointError) {
      return;
    }

    const normalizedDraft = {
      ...draft,
      name: draft.name.trim(),
      baseUrl: draft.baseUrl.trim(),
      apiKey: draft.apiKey.trim(),
      apiKeys: normalizeApiKeys(draft.apiKeys, draft.apiKey),
      configuredApiKeyCount:
        normalizeApiKeys(draft.apiKeys, draft.apiKey).length ||
        draft.configuredApiKeyCount,
    };

    if (!normalizedDraft.name || !normalizedDraft.baseUrl) {
      toast.error(copy.settingsChannelRequiredFields);
      return;
    }
    if (
      editorMode === "create" &&
      normalizedDraft.apiKeys.length === 0
    ) {
      toast.error(copy.settingsChannelApiKeyRequired);
      return;
    }

    setSaving(true);
    try {
      const response = await submitCredentials("/api/channels", {
        id: normalizedDraft.id,
        name: normalizedDraft.name,
        protocol: normalizedDraft.protocol,
        baseUrl: normalizedDraft.baseUrl,
        ...(normalizedDraft.apiKeys.length ? { apiKeys: normalizedDraft.apiKeys } : {}),
        models: normalizedDraft.modelOptions,
        modelIds: normalizedDraft.modelIds,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        channel?: ApiChannel;
        message?: string;
      };
      if (!response.ok || !payload.channel) {
        throw new Error(payload.message || copy.settingsChannelSaveError);
      }

      const savedChannel = toChannelConfig(payload.channel);
      setChannels((current) => {
        const exists = current.some(
          (channel) => channel.id === savedChannel.id,
        );
        return exists
          ? current.map((channel) =>
              channel.id === savedChannel.id ? savedChannel : channel,
            )
          : [...current, savedChannel];
      });
      notifyRuntimeChannel(savedChannel);

      if (draft.id === "default") {
        onRuntimeConnectionChange({
          ...runtimeConnection,
          apiKey: "",
          baseUrl: savedChannel.baseUrl,
          protocol: savedChannel.protocol,
          status: "idle",
          statusMessage: undefined,
        });
      }

      toast.success(copy.settingsChannelSaveSuccess);
      closeEditor();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : copy.settingsChannelSaveError,
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteChannel(channel: ChannelConfig) {
    setDeletingId(channel.id);
    try {
      const response = await fetch(
        `/api/channels?id=${encodeURIComponent(channel.id)}`,
        { method: "DELETE" },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      if (!response.ok) {
        throw new Error(payload.message || copy.settingsChannelDeleteError);
      }
      setChannels((current) =>
        current.filter((item) => item.id !== channel.id),
      );
      onModelsChange?.({
        channelId: channel.id,
        channelName: channel.name,
        protocol: normalizeProtocol(channel.protocol),
        baseUrl: channel.baseUrl,
        apiKey: getPrimaryApiKey(channel),
        apiKeys: channel.apiKeys,
        models: [],
      });

      if (channel.id === "default") {
        onRuntimeConnectionClear();
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : copy.settingsChannelDeleteError,
      );
    } finally {
      setDeletingId(null);
    }
  }

  async function fetchChannelModels(baseUrl: string, apiKeys: string[]) {
    if (endpointError) throw new Error(endpointError);
    const channelId = draft?.id ?? "default";
    const channelName = draft?.name || copy.settingsDefaultChannel;
    const keys = normalizeApiKeys(apiKeys, draft?.apiKey || "");
    if (!keys.length && !saved?.configuredApiKeyCount) throw new Error(copy.settingsChannelApiKeyRequired);
    const results = await Promise.allSettled(
      (keys.length > 0 ? keys : [""]).map(async (apiKey) => {
        const response = await submitCredentials("/api/models", {
          baseUrl,
          ...(apiKey ? { apiKey } : {}),
          channelId,
          protocol: draft?.protocol || "openai-compatible",
        });
        const payload = (await response.json()) as {
          message?: string;
          models?: ModelOption[];
        };

        if (!response.ok) {
          throw new Error(payload.message || "Failed to fetch models.");
        }

        return payload.models ?? [];
      }),
    );
    const successfulModels = results
      .filter(
        (result): result is PromiseFulfilledResult<ModelOption[]> =>
          result.status === "fulfilled",
      )
      .flatMap((result) => result.value);

    if (successfulModels.length === 0) {
      const firstError = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      )?.reason;
      throw firstError instanceof Error
        ? firstError
        : new Error("Failed to fetch models.");
    }

    return dedupeModels(
      successfulModels.map((model) => ({
        ...model,
        ...draft?.modelOptions.find(existing => (existing.modelId || existing.id) === (model.modelId || model.id)),
        id: draft?.modelOptions.find(existing => (existing.modelId || existing.id) === (model.modelId || model.id))?.id ?? composeChannelModelId(channelId, model.modelId || model.id),
        name: `${model.name} · ${channelName}`,
        modelId: model.modelId || model.id,
        channelId,
        channelName,
      })),
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      {showToolbar ? (
        <div className="flex shrink-0 flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>{copy.settingsChannelsDescription}</p>
          <Button className="shrink-0" onClick={openNewChannel} type="button">
            <Plus />
            {copy.settingsAddChannel}
          </Button>
        </div>
      ) : null}

      <DataTable label="模型渠道" headers={["渠道名称", "协议", "接口地址", "模型数", "操作"]} empty="尚未添加渠道" className="min-w-[720px]">
        {channels.map((channel) => {
          const modelCount = channel.modelIds.length;

          return (
            <TableRow key={channel.id}>
              <TableCell className="max-w-64 truncate font-medium" title={channel.name}>{channel.name}</TableCell>
              <TableCell>
                {getProtocolLabel(channel.protocol)}
              </TableCell>
              <TableCell
                className="max-w-[32rem] truncate text-muted-foreground"
                title={channel.baseUrl}
              >
                {channel.baseUrl || "-"}
              </TableCell>
              <TableCell>{modelCount}</TableCell>
              <TableCell><div className="flex items-center gap-1">
                <Button
                  aria-label={`${copy.settingsCopyChannel}: ${channel.name}`}
                  onClick={() => copyChannel(channel)}
                  size="icon-sm"
                  title={`${copy.settingsCopyChannel}: ${channel.name}`}
                  type="button"
                  variant="ghost"
                >
                  <Copy />
                </Button>
                <Button
                  aria-label={`${copy.settingsEditChannel}: ${channel.name}`}
                  onClick={() => openEditChannel(channel)}
                  size="icon-sm"
                  title={`${copy.settingsEditChannel}: ${channel.name}`}
                  type="button"
                  variant="ghost"
                >
                  <Pencil />
                </Button>
                <Button
                  aria-label={`${copy.settingsDeleteChannel}: ${channel.name}`}
                  className="text-destructive hover:text-destructive"
                  disabled={deletingId !== null}
                  onClick={() => void deleteChannel(channel)}
                  size="icon-sm"
                  title={`${copy.settingsDeleteChannel}: ${channel.name}`}
                  type="button"
                  variant="ghost"
                >
                  {deletingId === channel.id ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <Trash2 />
                  )}
                </Button>
              </div></TableCell>
            </TableRow>
          );
        })}
      </DataTable>

      <Dialog
        onOpenChange={(open) => {
          if (!open && !saving) closeEditor();
        }}
        open={editorOpen}
      >
        {draft ? (
          <DialogContent
            className="max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-3xl"
            showCloseButton={!saving}
          >
            <DialogHeader>
              <DialogTitle>
                {editorMode === "edit"
                  ? copy.settingsEditChannel
                  : copy.settingsNewChannel}
              </DialogTitle>
              <DialogDescription className="sr-only">
                配置协议、接口地址、密钥和这个渠道可用的模型。
              </DialogDescription>
            </DialogHeader>

            <div className="-mx-4 grid min-h-0 gap-5 overflow-y-auto border-y px-4 py-5">
                <div className="grid gap-2 sm:grid-cols-2 sm:gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="channel-name">
                      {copy.settingsChannelName}
                    </Label>
                    <Input
                      id="channel-name"
                      onChange={(event) =>
                        setDraft((current) =>
                          current
                            ? { ...current, name: event.target.value }
                            : current,
                        )
                      }
                      value={draft.name}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label>{copy.settingsChannelProtocol}</Label>
                    <Select
                      onValueChange={(value) => {
                        if (value && isChannelProtocol(value)) selectProtocol(value);
                      }}
                      value={draft.protocol}
                    >
                      <SelectTrigger aria-label={copy.settingsChannelProtocol} className="w-full">
                        <SelectValue>{getProtocolLabel(draft.protocol)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="openai-compatible">
                          OpenAI 兼容
                        </SelectItem>
                        <SelectItem value="openai-responses">OpenAI Responses</SelectItem>
                        <SelectItem value="anthropic">
                          Anthropic 官方
                        </SelectItem>
                        <SelectItem value="google-gemini">
                          Google Gemini 官方
                        </SelectItem>
                        <SelectItem value="volcengine-ark">
                          火山方舟官方
                        </SelectItem>
                        <SelectItem value="autodl-comfyui">
                          AutoDL ComfyUI
                        </SelectItem>
                        <SelectItem value="bailian-dashscope">
                          阿里云百炼官方
                        </SelectItem>
                        <SelectItem value="elevenlabs">
                          ElevenLabs 官方
                        </SelectItem>
                        {officialVideoServices.map(service => (
                          <SelectItem key={service.protocol} value={service.protocol}>{getProtocolLabel(service.protocol)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {saved && saved.protocol !== draft.protocol && saved.modelOptions.length > 0 && (
                      <p className="text-xs text-amber-800 dark:text-amber-300">保存后将替换原渠道的模型绑定。要保留原渠道，请另建渠道。</p>
                    )}
                    {draft.protocol === "openai-responses" && <p className="text-xs text-muted-foreground">使用 /responses 端点，支持文本与工具调用；媒体生成请使用对应媒体协议。</p>}
                  </div>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="channel-endpoint">
                      {copy.settingsChannelEndpoint}
                    </Label>
                    {official ? (
                      <a className="text-xs underline underline-offset-4" href={official.docs} target="_blank" rel="noopener noreferrer">接口文档</a>
                    ) : editorMode === "create" ? (
                      <Button
                        onClick={applyAgnesPreset}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        {copy.settingsAgnesModelPreset}
                      </Button>
                    ) : null}
                  </div>
                  <Input
                    id="channel-endpoint"
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={invalidEndpoint}
                    aria-describedby={endpointError ? "channel-endpoint-error" : endpoint?.startsWith("http:") ? "channel-endpoint-hint" : undefined}
                    onChange={(event) =>
                      setDraft((current) =>
                        current
                          ? { ...current, baseUrl: event.target.value, apiKey: "", apiKeys: [] }
                          : current,
                      )
                    }
                    placeholder={
                      official ? official.baseUrl : draft.baseUrl === AGNES_AI_BASE_URL
                        ? AGNES_AI_BASE_URL
                        : draft.protocol === "autodl-comfyui"
                        ? AUTODL_COMFYUI_BASE_URL
                        : draft.protocol === "bailian-dashscope"
                          ? BAILIAN_DASHSCOPE_BASE_URL_PLACEHOLDER
                          : draft.protocol === "elevenlabs"
                            ? "https://api.elevenlabs.io/v1"
                            : "https://api.openai.com/v1"
                    }
                    value={draft.baseUrl}
                  />
                  {official?.origins?.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {[official.baseUrl, ...official.origins].map(url => (
                        <Button size="sm" variant={endpoint === url ? "secondary" : "outline"} disabled={endpoint === url} key={url}
                          onClick={() => setDraft({ ...draft, baseUrl: url, apiKey: "", apiKeys: [] })}>
                          {new URL(url).hostname}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                  {endpointError ? (
                    <p className="text-xs text-destructive" id="channel-endpoint-error" role="alert">
                      {endpointError}
                    </p>
                  ) : endpoint?.startsWith("http:") && (
                    <p className="text-xs text-muted-foreground" id="channel-endpoint-hint">
                      {copy.settingsChannelHttpWarning}
                    </p>
                  )}
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label className="whitespace-nowrap" htmlFor="channel-api-key">{draft.protocol === "vertex-veo" ? "OAuth 访问令牌" : draft.protocol === "jimeng-video" ? "访问密钥对" : "API Key"}</Label>
                      {draft.configuredApiKeyCount > 0 && !needsNewKey && !invalidEndpoint ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {copy.settingsChannelKeyCount(draft.configuredApiKeyCount)}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <Select
                        onValueChange={(value) => {
                          if (value === "single" || value === "batch") {
                            setDraft((current) =>
                              current
                                ? { ...current, apiKeyMode: value }
                                : current,
                            );
                          }
                        }}
                        value={draft.apiKeyMode}
                      >
                        <SelectTrigger className="w-36 sm:w-56">
                          <SelectValue>
                            {draft.apiKeyMode === "batch"
                              ? copy.settingsApiKeyModeBatch
                              : copy.settingsApiKeyModeSingle}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="single">
                            {copy.settingsApiKeyModeSingle}
                          </SelectItem>
                          <SelectItem value="batch">
                            {copy.settingsApiKeyModeBatch}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {official?.keyHint && <p className="text-xs text-muted-foreground">{official.keyHint}</p>}
                  {draft.apiKeyMode === "batch" ? (
                    <Textarea
                      aria-label={copy.settingsChannelApiKeys}
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="off"
                      className="min-h-28 resize-y"
                      id="channel-api-key"
                      onChange={(event) => {
                        const apiKeys = parseApiKeys(event.target.value);
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                apiKey: apiKeys[0] ?? "",
                                apiKeys,
                              }
                            : current,
                        );
                      }}
                      placeholder={copy.settingsApiKeyModeBatch}
                      value={draft.apiKeys.join("\n")}
                    />
                  ) : (
                    <SecretInput
                      id="channel-api-key"
                      onChange={(value) =>
                        setDraft((current) =>
                          current
                            ? { ...current, apiKey: value, apiKeys: [value] }
                            : current,
                        )
                      }
                      value={draft.apiKey}
                    />
                  )}
                </div>

                <div className="grid gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <Label>{copy.settingsChannelModels}</Label>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {copy.settingsChannelModelCount(draft.modelIds.length)}
                      </p>
                    </div>
                    {official ? null : <ModelPicker
                      channelId={draft.id}
                      copy={copy}
                      models={dedupeModels([
                        ...models.filter(
                          (model) => model.channelId === draft.id,
                        ),
                        ...draft.modelOptions,
                      ])}
                      onFetchModels={fetchChannelModels}
                      onModelsFetched={(nextModels) =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                modelOptions: dedupeModels([
                                  ...current.modelOptions,
                                  ...nextModels,
                                ]),
                              }
                            : current,
                        )
                      }
                      requestApiKey={draft.apiKey}
                      requestApiKeys={draft.apiKeys}
                      requestBaseUrl={draft.baseUrl}
                      selectedIds={draft.modelIds}
                      onChange={(modelIds) =>
                        setDraft((current) =>
                          current
                            ? {
                                ...current,
                                modelIds,
                                modelCapabilities: normalizeCapabilities(
                                  current.modelCapabilities,
                                  modelIds,
                                ),
                              }
                            : current,
                        )
                      }
                    />}
                  </div>
                  {official && (
                    <div className="grid min-w-0 gap-1 rounded-lg border p-1 sm:grid-cols-2">
                      {official.models.map(definition => {
                        const existing = draft.modelOptions.find(item => item.modelId === definition.id);
                        const model: ModelOption = existing ?? {
                          id: composeChannelModelId(draft.id, definition.id), modelId: definition.id, name: definition.name,
                          type: "video", protocol: draft.protocol, capabilities: officialVideoCapabilities(draft.protocol, definition.id),
                        };
                        const checked = draft.modelIds.includes(model.id);
                        return <label key={definition.id} className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md p-2 hover:bg-muted has-[:checked]:bg-muted/70">
                          <Checkbox className="mt-0.5" checked={checked}
                            onCheckedChange={next => {
                              const modelIds = next ? [...draft.modelIds, model.id] : draft.modelIds.filter(id => id !== model.id);
                              setDraft({ ...draft, modelIds,
                                modelOptions: existing ? draft.modelOptions : [...draft.modelOptions, model],
                                modelCapabilities: normalizeCapabilities(draft.modelCapabilities, modelIds),
                              });
                            }} />
                          <span className="grid min-w-0 gap-0.5">
                            <span className="truncate text-sm font-medium" title={definition.id}>{definition.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {definition.minImages === 2 ? "需首尾帧" : definition.minImages ? "需首帧" : definition.maxImages ? "文生 / 图生" : "文生"}
                              {" · "}{definition.resolutions.join(" / ")}
                            </span>
                          </span>
                        </label>;
                      })}
                    </div>
                  )}
                  {draft.modelIds.length > 0 ? (
                    <div className="grid min-w-0 gap-0.5 rounded-xl border p-2">
                      {catalogError ? <p role="alert" className="p-2 text-sm text-destructive">{catalogError}</p> : null}
                      {draft.modelIds.map((modelId) => (
                        <div key={modelId} className="grid gap-2 border-b pb-3 last:border-0">
                        <ModelRow
                          copy={copy}
                          key={modelId}
                          model={
                            modelMap.get(modelId) ?? {
                              id: modelId,
                              name: modelId,
                            }
                          }
                          onRemove={() =>
                            setDraft((current) => {
                              if (!current) {
                                return current;
                              }

                              const nextCapabilities = {
                                ...current.modelCapabilities,
                              };
                              delete nextCapabilities[modelId];

                              return {
                                ...current,
                                modelIds: current.modelIds.filter(
                                  (id) => id !== modelId,
                                ),
                                modelCapabilities: nextCapabilities,
                              };
                            })
                          }
                        />
                        <div className="grid gap-1 px-2">
                          <Label htmlFor={`binding-${modelId}`}>统一模型与共享价格</Label>
                          <Select disabled={saving || !!catalogError} value={modelMap.get(modelId)?.catalogModelId ?? "legacy"} onValueChange={value => {
                            if (!value) return;
                            setDraft(current => current ? { ...current, modelOptions: current.modelOptions.map(model => model.id === modelId ? { ...model, catalogModelId: value === "legacy" ? null : value, bindingVersion: model.bindingVersion ?? 0 } : model) } : current);
                          }}><SelectTrigger id={`binding-${modelId}`} className="w-full"><SelectValue>{catalogModels.find(model => model.id === modelMap.get(modelId)?.catalogModelId)?.name ?? (modelMap.get(modelId)?.catalogModelId ? "已绑定统一模型" : "保留原供应商价格")}</SelectValue></SelectTrigger><SelectContent><SelectItem value="legacy">保留原供应商价格</SelectItem>{catalogModels.filter(model => model.enabled && (!official || model.capabilities.includes("video"))).map(model => <SelectItem key={model.id} value={model.id}>{model.name}</SelectItem>)}</SelectContent></Select>
                          <p className="text-xs text-muted-foreground">绑定后使用该统一模型的价格；上游请求仍使用当前渠道模型名。</p>
                        </div>
                        </div>
                      ))}
                    </div>
                  ) : official ? null : (
                    <div className="grid min-h-28 place-content-center rounded-xl border p-4 text-center">
                      <p className="text-sm text-muted-foreground">
                        {copy.settingsChannelNoModels}
                      </p>
                    </div>
                  )}
                </div>
            </div>

            <DialogFooter>
              <Button
                disabled={saving}
                onClick={closeEditor}
                type="button"
                variant="outline"
              >
                {copy.settingsCancel}
              </Button>
              <Button
                disabled={saving || !!endpointError}
                onClick={() => void saveDraft()}
                type="button"
              >
                {saving ? <LoaderCircle className="animate-spin" /> : null}
                {saving ? copy.settingsChannelSaving : copy.settingsSave}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
});

function ModelPicker({
  copy,
  channelId,
  models,
  onChange,
  onFetchModels,
  onModelsFetched,
  requestApiKey,
  requestApiKeys,
  requestBaseUrl,
  selectedIds,
}: {
  channelId: string;
  copy: ShellCopy;
  models: ModelOption[];
  onChange: (modelIds: string[]) => void;
  onFetchModels: (baseUrl: string, apiKeys: string[]) => Promise<ModelOption[]>;
  onModelsFetched: (models: ModelOption[]) => void;
  requestApiKey: string;
  requestApiKeys: string[];
  requestBaseUrl: string;
  selectedIds: string[];
}) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("existing");
  const [query, setQuery] = useState("");
  const [pendingIds, setPendingIds] = useState(selectedIds);
  const [extraModels, setExtraModels] = useState<ModelOption[]>([]);
  const [fetchedModels, setFetchedModels] = useState<ModelOption[]>([]);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState("");
  const availableModels = useMemo(
    () =>
      dedupeModels(
        [...models, ...extraModels].filter(
          (model) => !model.channelId || model.channelId === channelId,
        ),
      ),
    [channelId, extraModels, models],
  );
  const filteredModels = availableModels.filter((model) =>
    model.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  function openPicker() {
    setPendingIds(selectedIds);
    setQuery("");
    setActiveTab("existing");
    setOpen(true);
  }

  function closePicker() {
    setOpen(false);
  }

  function confirmSelection() {
    onChange(pendingIds);
    closePicker();
  }

  async function fetchModels() {
    setFetching(true);
    setFetchError("");

    try {
      const nextModels = await onFetchModels(
        requestBaseUrl.trim(),
        requestApiKeys.length > 0 ? requestApiKeys : [requestApiKey.trim()],
      );
      onModelsFetched(nextModels);
      setFetchedModels(nextModels);
      setExtraModels((current) => dedupeModels([...current, ...nextModels]));
      setActiveTab("fetched");
    } catch (error) {
      setFetchError(
        error instanceof Error ? error.message : "Failed to fetch models.",
      );
    } finally {
      setFetching(false);
    }
  }

  return (
    <>
      <Button onClick={openPicker} size="sm" type="button" variant="outline">
        <ListFilter />
        {copy.settingsChannelSelectModels}
      </Button>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{copy.settingsSelectChannelModelsTitle}</DialogTitle>
            <DialogDescription>
              {copy.settingsSelectedCurrentModels}: {pendingIds.length} /{" "}
              {availableModels.length}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                onChange={(event) => setQuery(event.target.value)}
                placeholder={copy.settingsSearchModels}
                value={query}
              />
            </div>
            <Button
              disabled={fetching}
              onClick={() => void fetchModels()}
              type="button"
              variant="outline"
            >
              <RefreshCw />
              {fetching ? copy.connectionLoading : copy.settingsFetchModels}
            </Button>
          </div>

          <Tabs onValueChange={setActiveTab} value={activeTab}>
            <TabsList
              className="w-full justify-start gap-5 border-b px-0 pb-0"
              variant="line"
            >
              <TabsTrigger className="flex-none px-0 pb-3" value="fetched">
                {copy.settingsFetchedModels} ({fetchedModels.length})
              </TabsTrigger>
              <TabsTrigger className="flex-none px-0 pb-3" value="existing">
                {copy.settingsExistingModels} ({availableModels.length})
              </TabsTrigger>
            </TabsList>
            <TabsContent className="mt-4" value="fetched">
              {fetchError ? (
                <div className="grid min-h-28 place-content-center px-4 text-center text-sm text-destructive">
                  {fetchError}
                </div>
              ) : fetchedModels.length > 0 ? (
                <div className="grid max-h-72 gap-1 overflow-y-auto rounded-xl border p-2">
                  {fetchedModels.map((model) => (
                    <ModelPickerRow
                      key={model.id}
                      model={model}
                      pendingIds={pendingIds}
                      setPendingIds={setPendingIds}
                    />
                  ))}
                </div>
              ) : (
                <div className="grid min-h-28 place-content-center text-center text-sm text-muted-foreground">
                  {copy.settingsNoSelectedModels}
                </div>
              )}
            </TabsContent>
            <TabsContent className="mt-4 grid gap-3" value="existing">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                <span>
                  {copy.settingsSelectedCurrentModels}: {pendingIds.length} /{" "}
                  {filteredModels.length}
                </span>
                <div className="flex gap-2">
                  <Button
                    onClick={() =>
                      setPendingIds(filteredModels.map((model) => model.id))
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {copy.settingsSelectAll}
                  </Button>
                  <Button
                    onClick={() =>
                      setPendingIds((current) =>
                        current.filter(
                          (id) =>
                            !filteredModels.some((model) => model.id === id),
                        ),
                      )
                    }
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {copy.settingsClearSelection}
                  </Button>
                </div>
              </div>
              <div className="grid max-h-72 gap-1 overflow-y-auto rounded-xl border p-2">
                {filteredModels.length > 0 ? (
                  filteredModels.map((model) => (
                    <ModelPickerRow
                      key={model.id}
                      model={model}
                      pendingIds={pendingIds}
                      setPendingIds={setPendingIds}
                    />
                  ))
                ) : (
                  <p className="p-10 text-center text-sm text-muted-foreground">
                    {copy.settingsNoSelectedModels}
                  </p>
                )}
              </div>
            </TabsContent>
          </Tabs>

          <DialogFooter>
            <Button onClick={closePicker} type="button" variant="outline">
              {copy.settingsCancel}
            </Button>
            <Button onClick={confirmSelection} type="button">
              {copy.settingsConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ModelPickerRow({
  model,
  pendingIds,
  setPendingIds,
}: {
  model: ModelOption;
  pendingIds: string[];
  setPendingIds: React.Dispatch<React.SetStateAction<string[]>>;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-lg p-3 hover:bg-muted">
      <Checkbox
        aria-label={model.name}
        checked={pendingIds.includes(model.id)}
        onCheckedChange={(nextChecked) =>
          setPendingIds((current) =>
            nextChecked
              ? [...new Set([...current, model.id])]
              : current.filter((id) => id !== model.id),
          )
        }
      />
      <span className="truncate text-sm font-medium">{model.name}</span>
    </label>
  );
}

function ModelRow({
  copy,
  model,
  onRemove,
}: {
  copy: ShellCopy;
  model: ModelOption;
  onRemove: () => void;
}) {
  return (
    <div
      aria-label={model.name}
      className="flex min-w-0 items-center justify-between gap-2 rounded-lg px-1 py-1"
    >
      <span className="min-w-0 truncate text-sm font-medium" title={model.name}>{model.name}</span>
      <Button
        aria-label={`${copy.settingsDeleteChannel}: ${model.name}`}
        className="text-destructive hover:text-destructive"
        onClick={onRemove}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <Trash2 />
      </Button>
    </div>
  );
}

function normalizeCapabilities(
  current: Record<string, ChannelCapability[]>,
  modelIds: string[],
) {
  return Object.fromEntries(
    modelIds.map((modelId) => [
      modelId,
      current[modelId] ?? [...defaultCapabilities],
    ]),
  );
}

function cloneCapabilities(capabilities: Record<string, ChannelCapability[]>) {
  return Object.fromEntries(
    Object.entries(capabilities).map(([modelId, values]) => [
      modelId,
      [...values],
    ]),
  );
}

function dedupeModels(models: ModelOption[]) {
  return [...new Map(models.map((model) => [model.id, model])).values()];
}

function normalizeApiKeys(
  apiKeys: string[] | undefined,
  fallbackApiKey: string,
) {
  const values = [fallbackApiKey, ...(apiKeys?.slice(1) ?? [])]
    .map((apiKey) => apiKey.trim())
    .filter(Boolean);
  return [...new Set(values)];
}

function parseApiKeys(value: string) {
  return normalizeApiKeys(value.split(/\r?\n/), value.split(/\r?\n/)[0] ?? "");
}

function getPrimaryApiKey(channel: Pick<ChannelConfig, "apiKey" | "apiKeys">) {
  return normalizeApiKeys(channel.apiKeys, channel.apiKey)[0] ?? "";
}

function normalizeProtocol(protocol: unknown): ChannelProtocol {
  if (isOfficialVideoProtocol(protocol)) return protocol;
  if (protocol === "openai-responses") return "openai-responses";
  if (protocol === "anthropic" || protocol === "Anthropic") {
    return "anthropic";
  }
  if (protocol === "google-gemini" || protocol === "Google Gemini") {
    return "google-gemini";
  }
  if (
    protocol === "volcengine-ark" ||
    protocol === "Ark" ||
    protocol === "Volcengine Ark"
  ) {
    return "volcengine-ark";
  }
  if (protocol === "autodl-comfyui" || protocol === "AutoDL ComfyUI") {
    return "autodl-comfyui";
  }
  if (protocol === "bailian-dashscope" || protocol === "阿里云百炼官方") {
    return "bailian-dashscope";
  }
  if (protocol === "elevenlabs" || protocol === "ElevenLabs") {
    return "elevenlabs";
  }
  return "openai-compatible";
}

function isChannelProtocol(value: string): value is ChannelProtocol {
  if (isOfficialVideoProtocol(value)) return true;
  return (
    value === "openai-compatible" ||
    value === "openai-responses" ||
    value === "anthropic" ||
    value === "google-gemini" ||
    value === "volcengine-ark" ||
    value === "autodl-comfyui" ||
    value === "bailian-dashscope" ||
    value === "elevenlabs"
  );
}

function getProtocolLabel(protocol: ChannelProtocol) {
  const service = officialVideoService(protocol);
  if (service) return service.name + " · 视频";
  switch (normalizeProtocol(protocol)) {
    case "openai-responses": return "OpenAI Responses";
    case "anthropic":
      return "Anthropic 官方";
    case "google-gemini":
      return "Google Gemini 官方";
    case "volcengine-ark":
      return "火山方舟官方";
    case "autodl-comfyui":
      return "AutoDL ComfyUI";
    case "bailian-dashscope":
      return "阿里云百炼官方";
    case "elevenlabs":
      return "ElevenLabs 官方";
    default:
      return "OpenAI 兼容";
  }
}

function defaultBaseUrlForProtocol(
  protocol: ChannelProtocol,
) {
  const service = officialVideoService(protocol);
  if (service) return service.baseUrl;
  switch (protocol) {
    case "anthropic":
      return "https://api.anthropic.com/v1";
    case "google-gemini":
      return "https://generativelanguage.googleapis.com/v1beta";
    case "volcengine-ark":
      return "https://ark.cn-beijing.volces.com/api/v3";
    case "autodl-comfyui":
      return AUTODL_COMFYUI_BASE_URL;
    case "bailian-dashscope":
      return "";
    case "elevenlabs":
      return "https://api.elevenlabs.io/v1";
    default:
      return "https://api.openai.com/v1";
  }
}

function composeChannelModelId(channelId: string, modelId: string) {
  return `${channelId}::${modelId}`;
}

function SecretInput({
  id,
  onChange,
  value,
}: {
  id: string;
  onChange: (value: string) => void;
  value: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <Input
        className="pr-10"
        spellCheck={false}
        autoComplete="new-password"
        autoCapitalize="off"
        id={id}
        onChange={(event) => onChange(event.target.value)}
        placeholder="sk-..."
        type={visible ? "text" : "password"}
        value={value}
      />
      <Button
        aria-label={visible ? "Hide API Key" : "Show API Key"}
        className="absolute top-1/2 right-1 -translate-y-1/2"
        onClick={() => setVisible((current) => !current)}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        {visible ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  );
}

function createInitialChannels(
  copy: ShellCopy,
  runtimeConnection: RuntimeConnectionSettings,
  models: ModelOption[],
): ChannelConfig[] {
  const defaultModels = models.filter((model) => model.channelId === "default");
  const defaultChannel: ChannelConfig = {
    id: "default",
    name: copy.settingsDefaultChannel,
    protocol: runtimeConnection.protocol ?? "openai-compatible",
    baseUrl: runtimeConnection.baseUrl || "https://api.openai.com/v1",
    apiKey: runtimeConnection.apiKey,
    apiKeys: runtimeConnection.apiKey ? [runtimeConnection.apiKey] : [],
    apiKeyMode: "single",
    configuredApiKeyCount: runtimeConnection.apiKey ? 1 : 0,
    modelIds: defaultModels.map((model) => model.id),
    modelOptions: defaultModels,
    modelCapabilities: Object.fromEntries(
      defaultModels.map((model) => [model.id, defaultCapabilities]),
    ),
  };

  return [defaultChannel];
}

function toChannelConfig(channel: ApiChannel): ChannelConfig {
  const modelOptions = dedupeModels(
    (channel.models ?? []).map((model) => ({
      ...model,
      channelId: channel.id,
      channelName: channel.name,
      protocol: model.protocol ?? channel.protocol,
      id:
        model.id ||
        composeChannelModelId(channel.id, model.modelId || model.name),
    })),
  );
  return {
    id: channel.id,
    name: channel.name,
    protocol: channel.protocol,
    baseUrl: channel.baseUrl,
    apiKey: channel.apiKeys[0] ?? "",
    apiKeys: normalizeApiKeys(channel.apiKeys, channel.apiKeys[0] ?? ""),
    apiKeyMode: (channel.apiKeyCount ?? channel.apiKeys.length) > 1
      ? "batch"
      : "single",
    configuredApiKeyCount: channel.apiKeyCount ?? 0,
    modelIds: modelOptions
      .filter(
        (model) => (model as ModelOption & { selected?: boolean }).selected,
      )
      .map((model) => model.id),
    modelOptions,
    modelCapabilities: Object.fromEntries(
      modelOptions.map((model) => [model.id, defaultCapabilities]),
    ),
  };
}
