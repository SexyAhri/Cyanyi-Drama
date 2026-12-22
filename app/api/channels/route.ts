import { isOfficialVideoProtocol, officialEndpointValid, officialKeyValid, officialVideoModel } from "@/lib/providers/media/official/catalog";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

import {
  AdminRequiredError,
  attachSessionCookie,
  ensureAnonymousUser,
  getCurrentUser,
  requireAdmin,
} from "@/lib/server/auth";
import {
  accessibleChannelWhere,
  manageableChannelWhere,
} from "@/lib/server/channel-access";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { assertStoredKeyDestination, ProviderEndpointError, requireProviderBaseUrl } from "@/lib/server/provider-policy";
import { prisma } from "@/lib/server/prisma";
import { bindingCapabilities, listRuntimeChannels } from "@/lib/model-catalog/binding-prices";
import { CatalogError } from "@/lib/model-catalog/contract";
import { billingTransaction } from "@/lib/billing/transaction";
import { BillingError } from "@/lib/billing/errors";
import { checkGroup, groupInfo, groupSelect } from "@/lib/channel-groups/service";
import {
  getPrimaryModelCapability,
  publicCapabilities,
  inferModelCapabilities,
  type ChannelProtocol,
  type ModelCapabilities,
  type ModelCapability,
} from "@/lib/agent/provider-types";
import { parseOpenAiCompatibleMediaTemplate } from "@/lib/providers/openai-compatible-media-template";
import { endpointForEditor } from "@/lib/providers/endpoint";
import { resolveVideoModelLimits } from "@/lib/media/video-segment-plan";

type ChannelInput = {
  id?: string;
  groupId?: string | null;
  expectedGroupId?: string | null;
  name?: string;
  providerKey?: string;
  protocol?: string;
  baseUrl?: string;
  apiKeys?: string[];
  models?: Array<{
    id: string;
    name: string;
    modelId?: string;
    type?: string;
    capabilities?: unknown;
    catalogModelId?: string | null;
    bindingVersion?: number;
  }>;
  modelIds?: string[];
};

export async function GET(request: Request) {
  const useOnly = new URL(request.url).searchParams.get("purpose") === "use";
  const { user, sessionId } = useOnly
    ? { user: await getCurrentUser(), sessionId: null }
    : await ensureAnonymousUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const isAdmin = !user.anonymous && user.role === "ADMIN" && !useOnly;
  const channels = useOnly ? await listRuntimeChannels(user.id) : await prisma.channel.findMany({
    where: isAdmin
      ? manageableChannelWhere(user.id)
      : accessibleChannelWhere(user.id),
    orderBy: { createdAt: "asc" },
    include: { group: { select: groupSelect }, models: { orderBy: { createdAt: "asc" }, include: { catalogModel: { select: { id: true, key: true, name: true, enabled: true } } } } },
  });
  return attachSessionCookie(
    Response.json({
      channels: channels.map((channel) => ({
        id: channel.id,
        name: channel.name,
        group: groupInfo(channel.group),
        enabled: channel.enabled,
        providerKey: channel.providerKey,
        protocol: channel.protocol,
        baseUrl: isAdmin ? endpointForEditor(channel.baseUrl) : "",
        apiKeys: [],
        ...(isAdmin ? { apiKeyCount: encryptedKeyCount(channel.encryptedApiKeys) } : {}),
        models: channel.models.filter((model) => isAdmin || (model.selected && model.catalogModel?.enabled !== false)).map((model) => ({
          ...normalizeStoredModel(model, channel.protocol, isAdmin),
          ...("priceHints" in model ? { priceHints: model.priceHints } : {}),
          selected: model.selected,
          channelId: channel.id,
          channelName: channel.name,
          protocol: channel.protocol,
        })),
      })),
    }, { headers: { "Cache-Control": "private, no-store" } }),
    sessionId,
  );
}

