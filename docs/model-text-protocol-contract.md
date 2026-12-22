# 文本协议与工具执行

管理员按[统一模型、渠道与共享价格](model-catalog-configuration.md)配置协议和价格。下文列出已实现的请求映射、完成条件、计费与恢复边界。供应商支持的具体功能仍需按模型验证。

## 1. 终态与中断

- 生产文本/结构化请求不再以“正文是有效 JSON”推断流已完整结束。正常 EOF 必须有 `[DONE]` 或非空 `finish_reason`；发生传输异常时，必须实际收到 `[DONE]` 才可保留已完成结果。
- 损坏的 SSE JSON 事件明确报错；缺少终态、未知 SDK 结束原因会失败并释放预留，不把预估 Token 当成实耗。
- SDK 对话流没有 `finish` 事件时明确报错，兼容适配器在 EOF 合成的 `other` 结束原因同样拒绝；错误、取消、结算失败沿用一次性结算保护。
- 明确的 `length`/`content_filter` 等结束原因不会作为完整生产结果返回；有可计量结果时先沿用真实用量结算，再报告结果不完整。已成功执行的 SDK 工具调用终态继续允许。
- 已收到文本 delta 后，生产请求的内部传输重试停止；既有备用渠道限制继续生效。

实现入口：`lib/llm/completion-contract.ts`、`lib/llm/openai-structured.ts`、`lib/billing/language-model.ts`。

未知用量不编造 Token。已经测得并成功记账的用量，不因应用随后报告截断而再次结算或撤销历史账目。

兼容边界：生产文本的老 OpenAI 兼容 JSON 响应仍允许省略 `finish_reason`；只发 `[DONE]` 的兼容流也保留读取。SDK 路径要求可识别结束原因。缺失用量时仍由既有 Token/固定按次计费合同分别校验，不能把终态通过当作计量通过。各生产入口尚未统一为同一协议适配器，不能据此宣称任意兼容端点都已支持。

## 2. OpenAI Responses

- 渠道 API、编辑页和模型列表接受 `openai-responses`；对话 SDK 与生产文本显式使用 `/responses`。Agent 配置、剧本、资产、提示词、声音分析/设计和工作台传递协议；原著解析补齐冻结身份/执行路径，不因后续改名重新选模型。
- 使用固定版本 `@ai-sdk/openai@4.0.43`，通过 `responses-model.ts` 统一强制 `store=false`。`responses-text.ts` 直接调用 SDK 单次生成/流接口，生产路径不隐式重试或降级至 Chat；对话 `streamText` 设置 `maxRetries: 0`。
- 系统/用户/助手消息、图片 URL 和结构化格式映射；实际输入/输出/缓存/推理 Token 通过既有计量归一。完整性检查拒绝缺终态、缺原因的 incomplete 及异常流；长度截断先结算已报告用量再明确失败。
- SDK 工具声明、调用和工具结果往返通过本地合同。生产文本接口仍为纯文本/结构化结果，不执行工具；Responses 渠道仅允许文本模型，媒体生成能力在保存时拒绝。

实现入口：`lib/llm/text-protocol.ts`、`responses-model.ts`、`responses-text.ts`、`openai-structured.ts`、`app/api/chat/route.ts`；验证入口为 `responses-text.integration.test.ts` 和带 `--responses` 的隔离联验脚本。模型选择与计费沿用已有权限，不新增共享凭据或绕过授权。

## 3. Anthropic

- `anthropic-text.ts` 使用现有 `@ai-sdk/anthropic@4.0.41`，对话与生产统一 `/messages` 工厂、认证和基础地址处理。`sdk-text.ts` 抽取Responses/Anthropic的消息、图片、流读取及用量归一；所有生产协议检查集中到 `text-protocol.ts`，Agent选择和发布校验同步支持。
- `json_schema` 显式映射原生 `output_config.format`；`json_object` 用单个 `json` 数据工具提交对象合同，禁止并行，SDK还原文本后执行本地schema/语义校验，不执行应用操作。此适配不把普通工具支持等同于原生JSON Schema支持。
- 系统消息、用户/助手消息及图片URL按SDK映射，未找到用户消息时拒绝携带图片而不是丢弃。缓存读取、缓存写入都计入输入总量；输出总量已含推理，不重复相加。缺用量不编造Token。
- 缺结束事件/原因、未知原因、损坏SSE、流错误、输出后超时、HTTP401/400/429/500、断线和空响应明确失败，不内部重试或切换Chat；截断先保留已报告实际用量结算，再拒绝交付。对话工具声明、调用、结果往返使用同一工厂验证。
- Responses 与 Anthropic 均避免将已包装的网络异常重新识别为可重放的请求。Agent 面板按协议显示单次请求或备用切换规则。

