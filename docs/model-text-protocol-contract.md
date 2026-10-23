# 文本协议分模块实施记录

更新：2026-10-19。P2 正在实施，以下单项完成不代表所有文本协议或真实上游已经验收。

## 1. 终态与中断（本轮完成）

- [x] 生产文本/结构化请求不再以“正文是有效 JSON”推断流已完整结束。正常 EOF 必须有 `[DONE]` 或非空 `finish_reason`；发生传输异常时，必须实际收到 `[DONE]` 才可保留已完成结果。
- [x] 损坏的 SSE JSON 事件明确报错；缺少终态、未知 SDK 结束原因会失败并释放预留，不把预估 Token 当成实耗。
- [x] SDK 对话流没有 `finish` 事件时明确报错，兼容适配器在 EOF 合成的 `other` 结束原因同样拒绝；错误、取消、结算失败沿用一次性结算保护。
- [x] 明确的 `length`/`content_filter` 等结束原因不会作为完整生产结果返回；有可计量结果时先沿用真实用量结算，再报告结果不完整。已成功执行的 SDK 工具调用终态继续允许。
- [x] 已收到文本 delta 后，生产请求的内部传输重试停止；既有备用渠道限制继续生效。本地断线场景将允许尝试数设为 3 且配置备用模型，实际仍只有 1 次 HTTP 请求。
- [x] 全量测试 257 文件/1323 项、定向 3 文件/40 项、TypeScript、修改文件 ESLint、生产构建通过；原共价 API/PostgreSQL/Redis/Worker 的 11 项联验在隔离生产服务通过。

实现入口：`lib/llm/completion-contract.ts`、`lib/llm/openai-structured.ts`、`lib/billing/language-model.ts`。

验证入口：`lib/llm/completion-terminal.integration.test.ts` 使用真实本地 HTTP 和已安装的 OpenAI-compatible SDK，覆盖 9 个场景；钱包方法在这个测试中使用 mock，不宣称这 9 项是数据库验证。数据库/队列证据另来自 `scripts/verify-model-catalog.ts --run` 的 11 项联验，10 次本地 HTTP 请求，外部请求 0。

计费规则没有改变：未知用量不编造 Token；已经测得并成功记账的用量，不因应用后续报告截断而再次结算或撤销历史账目。没有新增数据库结构或快照版本。

兼容边界：生产文本的老 OpenAI 兼容 JSON 响应仍允许省略 `finish_reason`；只发 `[DONE]` 的兼容流也保留读取。SDK 路径要求可识别结束原因。缺失用量时仍由既有 Token/固定按次计费合同分别校验，不能把终态通过当作计量通过。各生产入口尚未统一为同一协议适配器，不能据此宣称任意兼容端点都已支持。

本轮尝试获取 OpenAI 官方流式参考页，但页面抓取被拒绝；没有据此宣称核实最新线上协议。实现依据本项目明确的完整性要求与已安装 SDK 的实际解析行为，后续各协议扩展仍需核对官方文档并记录来源。

## 2. Responses 独立协议（2026-10-19，单模块完成）

- [x] 渠道 API、编辑页和模型列表接受 `openai-responses`；对话 SDK 与生产文本显式使用 `/responses`。Agent 配置、剧本、资产、提示词、声音分析/设计和工作台传递协议；原著解析补齐冻结身份/执行路径，不因后续改名重新选模型。
- [x] 使用固定版本 `@ai-sdk/openai@4.0.43`，通过 `responses-model.ts` 统一强制 `store=false`。`responses-text.ts` 直接调用 SDK 单次生成/流接口，生产路径不隐式重试或降级至 Chat；对话 `streamText` 设置 `maxRetries: 0`。
- [x] 系统/用户/助手消息、图片 URL 和结构化格式映射；实际输入/输出/缓存/推理 Token 通过既有计量归一。完整性检查拒绝缺终态、缺原因的 incomplete 及异常流；长度截断先结算已报告用量再明确失败。
- [x] SDK 工具声明、调用和工具结果往返通过本地合同。生产文本接口仍为纯文本/结构化结果，不执行工具；Responses 渠道仅允许文本模型，媒体生成能力在保存时拒绝。
- [x] 14 项本地 HTTP 测试（15 次请求，含工具往返）覆盖流式/非流式成功、结构化与图片映射、计量、截断、缺终态、无原因 incomplete、工具往返、401/400/429/500 单次失败、输出后超时、本地 schema 失败以及对话计费包装。测试内钱包为 mock，数据库证据另记。
- [x] `scripts/verify-model-catalog.ts --run --responses`：隔离生产 API/PostgreSQL/Redis/BullMQ Worker 11 项，10 次本地 HTTP；三 provider 的 Responses/Chat 渠道共用价格版本，修改协议/映射/售价后旧请求和两步工作流保持冻结端点、别名、售价。保留原 integration 输出，另写 `responses-integration.json`。
- [x] 浏览器4项通过，桌面和390px深浅截图已查看；保存/刷新显示 OpenAI Responses，绑定保持，媒体能力被服务端拒绝，无横向溢出，Escape 正常。曾发现刷新显示内部标识，修复 `SelectValue` 标签后复验通过。