export async function PUT(request: Request) {
  let user;
  try {
    user = await requireAdmin();
  } catch (error) {
    return channelAdminError(error);
  }
  const sessionId = null;
  const body = (await request.json().catch(() => null)) as ChannelInput | null;
  if (!body || typeof body.name !== "string" || typeof body.baseUrl !== "string" ||
      [body.id, body.protocol, body.providerKey].some(value => value !== undefined && typeof value !== "string") ||
      [body.groupId, body.expectedGroupId].some(value => value != null && (typeof value !== "string" || !value.trim())) ||
      (body.models !== undefined && (!Array.isArray(body.models) || body.models.some(model =>
        !model || typeof model.id !== "string" || typeof model.name !== "string" ||
        [model.type, model.modelId].some(value => value !== undefined && typeof value !== "string")))) ||
      (body.modelIds !== undefined && (!Array.isArray(body.modelIds) || body.modelIds.some(id => typeof id !== "string"))) ||
      (body.apiKeys !== undefined && (!Array.isArray(body.apiKeys) || body.apiKeys.some(key =>
        typeof key !== "string" || key.length > 8192 || /[\r\n,]/.test(key))))) {
    return Response.json({ message: "渠道参数无效" }, { status: 400 });
  }
  const name = body.name?.trim();
  let baseUrl = body.baseUrl.trim();
  const protocolValue = body.protocol?.trim();
  const protocol = isChannelProtocol(protocolValue) ? protocolValue : undefined;
  const providerKey =
    body.providerKey?.trim() || providerKeyForProtocol(protocol);
  const apiKeys = [
    ...new Set((body.apiKeys ?? []).map((key) => key.trim()).filter(Boolean)),
  ];
  if (!name || !baseUrl)
    return Response.json(
      { message: "渠道名称和 Base URL 不能为空" },
      { status: 400 },
    );
  if (!protocol)
    return Response.json(
      { message: "不支持的渠道协议" },
      { status: 400 },
    );

  const id = body.id?.trim() || randomUUID();
  const selectedIds = new Set(body.modelIds ?? []);
  const models = body.models ?? [];
  try {
    baseUrl = requireProviderBaseUrl(baseUrl);
    if (isOfficialVideoProtocol(protocol)) {
      if (!officialEndpointValid(protocol, baseUrl)) throw new ProviderEndpointError("请填写所选视频服务的官方地址");
      if (!apiKeys.every(key => officialKeyValid(protocol, key))) throw new ProviderEndpointError("凭据格式不符合所选视频服务要求");
      if ([...selectedIds].some(selected => !models.some(model => model.id === selected))) throw new CatalogError("勾选的模型不存在");
    }
    if (apiKeys.some(key => baseUrl.includes(key) || baseUrl.includes(encodeURIComponent(key))))
      throw new ProviderEndpointError("渠道地址中不能包含密钥");
    for (const model of models)
      normalizeModelMetadata(
        model.modelId?.trim() || model.id.trim(),
        protocol,
        model.type,
        model.capabilities,
      );
  } catch (error) {
    return attachSessionCookie(
      Response.json(
        {
          message:
            error instanceof ProviderEndpointError || error instanceof CatalogError
              ? error.message
              : "模型能力或媒体模板无效",
        },
        { status: 400 },
      ),
      sessionId,
    );
  }
  let result;
  try {
    result = await billingTransaction(async (tx) => {
      const existing = await tx.channel.findFirst({
        where: manageableChannelWhere(user.id, id),
      });
      if (body.groupId !== undefined) {
        if (existing && (existing.groupId ?? null) !== body.expectedGroupId)
          throw new CatalogError("渠道分组已变化，请刷新后重试。", 409);
        await checkGroup(tx, body.groupId);
      }
      const protocolChanged = !!existing?.protocol && existing.protocol !== protocol;
      if (protocolChanged && !apiKeys.length) throw new ProviderEndpointError("切换渠道协议后请重新填写凭据");
      if (protocolChanged && !body.models) throw new CatalogError("切换渠道协议后请重新选择模型");
      const effectiveProviderKey = isOfficialVideoProtocol(protocol) ? protocol
        : body.providerKey?.trim() || (!protocolChanged && existing?.providerKey) || providerKey;
      if (!existing && apiKeys.length === 0) {
        throw new Error("CHANNEL_API_KEYS_REQUIRED");
      }
      if (existing && !apiKeys.length) assertStoredKeyDestination(existing.baseUrl, baseUrl);
      const encryptedApiKeys = apiKeys.length
        ? encryptSecret(JSON.stringify(apiKeys))
        : undefined;
      const channel = existing
        ? await tx.channel.update({
          where: { id },
          data: {
            name,
            providerKey: effectiveProviderKey,
            protocol,
            baseUrl,
            ...(encryptedApiKeys ? { encryptedApiKeys } : {}),
            groupId: body.groupId,
          },
          include: { group: { select: groupSelect } },
          })
        : await tx.channel.create({
          data: {
            id,
            userId: user.id,
            name,
            providerKey: effectiveProviderKey,
            protocol,
            baseUrl,
            encryptedApiKeys: encryptedApiKeys!,
            groupId: body.groupId,
            scope: "SYSTEM",
            enabled: true,
          },
          include: { group: { select: groupSelect } },
          });
      if (body.models) {
        // Catalog changes must go through the price review, including when a
        // protocol switch replaces all the rows or an older editor omits one.
        const removedBindings = existing && await tx.providerModel.findMany({
          where: { channelId: id, catalogModelId: { not: null }, id: { notIn: models.map(model => model.id) } },
          select: { id: true }, take: 1,
        });
        if (removedBindings?.length)
          throw new CatalogError("有模型仍绑定目录，请先核价并解绑，再移除模型或切换协议。", 409);
        await tx.providerModel.deleteMany({
          where: {
            channelId: id,
            catalogModelId: null, id: { notIn: models.map((model) => model.id) },
          },
        });
        for (const model of models) {
          const modelId = model.modelId?.trim() || model.id.trim();
          if (!modelId || !model.name.trim()) continue;
          const metadata = normalizeModelMetadata(
            modelId,
            protocol,
            model.type,
            model.capabilities,
          );
          const bindingData: { bindingVersion?: number } = {};
          const byId = await tx.providerModel.findUnique({ where: { id: model.id } });
          if (byId && byId.channelId !== id) throw new CatalogError("无权修改其他渠道的模型绑定", 403);
          const currentBinding = byId ?? await tx.providerModel.findUnique({ where: { channelId_modelId: { channelId: id, modelId } } });
          if (model.catalogModelId !== undefined && model.catalogModelId !== (currentBinding?.catalogModelId ?? null))
            throw new CatalogError("请用「管理绑定」核对价格，再绑定或解绑目录模型。", 409);
          if (currentBinding && (model.bindingVersion !== undefined || currentBinding.catalogModelId)
            && model.bindingVersion !== currentBinding.bindingVersion)
            throw new CatalogError("渠道模型绑定已变化，请刷新后重试", 409);
          if (currentBinding?.catalogModelId) {
            if (protocolChanged || modelId !== currentBinding.modelId)
              throw new CatalogError("请先核价并解绑，再更换协议或上游模型。", 409);
            const catalog = await tx.catalogModel.findUnique({ where: { id: currentBinding.catalogModelId } });
            const capabilities = bindingCapabilities({ modelType: metadata.type, capabilitiesJson: JSON.stringify(metadata.capabilities) });
            const supported = catalog?.capabilities;
            if (!Array.isArray(supported) || !capabilities.length || capabilities.some(capability => !supported.includes(capability)))
              throw new CatalogError("目录模型未覆盖全部计费能力，请先核对能力。");
          }
          if (currentBinding && (currentBinding.modelId !== modelId || currentBinding.modelType !== metadata.type ||
            currentBinding.capabilitiesJson !== JSON.stringify(metadata.capabilities) ||
            currentBinding.selected !== (selectedIds.has(model.id) || selectedIds.has(modelId))))
            bindingData.bindingVersion = currentBinding.bindingVersion + 1;
          if (currentBinding) await tx.providerModel.update({ where: { id: currentBinding.id }, data: {
            modelId, name: model.name.trim(), modelType: metadata.type, capabilitiesJson: JSON.stringify(metadata.capabilities),
            selected: selectedIds.has(model.id) || selectedIds.has(modelId), ...bindingData,
          } });
          else await tx.providerModel.upsert({
            where: { channelId_modelId: { channelId: id, modelId } },
            create: {
              id: model.id || `${id}::${modelId}`,
              channelId: id,
              modelId,
              name: model.name.trim(),
              modelType: metadata.type,
              capabilitiesJson: JSON.stringify(metadata.capabilities),
              selected: selectedIds.has(model.id) || selectedIds.has(modelId),
              ...bindingData,
            },
            update: {
              name: model.name.trim(),
              modelType: metadata.type,
              capabilitiesJson: JSON.stringify(metadata.capabilities),
              selected: selectedIds.has(model.id) || selectedIds.has(modelId),
              ...bindingData,
            },
          });
        }
      }
      return {
        apiKeyCount: apiKeys.length || encryptedKeyCount(existing?.encryptedApiKeys ?? ""),
        channel,
        models: await tx.providerModel.findMany({ where: { channelId: id }, orderBy: { createdAt: "asc" }, include: { catalogModel: { select: { id: true, key: true, name: true, enabled: true } } } }),
      };
    });
  } catch (error) {
    if (error instanceof ProviderEndpointError) return Response.json({ message: error.message }, { status: 400 });
    if (error instanceof BillingError) return Response.json({ message: error.message }, { status: error.status });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return Response.json({ message: "渠道内的上游模型名已存在，请刷新后检查重复绑定" }, { status: 409 });
    if (error instanceof Error && error.message === "CHANNEL_API_KEYS_REQUIRED") {
      return Response.json(
        { message: "新建渠道时至少需要一个 API Key" },
        { status: 400 },
      );
    }
    return Response.json({ message: "渠道保存失败，请稍后重试" }, { status: 500 });
  }
  return attachSessionCookie(
    Response.json({
      channel: {
        id: result.channel.id,
        group: groupInfo(result.channel.group),
        enabled: result.channel.enabled,
        name,
        providerKey: result.channel.providerKey,
        protocol,
        baseUrl,
        apiKeys: [],
        apiKeyCount: result.apiKeyCount,
        models: result.models.map(model => ({ ...normalizeStoredModel(model, protocol), selected: model.selected, channelId: id, channelName: name, protocol })),
      },
    }),
    sessionId,
  );
}