## 4. Gemini

- 使用已安装 `@ai-sdk/google@4.0.50`，对话/生产共用 `gemini-model.ts`。生产文本与 Agent 选模/发布接受明确 `google-gemini`；实际请求为 `/models/{上游别名}:generateContent` 或 `:streamGenerateContent?alt=sse`，计费仍按统一模型与冻结价格。
- JSON 对象和 JSON Schema 分别映射 `responseMimeType`、`responseSchema`；完整本地 schema 保留，包括 SDK 转换时不能原样传出的字段约束。系统消息、签名图片 URL/data URL 转字节内联、工具结果和 thoughtSignature 往返均有本地 HTTP 证据。
- `gemini-images.ts` 检查图片字节签名、20MiB合计上限和30秒下载超时；图片获取/类型/大小失败在模型HTTP之前终止，无数量截断或静默丢弃。生产纯文本接口拒绝意外返回的图片/推理文件。
- 用量直接核查 SDK 保留的原始字段：promptTokenCount 和 candidatesTokenCount 必须有效，缓存不得超过总输入；缺失时保持未知。输出加 thoughtsTokenCount，输入缓存是子集。SSE 增加原始事件完整性检查，拒绝 SDK 会忽略的错误尾事件、缺终态、多候选和终态后正文；允许独立尾部用量。

## 5. 工具执行与单轮恢复保护

- `billedLanguageModel` 暂存工具事件与finish，只有上游EOF、终态、完整工具参数事件和实际计费全部通过后才释放。普通正文仍可流式显示；保留工具调用ID、providerMetadata与Gemini签名。缺终态、尾部错误、重复ID、未完成参数流、截断、结算失败及取消竞态均不放行副作用。缓冲上限2MiB、10000事件、32调用，超限明确失败。
- `media-tool-contract.ts` 提供真实Zod输入/输出校验；空提示词、非整数或超出1–4的图片数量、非字符串参数及额外字段拒绝，空图片数组/空视频URL不得作为成功产物交付。原媒体权限、价格、队列和存储检查仍执行。
- `tool-execution.ts` 提供服务端单轮执行守卫。按解析后的渠道、模型和默认参数判断同一操作；同ID/不同ID同参复用pending、结果或失败，ID与参数冲突拒绝，副作用串行，已有失败/结果不明后停止本轮新操作。实际HTTP证明省略count与显式count=1共用同一个任务。主动提交的新用户请求是新一轮，不信任客户端工具历史作为已执行凭据。

执行结果只在同一个服务端聊天请求内复用。已创建的媒体任务或工作流按已保存记录恢复。明确安全拒绝后的单次提示词修订策略仍适用，网络断流不触发此策略。

## 验证方式与限制

- `lib/llm/completion-terminal.integration.test.ts` 使用本地 HTTP 服务和已安装的 SDK 检查异常流、传输中断和终态。它隔离了钱包逻辑，不能独立证明真实账务一致性。
- `scripts/verify-model-catalog.ts` 在隔离 API、PostgreSQL、Redis 和 Worker 中验证模型与计费。协议测试覆盖别名、绑定、模型选择、工作流、有效计量与用量缺失。工具测试验证同轮重复图片工具只创建一次任务，后续总结失败保留已有结果。
- 测试端点返回可控的文本和媒体，能证明应用处理这些返回值的行为。真实供应商兼容性及内容质量需另行验证。

## 待完善

- [ ] 跨请求与进程持久化工具执行记录，补齐崩溃后的未知结果恢复。
- [ ] 为各协议补齐鉴权失败、参数错误、超时、缺用量、流中错误及多模态输入字段完整性验证。
- [ ] 明确上游是否接受请求之前的安全重试策略、跨层总尝试次数和跨渠道切换规则。
- [ ] 验证真实供应商最小调用和内容质量。