实现入口：`lib/llm/text-protocol.ts`、`responses-model.ts`、`responses-text.ts`、`openai-structured.ts`、`app/api/chat/route.ts`；验证入口为 `responses-text.integration.test.ts` 和带 `--responses` 的隔离联验脚本。模型选择与计费沿用已有权限，不新增共享凭据或绕过授权。

验证记录：全量258文件1335项通过后，又补两项终态/工具测试并完成最终定向8文件84项（含全部14项Responses）；最终生产构建含TypeScript通过，修改文件ESLint及diff通过。不能把前一份全量结果写成最终1337项全量。证据在 `artifacts/model-catalog-20261016/responses-*.log`、`responses-integration.json`、`responses-browser.json` 和三张页面截图。全部为本地 fixture，外部请求0；官方网页未获取成功，依据已安装 SDK 与本地合同实现，不宣称最新官方协议已核实。

环境收尾：原Web3000、隔离生产Web3016与各自Worker已恢复；两环境四队列各1个执行器且无待执行任务。原账务摘要不变，目录/绑定仍0；隔离任务/工作流/目录/测试价格均0，临时用户和会话已删除，令牌已从忽略文件移除。详见 `responses-original-final.json`、`responses-isolated-final-state.json` 及主交接顶部；旧 session/PID 只作历史。

完成以上清理记录后，最后检查启动遇到主机虚拟内存不足；已停止隔离 Web3016/Worker、保留原 Web3000/Worker，检查改为串行。隔离状态证据为停机前记录，尚未证明服务跨会话长期驻留。

## 3. Anthropic 生产文本（2026-10-19，单模块完成）

- [x] `anthropic-text.ts` 使用现有 `@ai-sdk/anthropic@4.0.41`，对话与生产统一 `/messages` 工厂、认证和基础地址处理。`sdk-text.ts` 抽取Responses/Anthropic的消息、图片、流读取及用量归一；所有生产协议检查集中到 `text-protocol.ts`，Agent选择和发布校验同步支持。
- [x] `json_schema` 显式映射原生 `output_config.format`；`json_object` 用单个 `json` 数据工具提交对象合同，禁止并行，SDK还原文本后执行本地schema/语义校验，不执行应用操作。此适配不把普通工具支持等同于原生JSON Schema支持。
- [x] 系统消息、用户/助手消息及图片URL按SDK映射，未找到用户消息时拒绝携带图片而不是丢弃。缓存读取、缓存写入都计入输入总量；输出总量已含推理，不重复相加。缺用量不编造Token。
- [x] 缺结束事件/原因、未知原因、损坏SSE、流错误、输出后超时、HTTP401/400/429/500、断线和空响应明确失败，不内部重试或切换Chat；截断先保留已报告实际用量结算，再拒绝交付。对话工具声明、调用、结果往返使用同一工厂验证。
- [x] 修复Responses包装错误中的socket cause被外层重新识别并重放的问题，两种原生协议均排除该路径；新增真实本地socket断开测试。Agent面板按所选协议展示单次请求/备用切换规则。
- [x] Anthropic本地HTTP22项（23次请求，工具往返多1次），Responses15项；全量259文件1359项之后补空结果测试并通过最终定向8文件100项，最终生产构建含TypeScript、修改lint和diff检查通过。HTTP合同计费方法使用mock，不能视为真实数据库结算。
- [x] `scripts/verify-model-catalog.ts --run --anthropic` 11项真实隔离API/PostgreSQL/Redis/Worker检查、10次本地HTTP通过；三provider共价，提交后改协议/映射/售价的旧请求与两步工作流仍走原`/messages`、别名和售价；恢复/新旧队列/迁移幂等检查沿用且通过。
- [x] 浏览器5项：协议保存/刷新、绑定保留、媒体能力拒绝、390px深浅主题和Escape、Agent选模/重试提示/保存/发布/刷新。截图和JSON已保存，首次脚本定位错误修正后复验，失败记录保留。

证据：`artifacts/model-catalog-20261016/anthropic-all-tests.log`、`anthropic-final-targeted.log`、`anthropic-typecheck.log`、`anthropic-lint.log`、`anthropic-final-build.log`、`anthropic-integration.json`、`anthropic-browser.json`和截图。全部外部模型调用0；官方检索未取得可引用内容，当前依据安装的SDK与本地合同，不宣称线上全部模型兼容。