function normalizeStoredModel(
  model: {
    id: string;
    modelId: string;
    name: string;
    modelType: string;
    capabilitiesJson: string;
    catalogModelId?: string | null;
    bindingVersion?: number;
    catalogModel?: { id: string; key: string; name: string; enabled: boolean } | null;
  },
  protocol: string,
  forAdmin = true,
) {
  const metadata = normalizeModelMetadata(
    model.modelId || model.id,
    protocol,
    model.modelType,
    parseCapabilities(model.capabilitiesJson),
    true,
  );

  return {
    id: model.id,
    modelId: model.modelId,
    name: model.name,
    type: metadata.type,
    capabilities: forAdmin ? metadata.capabilities : publicCapabilities(metadata.capabilities),
    catalogModelId: model.catalogModelId,
    bindingVersion: model.bindingVersion,
    catalogModel: model.catalogModel,
  };
}

function normalizeModelMetadata(
  modelId: string,
  protocolValue: string,
  declaredType: string | undefined,
  declaredCapabilities: unknown,
  readingStored = false,
) {
  const protocol = normalizeProtocol(protocolValue);
  const inferred = inferModelCapabilities(modelId, protocol);
  if (isOfficialVideoProtocol(protocol)) {
    if (!officialVideoModel(protocol, modelId)) throw new CatalogError("该视频协议不支持此模型");
    return { type: "video" as const, capabilities: inferred };
  }
  const declared = isModelCapabilities(declaredCapabilities)
    ? declaredCapabilities
    : undefined;
  const declaredRecord = isRecord(declaredCapabilities)
    ? declaredCapabilities
    : undefined;
  if (declaredRecord?.mediaTemplateInvalid && !declaredRecord.mediaTemplate && !readingStored)
    throw new CatalogError("该模型的历史媒体模板不符合密钥安全要求，请重新配置模板或移除该绑定");
  const mediaTemplate =
    declaredRecord?.mediaTemplate === undefined
      ? undefined
      : parseOpenAiCompatibleMediaTemplate(declaredRecord.mediaTemplate);
  const declaredTypeCapability = toModelCapability(declaredType);
  const declaredModalities = declared?.modalities ?? [];
  const modalities = [
    ...new Set<ModelCapability>([
      ...inferred.modalities,
      ...declaredModalities,
      ...(declaredTypeCapability ? [declaredTypeCapability] : []),
    ]),
  ];
  const mediaModalities = modalities.filter((item) => item !== "text");
  if (protocol === "openai-responses" && mediaModalities.length)
    throw new CatalogError("Responses 渠道仅支持文本和工具调用，请为媒体模型选择对应协议。");
  if (protocol === "anthropic" && mediaModalities.length)
    throw new CatalogError("Anthropic 渠道仅支持文本和工具调用，请为媒体模型选择对应协议。");
  if (protocol === "google-gemini" && mediaModalities.length)
    throw new CatalogError("Gemini 渠道仅支持文本和工具调用，请为媒体模型选择对应协议。");
  const normalizedModalities: ModelCapability[] = mediaModalities.length
    ? [
        ...mediaModalities,
        ...(modalities.includes("text") ? (["text"] as const) : []),
      ]
    : ["text"];
  const capabilities: ModelCapabilities = {
    ...inferred,
    ...(declared ?? {}),
    ...(normalizedModalities.includes("video") ? resolveVideoModelLimits({ model: modelId, protocol, capabilities: declaredRecord }) : {}),
    modalities: normalizedModalities,
    supportsToolCalling: mediaModalities.length
      ? false
      : (declared?.supportsToolCalling ?? inferred.supportsToolCalling),
    supportsStructuredOutputs:
      declared?.supportsStructuredOutputs ?? inferred.supportsStructuredOutputs,
    ...(mediaTemplate ? { mediaTemplate } : {}),
  };
  const primary = getPrimaryModelCapability(capabilities);

  return {
    type: primary === "text" ? "llm" : primary,
    capabilities,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function toModelCapability(
  value: string | undefined,
): ModelCapability | undefined {
  if (
    value === "text" ||
    value === "llm" ||
    value === "image" ||
    value === "video" ||
    value === "audio" ||
    value === "lipsync" ||
    value === "voicedesign"
  ) {
    return value === "llm" ? "text" : value;
  }
  return undefined;
}

function parseCapabilities(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    if (isRecord(parsed) && parsed.mediaTemplate !== undefined) {
      try {
        parsed.mediaTemplate = parseOpenAiCompatibleMediaTemplate(parsed.mediaTemplate);
      } catch {
        // Legacy inline credentials must never be returned, even to an editor.
        delete parsed.mediaTemplate;
        parsed.mediaTemplateInvalid = true;
      }
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function isModelCapabilities(value: unknown): value is ModelCapabilities {
  if (!value || typeof value !== "object") return false;
  const modalities = (value as { modalities?: unknown }).modalities;
  return (
    Array.isArray(modalities) &&
    modalities.every((item) =>
      ["text", "image", "video", "audio", "lipsync", "voicedesign"].includes(
        item,
      ),
    )
  );
}

function normalizeProtocol(value: string): ChannelProtocol {
  if (isOfficialVideoProtocol(value)) return value;
  if (
    value === "openai-responses" ||
    value === "anthropic" ||
    value === "google-gemini" ||
    value === "volcengine-ark" ||
    value === "autodl-comfyui" ||
    value === "bailian-dashscope" ||
    value === "elevenlabs"
  ) {
    return value;
  }
  return "openai-compatible";
}

function providerKeyForProtocol(protocol?: string) {
  if (isOfficialVideoProtocol(protocol)) return protocol;
  if (protocol === "volcengine-ark") return "volcengine-ark";
  if (protocol === "autodl-comfyui") return "autodl";
  if (protocol === "bailian-dashscope") return "alibaba-bailian";
  if (protocol === "elevenlabs") return "elevenlabs";
  return "custom";
}

function isChannelProtocol(value?: string): value is ChannelProtocol {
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

export async function DELETE(request: Request) {
  let user;
  try {
    user = await requireAdmin();
  } catch (error) {
    return channelAdminError(error);
  }
  const sessionId = null;
  const id = new URL(request.url).searchParams.get("id");
  if (!id)
    return Response.json(
      { message: "Channel id is required." },
      { status: 400 },
    );
  await prisma.channel.deleteMany({
    where: manageableChannelWhere(user.id, id),
  });
  return attachSessionCookie(Response.json({ ok: true }), sessionId);
}

function encryptedKeyCount(value: string) {
  try {
    const payload = JSON.parse(decryptSecret(value)) as unknown;
    return Array.isArray(payload)
      ? payload.filter((item) => typeof item === "string" && item.trim()).length
      : 0;
  } catch {
    return 0;
  }
}

function channelAdminError(error: unknown) {
  return Response.json(
    { message: "仅管理员可以管理模型渠道" },
    { status: error instanceof AdminRequiredError ? 403 : 500 },
  );
}