原Web3000保留运行，原队列空闲后Worker已重启；原账务摘要保持不变，无迁移/回填/合并/改价。隔离数据按随机ID清理，临时令牌移除，验收后停止隔离Web/Worker以释放内存。环境和最终状态以主交接顶部及 `anthropic-original-final.json` 为准。

## 4. Gemini 生产文本（2026-10-19，单模块完成）

- [x] 使用已安装 `@ai-sdk/google@4.0.50`，对话/生产共用 `gemini-model.ts`。生产文本与 Agent 选模/发布接受明确 `google-gemini`；实际请求为 `/models/{上游别名}:generateContent` 或 `:streamGenerateContent?alt=sse`，计费仍按统一模型与冻结价格。
- [x] JSON 对象和 JSON Schema 分别映射 `responseMimeType`、`responseSchema`；完整本地 schema 保留，包括 SDK 转换时不能原样传出的字段约束。系统消息、签名图片 URL/data URL 转字节内联、工具结果和 thoughtSignature 往返均有本地 HTTP 证据。
- [x] `gemini-images.ts` 检查图片字节签名、20MiB合计上限和30秒下载超时；图片获取/类型/大小失败在模型HTTP之前终止，无数量截断或静默丢弃。生产纯文本接口拒绝意外返回的图片/推理文件。
- [x] 用量直接核查 SDK 保留的原始字段：promptTokenCount 和 candidatesTokenCount 必须有效，缓存不得超过总输入；缺失时保持未知。输出加 thoughtsTokenCount，输入缓存是子集。SSE 增加原始事件完整性检查，拒绝 SDK 会忽略的错误尾事件、缺终态、多候选和终态后正文；允许独立尾部用量。
- [x] 35项 Gemini HTTP 合同通过，三个原生协议共72项定向通过，修改文件lint通过。覆盖成功/截断/安全终态、缺用量、404/超限/假图片、损坏流、超时、401/400/429/500、socket reset、工具签名和本地严格schema。HTTP合同中的钱包使用mock，真实数据库证据必须另记。
- [x] 全量260文件1395项、最终生产构建含TypeScript、修改文件lint及diff通过。首次fork异常、独立类型检查1.5GB堆耗尽和首次构建异常的日志保留；单线程测试、3GB构建堆与2个隔离构建Worker后通过，未绕过类型检查。
- [x] `--gemini`隔离API/PostgreSQL/Redis/Worker12项通过、12次本地HTTP。除原共价/别名/版本/工作流/恢复/新旧队列/幂等迁移合同外，实际Token钱包验证JSON和SSE缺用量均失败、释放预留、余额不变、无新用量账单；HTTP单测中的mock不是这项证据来源。
- [x] 浏览器5项通过，渠道选择/保存/刷新、绑定保留、拒绝媒体能力、390px深浅/Escape、Agent选模/提示/保存/发布/刷新均正常，截图已查看。测试数据按随机ID清理、临时令牌移除；隔离Web/Worker随后停止。原Web3000保留、原Worker空闲时重启，原账务摘要不变。

证据目录 `artifacts/model-catalog-20261016/`：`gemini-targeted.log`、`gemini-all-tests-threads.log`、`gemini-final-build.log`、`gemini-lint.log`、`gemini-integration.json`、`gemini-browser.json`、截图、`gemini-original-final.json`、`gemini-isolated-final-state.json`；同名前缀失败日志保留。详细环境见主交接顶部。

本模块无依赖升级、无迁移；官方检索未取得可引用内容，依据已安装SDK和本地合同实现，真实供应商兼容与内容质量未验收。配置边界见配置清单。

## 5. 工具执行与单轮恢复保护（2026-10-19）

- [x] 修复工具提前执行窗口：`billedLanguageModel` 暂存工具事件与finish，只有上游EOF、终态、完整工具参数事件和实际计费全部通过后才释放。普通正文仍可流式显示；保留工具调用ID、providerMetadata与Gemini签名。缺终态、尾部错误、重复ID、未完成参数流、截断、结算失败及取消竞态均不放行副作用。缓冲上限2MiB、10000事件、32调用，超限明确失败。
- [x] `media-tool-contract.ts` 提供真实Zod输入/输出校验；空提示词、非整数或超出1–4的图片数量、非字符串参数及额外字段拒绝，空图片数组/空视频URL不得作为成功产物交付。原媒体权限、价格、队列和存储检查仍执行。
- [x] `tool-execution.ts` 提供服务端单轮执行守卫。按解析后的渠道、模型和默认参数判断同一操作；同ID/不同ID同参复用pending、结果或失败，ID与参数冲突拒绝，副作用串行，已有失败/结果不明后停止本轮新操作。实际HTTP证明省略count与显式count=1共用同一个任务。主动提交的新用户请求是新一轮，不信任客户端工具历史作为已执行凭据。
- [x] Chat、Responses、Anthropic、Gemini共36项真实本地HTTP合同，守卫/Schema10项、计费18项，最终64项定向通过。覆盖缺终态、错误尾事件、参数/产物非法、计费失败、重复工具、工具异常、后续总结429，以及Gemini签名。HTTP合同账务为mock；工具副作用为计数器，真实持久化证据另见下一项。
- [x] `verify-model-catalog.ts --run --tools` 的14项隔离API/PG/Redis/Worker通过，17次本地HTTP。真实chat API调用重复图片工具时只创建一个已持久化PNG任务和一笔图片费，两个文本步骤按实际执行分别结算；总结429后不重放、保留已完成工具结果。缺终态/非法参数无媒体任务与图片费，预留均释放。原11项共价/冻结/迁移/恢复联验同时通过。
- [x] 使用隔离浏览器实际输入和发送，页面收到真实chat API/Worker流；4项检查确认成功产物不被总结失败覆盖、PNG字节可加载、390px无横向溢出。仅注入一次性模型/渠道选择，未伪造响应或跳过服务器规则；图片为1像素本地fixture，不能当作模型质量或正式素材。重复工具卡展示同一任务结果，不代表两次生成。浏览器驱动再次完成14项联验/17次本地HTTP，测试数据已清理，临时token移除。
- [x] 全量262文件1448项通过后，补充未完成工具参数流的1项检查，最终64项定向通过；不将其写成1449项全量。构建/类型/lint和服务最终状态以主交接顶部为准。

边界：这是**同一个服务端聊天请求内**的执行和结果复用，不是跨HTTP请求/进程的Exactly Once。现有媒体任务/工作流仍按已保存任务恢复；跨请求持久工具账本、进程崩溃后的未知状态恢复和多层总预算继续衔接P3/P4。已有明确安全拒绝后的单次提示词修订策略没有被移除，不属于网络断流后盲目重放。

证据位于 `artifacts/model-catalog-20261016/tools-*`：`final-targeted.log`、`final-all-tests.log`、`final-build.log`、`final-lint.log`、`integration.json`、`ui-integration.json`、`browser.json`、桌面/390px截图和环境清理记录。原环境未新增依赖、迁移、目录回填、合并或改价；外部模型调用0。

## 6. 后续模块

- [x] Chat 与 Responses 独立分派，生产文本按显式协议使用对应执行器；Responses 单模块证据见上。
- [x] 统一工具参数/结果校验及单轮副作用重复保护完成本地验收，详见第5节。
- [ ] 跨HTTP/进程持久工具执行账本、崩溃后的未知结果恢复、跨层总尝试预算仍未完成，衔接P3/P4。
- [x] Anthropic生产工作流接入及其请求字段、终态、缓存用量本地证据完成。
- [x] Gemini生产工作流接入、HTTP合同、隔离工作流与本地综合验收完成。
- [ ] 为各协议补齐鉴权失败、参数错误、超时、缺用量、流中错误及多模态输入不丢字段的合同矩阵。
- [ ] 未确认上游是否接受请求时的安全重试、多层总预算和跨渠道切换，继续归入 P4，不因“已输出后停止重试”而标为全部完成。
- [ ] 真实供应商最小调用与内容质量验收；当前全部新增模型调用证据为本地 fixture。

## 7. 终态模块历史环境与证据

- 原环境：Docker PostgreSQL5432/Redis6379、Web3000、4 队列新版 Worker 正常。恢复前后旧账务摘要一致；本轮没有回填目录、改售价或改变原应用密钥。
- 隔离环境：PostgreSQL55432/Redis56379、生产构建的 Next3016、新版 Worker。生产模式初次执行因开发密钥被正确拒绝；为隔离 Web/Worker/驱动配置同一随机密钥后，11 项联验通过。密钥仅保存在忽略目录，不写入文档或提交；正式发布须配置持久、足够强的密钥，不能直接轮换既有加密数据的密钥。
- 日志位于 `artifacts/model-catalog-20261016/`：`p2-terminal-http.log`、`p2-all-tests.log`、`p2-typecheck.log`、`p2-lint.log`、`p2-build.log`、`p2-catalog-production-integration.json` 及同名日志。首次生产配置失败留在 `p2-catalog-integration.log`、`p2-production-web.log`，不隐藏失败记录。
- 本轮无 UI 修改，复用已完成的目录/价格/渠道浏览器验证；不把旧截图声明成此次文本失败交互的浏览器验收。原生产分批切换、回退及 P2 整体仍未完成。
