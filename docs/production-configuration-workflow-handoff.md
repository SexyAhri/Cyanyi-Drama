# 制作配置与工作流优化交接

## 最新接手：提交文件整理与复验（2026-10-23）

- 用户授权检查可提交文件、完善忽略规则，并按模块提交 Web 端代码；提交说明沿用 `feat(模块): 中文说明` 配合中文条目。范围包含本仓库 Web 应用、API、Worker、数据库迁移、测试与文档。
- `.env.local`、`.backups/`、`.media/`、`artifacts/`、Next 生成目录、依赖及 TypeScript 缓存继续忽略；补充通用日志、轮转日志、浏览器测试报告及 ESLint 缓存规则。未发现追踪文件误命中忽略规则或候选文件包含真实凭据，扫描命中为 `fixture-only` / `original-key` 测试夹具；配置示例、锁文件、测试与迁移保留提交。`tsconfig.json` 的纯换行改动已清理。
- 提交前全量首次出现 3 项媒体队列单测连接本机 PostgreSQL 失败：新增的 `mediaExecutionRetryBlocker` 未被该测试 mock。仅补齐测试边界，生产逻辑未变；定向 3 文件/32 项与最终全量 265 文件/1483 项通过，最终 TypeScript 和该测试文件 lint 通过，全仓 lint 为 0 错误/13 条既有 Canvas 警告。失败与成功日志分别保留为 `git-submit-20261023-tests.log`、`git-submit-20261023-final-tests.log`，另有 `targeted`、`types`、`final-types`、`lint`、`final-test-lint` 记录，均在 `artifacts/model-catalog-20261016/`。
- 拆分九个模块：开发验证配置、统一模型目录与共价、文本协议、工作流快照与队列、后台界面、Agent 工具、媒体恢复与提交保护、隔离联验脚本、实施文档。两项 schema 变更随各自迁移提交，统一目录部分单独通过 Prisma schema 验证；除上述单测隔离修复外，工作区原有源码改动保留，未重写历史。
- 前八项提交依次为 `81960fb`、`2103590`、`a2e08c9`、`14e5ecd`、`c188156`、`fdb27e3`、`f802844`、`b307685`；本交接与实施文档由最后一项文档提交保存。用户追加授权完成后推送 `origin/main`。首次 fetch 被连接重置，按命令使用 HTTP/1.1 重试成功，远端没有新增分叉；不更改仓库网络配置或使用强制推送。
- 本轮仅做文件整理、测试隔离修复和提交前验证，没有启动/停止业务服务、执行数据库迁移、回填模型或改价。2026-10-19 的服务 PID、数据库状态、浏览器与构建证据仍是历史记录，不能当作 2026-10-23 的实时状态。P3 后续边界、P4/P5 与真实供应商/发布回退按原未完成清单继续。

## 最新接手：P3 提交保护与凭据引用（2026-10-19，单模块完成）

- 新增`lib/media/provider-execution.ts`和`MediaProviderExecution`表。标准图片/视频/音频Worker首次准备执行时固化渠道范围HMAC凭据指纹及加密协议/端点/上游名/模板，不复制原始渠道Key、不放入task payload/API。原Key仍在当前配置才允许使用；换顺序保持原Key，移除原Key阻断，不猜测替代账户。旧已有上游ID但无凭据记录明确报恢复受阻，不自动回填历史身份。
- 提交前原子写入`submissionStartedAt`，并发只有一方获准调用适配器；没有可恢复ID或产物时该标记永不因错误自动清空。预览和`controlMediaTask`共用阻断服务，409返回明确code；页面禁用确认并解释未知提交/凭据阻断，不再误报缺价。传输前和容量等待后的恢复查询都再次校验当前授权/Key。通用兼容图片JSON/multipart/Agnes的显式3次内部尝试改为1次。
- 边界：保守标记在调用适配器前写入，进程可能在真正发包前退出；此时也不擅自重放。明确HTTP拒绝和未发送状态仍待细分。未知请求没有可信成功产物时不伪造平台扣费，但不能证明上游未收费。专用lip-sync、本地合成不走新增提交记录；跨聊天HTTP工具执行账本、同账户新Key兼容映射和P4总预算尚未完成。
- 验证入口`scripts/verify-media-recovery.ts --run --execution`需隔离PG55432/Redis56379/Web3016，执行模式会检查没有其他隔离Worker，再自行启动/终止所持有的Worker子进程。最终12项通过、4次创建/16次本地HTTP，包含原Key移除/重排、接受后断连后API拒绝重发、原价/模板恢复、已付费下载失败只交付、三并发准备一条记录/一个提交权、API不外泄执行记录、幂等账务及真正SIGKILL。
- 真进程测试在上游查询未返回时终止自有Worker，新进程启动watchdog恢复原ID；仅把DB心跳改为过期以免等待15分钟，原并发租约2分钟自然到期，不人为绕过。等待期间再次移除原Key，恢复查询被阻止；恢复原Key后手动继续原ID，成功落盘且只结算一次。原未知任务跨进程仍409。首次脚本只等待30秒而超时，失败日志保留；改为150秒后通过，随后又完成等待期间撤销的最终复核。
- 浏览器4项通过：未知提交说明与禁用按钮、刷新保持、390px无文档横向溢出、直接API409；桌面/手机截图已查看，无pageerror。实际项目/任务/预览来自隔离API，未模拟响应。PNG仍为1像素fixture，外部模型调用0。驱动`.backups/catalog-runtime/p3-execution-browser.cjs`通过`P3_BLOCKED_BROWSER_DRIVER`接入；临时token在finally清空。
- 全量265文件1483项通过；之后补等待后再次校验，最终49项定向、12项联验、TypeScript、修改lint/diff和生产构建通过。首轮构建因跨try作用域的output闭包类型收窄失败，改为在事务前固定completedOutput后通过；Windows生成Prisma客户端曾因原进程DLL占用EPERM，确认原队列空闲后短暂停服务、生成/迁移、恢复服务。两类初始失败日志保留，不计为成功。
- 增量迁移`20261019050000_media_provider_execution`已应用于隔离和原库；重复隔离deploy无待应用项。原库27项本地迁移及3条旧历史记录保留，不reset；无模型映射/回填/价格变更。原表行数和账务hash不变，新执行表0行。旧Worker不识别新提交保护，不得混跑或回退消费这些任务；回退Web须保留新版Worker及执行记录，整体发布回退未验收。
- 12:37（上海）原Web3000 HTTP200（wrapper41636）、四队列各1Worker且全部空闲，最终原Worker wrapper60932已加载最新代码，脚本`.backups/catalog-runtime/p3-execution-original-worker.ps1`。原账务行数1/22/24/22/4、hash仍`2bee9605263cbc3cc8c1d1b07d176857cdda23fda60a83d60daedb54af43e257`，目录/绑定0、执行记录0。隔离测试账号/目录/任务/执行记录/token/作业清理，测试Worker退出、Web3016已停；PG55432/Redis56379与原服务保留。
- 证据位于`artifacts/model-catalog-20261016/p3-execution-*`：最终`integration.json`与`recheck-integration.log`、`browser.json`/desktop/mobile截图、`all-tests.log`、`final-targeted.log`、`final-typecheck.log`、`final-lint.log`、`recheck-build.log`、迁移记录及`original-final.json`/`isolated-final-state.json`。旧`integration-final.log`是等待后再次校验前的成功记录，最新以`recheck-integration.log`为准；首次失败`integration.log`与`build.log`保留。
- [x] 本模块代码、数据库、验证、配置、实施计划及交接完成。
- [ ] 下一步继续P3明确终态/未知结果对账、全媒体计量及产物保存后关联恢复；P4多Key/总预算、P5运营审计、真实供应商和完整发布回退仍未完成。

## 最新接手：P3 媒体恢复第一模块（2026-10-19，单模块完成）

- 修复手动重试重置queued导致已有providerTaskId被忽略、重新生成的问题；`mediaTaskRecoveryMode`识别queued/connecting/waiting_quota/request_sent等活动阶段，有ID但无法恢复时明确报错。原生OpenAI Compatible/Ark恢复增加媒体类型边界，不把图片/音频发给视频查询接口。
- `resumeOpenAiCompatibleMediaTemplate`与提交共用轮询，恢复只调用冻结模板的status/content，保留原ID/字段映射/终态，不再走默认视频路径；取消中断等待。Worker恢复不重新加载生成参考输入；无效产物检查点报错，阶段计时器在finally清理。
- Watchdog对完整产物优先排队downloading，即使无providerTaskId也能恢复；条件更新排除取消，竞争只有一次入队，Redis失败保留payload。重试队列期限改用本次updatedAt，避免旧任务新入队立即过期。已有任务查询预览新增生成0，同时展示未结算结果的原价预留；复用付费产物不另建生成费。
- 全量264文件1468项通过（`p3-all-tests.log`）；首轮9文件72项定向通过，随后新增的预览/阶段计时验证包含在全量。生产构建、最终TypeScript、修改lint及diff通过。新增验证脚本的UUID数组推断曾导致单独tsc失败，改用逐项相等比较后通过，`p3-typecheck.log`/`p3-final-typecheck.log`保留前后结果；应用构建与运行验证未因此失败。
- `scripts/verify-media-recovery.ts --run`只接受隔离PG55432/Redis56379、Web3016；7项API/数据库/真实Worker检查通过，2次本地异步图片创建、11次localhostHTTP。覆盖首次查询失败保存ID、越权404、改端点/别名/模板/价格后原快照继续、已付费产物下载失败仅保存、并发重复结算无重复账、持久化过期心跳/产物恢复、最终无pending。产物是本地1像素PNG，不是实际模型生图。
- 浏览器4项通过，实际任务面板打开重试、显示0次新生成与原价0.25、390px无横向溢出、真实按钮202后Worker成功。未注入或模拟API响应，桌面/手机截图已查看。驱动位于忽略目录`.backups/catalog-runtime/p3-browser.cjs`；联验可用`P3_BROWSER_DRIVER`接入该驱动，临时token在finally清空。
- 证据：`artifacts/model-catalog-20261016/p3-{integration.json,integration.log,browser.json,retry-desktop.png,retry-mobile.png,all-tests.log,build.log,final-typecheck.log,lint.log,original-final.json,isolated-final-state.json}`。隔离随机用户/任务/价格/目录/队列作业/新增媒体字节已清理，其他账务hash不变；隔离Web3016/Worker已停，PG55432/Redis56379保留。
- 12:13（上海）复核原Web3000 HTTP200、四队列各1个Worker且空闲，原Worker已从旧wrapper24188重启至wrapper27932，加载本模块；脚本`.backups/catalog-runtime/p3-original-worker.ps1`，日志`p3-original-worker.log`。原账务行数1/22/24/22/4、hash仍`2bee9605263cbc3cc8c1d1b07d176857cdda23fda60a83d60daedb54af43e257`，目录/绑定0；26项本地迁移与3条历史记录保留，无本轮迁移/回填/合并/改价。
- [x] 本模块代码、验证、配置、实施计划和交接完成。
- [ ] 下一步P3未知提交窗口/持久凭据引用/真正进程终止恢复、全媒体计量及保存后目标关联恢复；P4多Key/总尝试预算、P5与真实供应商/发布回退仍未完成。本轮心跳联验通过写入旧心跳模拟进程中断，没有宣称真正kill/restart验收；现有API Key更换后原账户查询能力也未实现。完整规则见 [媒体恢复合同](model-media-recovery-contract.md)。

## 最新接手：P2 工具执行（2026-10-19，单模块完成）

- `billedLanguageModel` 原来在验证整段终态/计费前即可向SDK暴露tool-call；现在只流式透传普通正文，缓冲工具事件和finish，到EOF且计费成功后按原顺序释放。错误尾事件、缺终态、截断、重复调用ID、取消和结算失败不放行工具。缓冲上限2MiB/10000事件/32调用，保留providerMetadata/thoughtSignature。
- 新增 `lib/agent/media-tool-contract.ts` 和 `tool-execution.ts`；chat图片/视频工具由Zod校验输入和真实产物，按补齐默认值的实际参数去重。同轮相同ID/不同ID同参共享pending/result/error，冲突ID拒绝；串行副作用，失败后不自动换参数再创建任务。请求取消信号传入SDK，执行前再次检查。现有明确安全拒绝后的一次提示词修订机制保留；不把工具单轮保护等同于跨请求幂等。
- 四协议HTTP36项，守卫/校验10项，计费18项共64项最终定向通过；全量262文件1448项后又补1项未完成参数流检查，包含在最终64项中，不虚报1449项全量。最终构建含TypeScript、修改lint及diff通过。初轮HTTP测试没捕获SDK抛错且Responses fixture缺status，修正测试后通过，失败日志保留；最后据此补齐“有效终态但工具参数流未完成”的拒绝保护。
- `scripts/verify-model-catalog.ts --run --tools` 14项真实隔离API/PG/Redis/Worker检查通过（17次本地HTTP、0外部）。实际 `/api/chat` 重复发工具指令（省略count/显式count=1）只创建1个已保存PNG任务、2笔文本费+1笔图片费；第三步429后不重放，成功产物保留。缺终态/非法参数均无媒体任务与图片费，无pending预留。
- 浏览器4项通过，实际页面输入/发送，成功产物在总结失败后保留、1像素本地PNG加载、390px无横向溢出；已查看桌面/手机截图，无页面错误。仅在请求中注入隔离渠道/模型选择，响应、服务器权限/计费/Worker均真实执行，未验证模型选择器交互或模型画面质量。UI驱动另完成14项联验/17次localhost请求；不把1像素图片当真实生图证据。
- 证据在 `artifacts/model-catalog-20261016/`：`tools-final-targeted.log`、`tools-final-all-tests.log`、`tools-final-build.log`、`tools-final-lint.log`、`tools-integration.json`、`tools-ui-integration.json`、`tools-browser.json`、截图及同名日志。UI驱动位于忽略目录 `.backups/catalog-runtime/tools-{verify-ui.ts,browser.cjs}`，运行结束删去临时token。
- 11:53（上海）最终复核原Web3000 HTTP200（listener26708）、四队列各1个Worker且空闲；原Worker已重启载入最终实现，wrapper24188，脚本 `.backups/catalog-runtime/tools-original-worker.ps1`，日志 `tools-original-worker.log`。原账务行数1/22/24/22/4、摘要仍 `2bee9605263cbc3cc8c1d1b07d176857cdda23fda60a83d60daedb54af43e257`，目录/映射0，无新增迁移、回填、合并或改价；见 `tools-original-final.json`。
- 隔离任务/工作流/目录/价格/随机用户均清理，临时token移除，`tools-isolated-final-state.json` 为清理后停机前记录；已停止隔离Web3016/Worker，保留PG55432/Redis56379和原服务。浏览器产物来自清理前的随机任务，旧图片链接清理后失效是预期，不重建真实业务数据。
- [x] 本轮单模块实现、验证、配置/计划/交接已完成。
- [ ] 下一模块为P3媒体提交/查询/恢复/计量合同；跨请求持久工具执行账本、进程崩溃恢复、多层尝试预算（P4）、P5、真实供应商和发布回退仍待实现或验收。单轮执行守卫不能宣传成跨请求Exactly Once。

## 最新接手：P2 Gemini（2026-10-19，单模块完成）

- 新增 `gemini-model.ts`、`gemini-images.ts`、`gemini-text.ts`，生产和对话共用现有 `@ai-sdk/google@4.0.50`；无依赖升级或迁移。统一生产协议列表与 Agent 校验支持 Gemini；渠道禁止配置媒体生成能力。
- 原生 JSON/流、结构化格式、带签名图片内联、缓存/推理计量和工具 thoughtSignature 往返已实现；对缺终态、损坏事件、终态后错误/正文、多候选、意外媒体输出明确失败。缺输入或输出用量保持未知，不能被 SDK 的补零当成实耗。
- Gemini35项 HTTP 合同、Anthropic22项、Responses15项定向通过；全量260文件1395项、最终生产构建含TypeScript、修改文件lint及diff通过。首次fork异常日志 `gemini-all-tests.log` 保留；单线程重跑 `gemini-all-tests-threads.log` 通过。1.5GB堆限制下独立类型检查OOM、首次构建子进程异常，保留 `gemini-final-typecheck.log` / `gemini-build.log`；3GB堆和2个隔离构建Worker的 `gemini-final-build.log` 完整通过，未跳过类型检查。`next.config.ts` 的并发限制仅作用于隔离运行。
- `scripts/verify-model-catalog.ts --run --gemini`：12项隔离API/PostgreSQL/Redis/Worker通过，12次本地HTTP、0外部。三provider共价、上游别名和两步工作流在改协议/映射/售价后保持快照。新增真实Token计价检查：JSON/SSE缺输出用量都失败，钱包余额/冻结量不变、无新UsageCost、无遗留pending预留。日志中的序列化冲突和缺钱包错误为故障注入，后续恢复通过。
- 浏览器5项通过：渠道协议保存/刷新、统一绑定保留、拒绝媒体生成能力、390px深浅/Escape、Agent选模/单次请求提示/保存/发布/刷新。已查看截图，无页面错误。证据为 `gemini-integration.json`、`gemini-browser.json` 和同名日志/截图，全部位于 `artifacts/model-catalog-20261016/`。
- 11:30（上海）原Web3000 HTTP200、四队列各1个Worker且空闲；原Worker已重启加载本模块，wrapper50096，脚本 `.backups/catalog-runtime/gemini-original-worker.ps1`、日志 `gemini-original-worker.log`。原账务仍1/22/24/22/4行，摘要不变，目录/映射均0，无迁移/回填/改价；证据 `gemini-original-final.json`。Web继续沿用原开发进程，未改原密钥或用户配置。
- 隔离API/队列/页面数据按随机ID清理，临时会话token移除，任务/工作流/目录/测试价格均0；`gemini-isolated-final-state.json` 是清理后、停机前记录。随后停止隔离Web3016/Worker进程树，保留隔离PG55432/Redis56379和原服务。一次PowerShell清理进程异常退出，改用系统Windows PowerShell完成清理，未把失败算成功。
- [x] Gemini 单模块本地验收与配置/计划/交接更新完成。
- [ ] 下一项：全协议工具参数/结果、副作用与恢复合同；真实供应商、P3–P5、原模型显式映射和发布回退继续未完成。当前基于SDK与本地合同，不宣称最新线上协议或模型质量已经验证。

## 最新接手：P2 Anthropic（2026-10-19）

- Anthropic 已接入生产文本/结构化执行及 Agent 管理，和对话共用 `lib/llm/anthropic-text.ts` 的 `/messages` 工厂。新增 `sdk-text.ts` 供 Responses/Anthropic 共用消息、图片、流和实际计量读取；生产入口、Agent选择器及服务端发布校验改用 `text-protocol.ts`。沿用已安装 `@ai-sdk/anthropic@4.0.41`，本模块没有新增依赖或数据库迁移。
- 渠道选择 **Anthropic 官方**，基础地址通常以 `/v1` 结尾。模型支持原生结构化输出时配置 JSON Schema，发送 `output_config.format`；JSON 对象模式使用 SDK 的单个 `json` 数据工具，不执行应用操作，结果仍经过本地 schema/语义校验。未声明原生结构化能力的模型不会按名称猜测切换原生格式；缺少对应上游能力会失败，不自动换协议。
- 输入 Token 总量包含未缓存输入、缓存读取和缓存写入；输出总量含推理 Token，不重复相加。鉴权/参数/限流/服务异常、流中断、缺终态、缺用量和空结果均明确失败。截断保留真实用量结算后报告不完整。Anthropic/Responses 内部单次尝试；修复外层根据包装错误 cause 重试 Responses 的漏洞。Agent 页面按主模型协议说明是否自动切换备用模型。
- 证据：全量259文件1359项；随后补空结果测试，Anthropic22项/Responses15项及最终定向通过；生产构建含TypeScript、修改文件lint通过。`scripts/verify-model-catalog.ts --run --anthropic` 的11项隔离API/PostgreSQL/Redis/Worker验证通过（10次本地HTTP，0外部），三provider共价、改协议/价格后旧请求及两步工作流保持冻结`/messages`/别名/售价，迁移和故障恢复通过。
- 浏览器5项通过：渠道协议保存/刷新、统一模型绑定保留、服务端拒绝媒体能力、390px深浅主题/Escape、Agent选择/单次请求提示/保存/发布/刷新。沿用既有UI组件与验证方法；脚本先后误用协议显示名和原生select定位，已按实际组件修正，失败日志保留，不算功能验收通过。
- 证据目录 `artifacts/model-catalog-20261016/`：`anthropic-all-tests.log`、`anthropic-final-targeted.log`、`anthropic-typecheck.log`、`anthropic-lint.log`、`anthropic-final-build.log`、`anthropic-integration.json`、`anthropic-browser.json`、`anthropic-final-browser.log` 及截图。联验里的序列化冲突和缺钱包错误为有意故障注入，后续恢复通过；HTTP合同的钱包为mock，真实账务证据另来自隔离联验。
- 最终定向8文件100项、最终构建含TypeScript、修改文件lint和diff通过。11:07（上海）原Web3000 HTTP200（listener50732），原四队列各1个Worker且无活动/等待/延迟任务；Worker已重启加载此模块，wrapper14720，启动脚本 `.backups/catalog-runtime/anthropic-original-worker.ps1`，日志 `anthropic-original-worker.log`。原账务行数仍为1/22/24/22/4，摘要与10月16日一致，无迁移/回填/改价，目录/映射均0；见 `anthropic-original-final.json`。
- 隔离联验和UI数据按随机ID清理，临时会话令牌移除；`anthropic-isolated-final-state.json`记录任务/工作流/目录/测试价格均0，Worker已停止。随后停止最后的隔离Web3016，保留原Web/Worker及两套数据库/Redis，释放测试运行资源；不要把清理JSON中的Web200解释为3016仍在运行。
- [x] Anthropic 单模块生产接入与本地验收完成；配置清单已同步。
- [ ] 下一项为 Gemini 原生生产协议及其请求/终态/缓存/多模态合同；全协议工具副作用恢复、真实供应商、P3–P5、原模型显式映射和发布/回退仍未验收。本轮官方检索未取得可引用内容，依据已安装SDK与本地HTTP合同，不宣称最新线上协议或模型质量已验证。

## 最新接手：P2 Responses（2026-10-19）

- 本模块已实现并完成本地验收。渠道编辑选择 **OpenAI Responses**，接口地址填写服务根路径（通常包含 `/v1`，不填写 `/responses` 后缀）；上游模型仍可绑定统一目录，与 Chat 渠道共用售价。生产文本支持文本/图片输入及结构化输出；对话支持 SDK 工具往返；不支持通过本协议配置媒体生成。
- 新增 `lib/llm/responses-model.ts`、`responses-text.ts`、`text-protocol.ts`；固定 `@ai-sdk/openai` 为 `4.0.43`，与现有 SDK 类型兼容，无全量依赖升级。服务端显式分派协议，强制 `store=false`，Responses 无内部重试/协议降级；对话关闭 SDK 自动重试。原著解析此前遗漏冻结解析，本次补齐，其他生产入口传递协议。
- 实际证据：14 项本地 HTTP 合同（工具往返使请求数为 15）；全量 258 文件/1335 项后新增两项测试，最终定向 8 文件/84 项通过；最终构建含 TypeScript、修改文件 lint、diff 通过。`scripts/verify-model-catalog.ts --run --responses` 的隔离 API/数据库/Redis/Worker 11 项、10 次本地请求通过，三个 provider 共价且改渠道协议后旧请求仍发送 `/responses`。浏览器 4 项、桌面/390px 深浅主题截图通过；没有外部模型调用。
- 证据目录 `artifacts/model-catalog-20261016/`：`responses-all-tests.log`、`responses-final-targeted.log`、`responses-build.log`、`responses-lint.log`、`responses-integration.json`、`responses-browser.json` 及同名日志/三张截图。浏览器首次发现刷新后露出协议内部标识，修复后复验通过；服务启动时一次连接拒绝也保留日志，不算通过。
- 续接时发现原 Web/Worker 与隔离服务均退出，Docker 正常，原因未确认；已隐藏重启。10:41（上海）复核原 Web3000 HTTP200（wrapper57480/listener50732）、Worker wrapper9008，四队列各1个执行器且活动/等待/延迟任务均0。原余额/冻结/交易/用量/价格仍为1/22/24/22/4行，摘要 `2bee9605263cbc3cc8c1d1b07d176857cdda23fda60a83d60daedb54af43e257` 不变；目录/映射仍0，无本轮迁移、回填或改价。证据 `responses-original-final.json`。
- 隔离 PostgreSQL55432（PID8900）、Redis56379（PID39512）、生产 Web3016（wrapper1544/listener59564）、Worker wrapper28016 曾在清理时共同运行；四队列各1个执行器且空闲。按随机 ID 清理 UI 用户/会话/渠道/目录，任务、工作流、目录和测试价格均0，临时令牌从忽略文件移除；证据 `responses-isolated-final-state.json`。随后主机报告虚拟内存不足，最后检查进程未启动；为释放资源已停止这两个隔离 Web/Worker 进程树，保留隔离数据库与 Redis、原 Web3000 和原 Worker，改用串行检查。清理证据中的3016/Worker状态是停机前记录。上轮恢复隔离 PG 时曾短暂误用5432，已停止该隔离实例并固定55432；最终原账务摘要校验一致。
- 启动脚本位于忽略目录 `.backups/catalog-runtime/{original,isolated}-{web,worker}.ps1`；日志为 `responses-{original,isolated}-{web,worker}.log`。隔离密钥仅保存于忽略文件，不复制到原环境。下方旧 session/PID 是历史；每次接手先检查实际端口和 Worker，尚未证明跨会话长期驻留。
- [x] Responses 单模块代码、配置说明、隔离联验及页面验证完成。
- [ ] 下一项仍为 P2 的全协议工具/结构化合同与 Anthropic/Gemini 生产执行器。真实供应商、P3–P5、原环境显式模型映射、分批发布和完整回退仍未验收；本地 fixture 不是实际模型产物。官方网页本轮获取失败，协议依据已安装 SDK 与合同测试，不宣称核实了最新线上文档。

## P2 文本终态与服务恢复（2026-10-19，单模块完成）

- [x] 原 Docker 恢复后启动 Web3000 和新版 Worker；四队列各1个执行器，启动前后无活动/待执行任务，原账务摘要不变。原 Worker 已重新加载本轮修复（session74545），Web session86811。
- [x] 生产文本不再以有效 JSON 代替流式终态；SDK 缺少终态/未知终态明确失败，损坏事件拒绝，已输出后的内部传输重试停止。长度截断等可计量响应保留真实用量结算，但不交付为完整任务结果。
- [x] 本地 HTTP 9 场景、定向3文件40项、全量257文件1323项、TypeScript、修改文件ESLint及隔离生产构建通过；API/数据库/新版Worker的11项回归通过，10次本地fixture调用，0外部调用。
- [ ] P2 其余协议、工具/结构化合同、逐协议用量与实际供应商验证仍未完成；P3–P5及分批发布/回退保持未完成。边界、入口及证据见 [文本协议分模块记录](model-text-protocol-contract.md)。

## 统一模型与跨渠道共价（2026-10-19，进行中）

- [x] 统一目录、管理员显式绑定、价格历史版本/CAS、冻结计费与执行参数已实现；隔离 HTTP/PostgreSQL/Worker 11 项验证通过，含三供应商共价、别名、改价后冻结、零价/缺价、重复结算、恢复和幂等回填。证据：artifacts/model-catalog-20261016/integration.json，全部请求为本地 fixture，不代表外部模型验收。
- [x] 原库仅应用增量结构迁移，未回填、合并或改价；2026-10-16 原余额、冻结、交易、用量和价格摘要不变。保留三条本地缺失的历史迁移记录，不做重置。
- [x] 管理页面 7 项浏览器检查通过：目录新建、未保存保护、刷新、目录/价格 409、试算、三渠道展示与绑定、规格独立保存/停用、390px 深浅主题、Escape；证据 browser.json 和截图。
- [x] 新 Worker 同时消费新旧队列，旧任务沿用旧价；两步工作流在提交后改价/改绑定仍按原别名和价格版本执行；媒体规格改价后旧任务保持原价，停用规格拒绝对应新请求。
- [x] P0/P1 核心实现综合验证：全量 256 文件/1309 项通过；收尾定向 16 文件/77 项、TypeScript、生产构建、全仓 lint（0 错误/13 条既有 Canvas 警告）、26 项隔离迁移状态、diff 检查通过。浏览器 7 项、隔离联验 11 项（10 次本地 HTTP fixture 调用）通过。
- [ ] P0/P1 发布验收仍待分批切换/回退演练；原 Docker、Web3000 和 Worker 已恢复，不把服务启动记成完整发布验收。配置清单和协议入口盘点见 [配置与交接说明](model-catalog-configuration.md)。
- [ ] P2 文本终态模块已完成，其余文本协议、P3–P5 媒体合同、多 Key/可靠性与整体发布，按独立实施计划继续，未提前完成。

配置顺序：管理员建立统一模型 → 配置该模型能力的默认售价和必要媒体规格 → 在各渠道显式绑定上游模型 → 选择统一模型或指定渠道。规格支持 resolution、quality、ratio、videoMode、audioMode 的精确条件及组合，服务端按键排序去重；更具体条件优先，停用的匹配规格阻断请求，同等具体且重叠的条件拒绝保存/执行。预检、任务提交、重试与实际结算共用规则；不声称适配器支持其未实现的参数。原模型回填前继续旧路径，已迁移模型不得失败后自动换用旧价格。

部署约束：新快照任务进入 catalog-v1 队列，新 Worker 同时处理旧队列。启用新流量前须排空并停止旧 Worker/watchdog，防止旧 watchdog 重新派发新任务；回退 Web 时保留新 Worker 和已产生账务。新 Worker/旧数据与新数据的队列兼容联验通过，不宣称任意新旧二进制可混跑。

2026-10-19 用户恢复 Docker 后，原 PostgreSQL5432/Redis6379 正常；Web3000（webpack，session86811）和新版 Worker（session59868）已恢复，登录页 HTTP200，四个队列各注册1个执行器，活动与待执行任务均0。余额/冻结/交易/用量/旧价格仍为1/22/24/22/4行，与10月16日摘要一致；26项本地迁移已应用，另保留3条历史记录。本轮无迁移或回填，目录/绑定数仍0，管理员可自行建档绑定。证据：artifacts/model-catalog-20261016/original-preflight-20261019.json、original-startup-20261019.json、original-worker-20261019.log。隔离55432/56379/3016继续独立运行，本轮未发外部模型请求。

## 首次部署管理员初始化（2026-10-16，完成）

- 用户要求首次部署提供设置管理员的弹框。入口放在 `app/page.tsx` 和 `app/login/page.tsx`，共用 `components/auth/initial-admin-dialog.tsx`；仅无正式账号且无初始化完成记录时显示，不加到工作台或后台设置中反复提示。
- `POST /api/auth/setup` 仅接受本站 Origin 的 JSON，校验名称、邮箱、密码及确认密码，不接受额外 role。服务端明确创建 ADMIN，复用 scrypt 密码及哈希 Session/HttpOnly Cookie；账号、Session、`SystemInstallation` 单例同事务写入，唯一键处理并发争用，失败整体回滚。旧表单遇到已完成初始化提示前往登录。
- 初始化不依赖普通注册开关或邮箱验证码；普通邮箱注册和 OAuth 在未初始化时由服务端拒绝。完成记录独立于用户，删除账号不会重开；旧库已有正式用户或管理员时迁移回填完成记录，避免开放旧部署的匿名管理员领取入口。
- 新增 `20261016090000_initial_admin_setup` 已应用于原库及隔离库，原库仍保留 3 项既有历史迁移，不重置/删除；原有 5 个账号的整行聚合 hash 前后相同。首次接手 Git 干净，数据库/Redis/Web 均停机；已启动 Docker 与 Compose，未启动模型 Worker。
- 验证：新增定向 4 文件/31 项，全量 251 文件/1281 项通过；隔离 HTTP/PostgreSQL 10 项覆盖恶意 Origin/非法输入、Session 写入失败回滚、4 请求并发仅 1 成功、禁止注册/未配 SMTP 初始化、真实 Cookie/后台访问、再次登录、普通用户后续注册和删账号仍关闭入口。浏览器在独立测试库完成真实创建、进入后台与刷新；密码不一致定位、Escape 不关闭、深浅桌面及 390×844 通过（弹框宽度/scrollWidth 同为358，页面宽390），控制台无错误。
- 证据目录 `artifacts/initial-admin-setup-20261016/`：`verification-summary.json` 记录成功执行的10项接口检查及浏览器结果，`vitest.log`、`build.log`、`eslint.log`、`migration-status.log`、原账号前后校验与深浅/桌面/手机截图均已保存。源码复验入口 `scripts/verify-initial-admin-setup.ts --run` 仅接受本机 `cyanyi_setup_verify_*` 空测试库。最终生产构建（含 TypeScript）、修改文件 ESLint、迁移状态和 diff 检查通过；隔离库 `cyanyi_setup_verify_20261016` 已删除并复核不存在，测试Web已停止，原库保留5用户/1管理员，没有新增真实账号或Session。Docker/PostgreSQL/Redis继续运行，Web与Worker均未留存。
- 环境限制如实保留：开发 Web 曾因本机内存不足退出，改用仅监听127.0.0.1的Turbopack测试服务完成验收；10项HTTP成功后一次收尾重跑又被本机内存终止，失败日志保存在 `http-postgres-rerun-memory-failure.log`，未把该次重跑记为通过。生产模式HTTP复验的服务启动被自动审批以 `blocked by policy` 拦截，故只确认生产构建通过、开发服务联验通过。旧登录限流 Redis 连接首开短暂503，连接就绪后真实登录通过；复验脚本仅对503作有界重试，不将其标为认证成功。
- 没有请求任何模型，没有修改原账号权限、口令或业务内容；本轮不改变其他工作流待办状态。

## 最新界面修订（2026-10-15，进行中）

- 用户追加设置内普通用户模型使用日志及后台用量明细：已实现独立个人页签，共用日志表格和服务端分页，个人接口强制使用Session用户、后台保留requireAdmin；时间显示完整年月日时分秒，Token来自已持久化actualUsage，缺失显示“—”，不使用预估值。数字和费用全部左对齐，移除重复总Token单位。初轮8文件21项定向测试及最新TypeScript/ESLint通过；正在综合验证。后续恢复时浏览器控制工具不可用，Web3000也未监听，需明确区分已做浏览器检查和未完成项，不得把旧截图当最新布局证据。
- 导演助手错误卡移入对话区，包含原始错误的折叠详情；自动跟随考虑错误变化但不抢用户上翻位置。正式角色/场景/道具输入提示明确提供建议，不能直接写回正式资产；画布生成节点仍保留原审批草稿操作。9文件38项定向测试、定向ESLint和独立TypeScript通过，实际失败页面的桌面/390px证据在 `artifacts/director-assistant-ui-20261015/`。只检查现有错误，没有发送模型请求。
- 时间线4文件已紧凑化，原画幅下拉已恢复并验证contain/cover预览；窄屏和最终收尾未完成。后台固定框架/表格/分页/菜单命名按用户新要求实施中，不提前标为验收。
- Web原进程35808在复核时因约3GB V8堆耗尽退出；已于本轮用4GB堆上限在3000恢复（wrapper40184，日志 `.backups/ui-refinement-web.*.log`），`/login` HTTP200。Worker27776/39272仍存活。尚未证明内存长期稳定，不把服务重启等同于根因修复。

## 当前接手状态：按待办实施修复（2026-10-15）

- 用户已要求按 `workflow-optimization-backlog-2026-10-15.md` 修复。工作区保留原有文档改动，未自动提交；以下旧“仅整理/未修复”段落为历史，不代表本轮进度。
- A01–A07/C01–C02已修复验收：隔离Next/PostgreSQL/Worker 14项通过，4次127.0.0.1图片stub，无真实模型调用。真实浏览器核验视频候选、提示词差异、重排及实际参考版本；删除镜头后页面自身保存revision7→8，全部7节点、草稿、媒体和自定义标题保留，失效panelId全部解除。证据 `artifacts/workflow-fixes-20261015/canvas-api-verification.json`、`canvas-ui-deleted-panel-recovery.json`；源码驱动在`.backups/`。
- B01/B02/B07已完成硬约束、共源对白及普通道具分流回归。续写按本集scenes实际使用范围校验人物/地点/道具，新明确约束覆盖继承值；全剧registry不受本集人数误限。有效目标时长统一进入prompt/cache/frozenInput/校验；旧产物宽松读取，新生成严格检查。B03的起止状态与单帧边界、B04联系表已可用，但原实图左右/提袋及自然语言物理因果尚待人工审片，不能整体勾完。
- C03/B05/B06专项39项、真实HTTP/PostgreSQL/队列12项通过，真实FFmpeg成功且UsageCost为0；4个字幕入出点8帧逐一通过。contain/crop全片无隐式推进，混合音频按cue.id对应音频逐句检查阅读时长。真实浏览器桌面与390px核验保存/重载、重叠禁用和本地导出；窄屏弹窗溢出已修。证据 `artifacts/workflow-optimization-20261015/delivery/`及`ui/`。
- B08已有两场四镜八句完整编辑稿和提示词要求，未新样片艺术验收。D01已分阶段诊断，无同质量A/B；D02非法JSON真实HTTP均400、费率hash不变，原偶发500根因仍未明。详见 [修复验收](workflow-optimization-verification-2026-10-15.md)、[编辑稿](workflow-content-revision-2026-10-15.md)、[诊断](workflow-optimization-diagnostics-2026-10-15.md)。
- 最终综合检查全部通过：Vitest 241文件/1228项、独立TypeScript、全仓ESLint（0错误/13条既有Canvas警告）、生产构建含TypeScript、24项Prisma迁移状态、`git diff --check`。日志在`artifacts/workflow-optimization-20261015/`。全量测试发现旧render-spec仍期待3%隐式推进，已改为contain/crop固定取景和concat-safe参数一致性断言，6项通过后重跑全量通过。
- 浏览器临时标签已关闭；隔离UI项目、4任务/4媒体/1job、2份无人引用bytes、2临时Session、stranger与1配置已精确清理，逐项剩余0，原owner保留，私有token移除。原项目11项完整性再次通过。证据`artifacts/workflow-optimization-20261015/delivery/cleanup-verification.json`及`integrity-after-delivery.json`。
- 构建时暂停本项目Web/Worker释放内存，之后已隐藏恢复最新服务：Web3000 wrapper38624/child35808，首页及`/login`均HTTP200；Worker wrapper39272/child27776，Redis `cyanyi-media`和`cyanyi-workflow`各1个执行器实际注册。启动前后活动任务及待执行队列全0，媒体任务53/工作流18/账目22未增长。证据`artifacts/workflow-optimization-20261015/services/restoration.json`与脱敏日志。没有迁移或重置；视频/配音/口型不调用，临时零费率不启用，原实跑证据不改写；尚未提交Git。

## 明日查看入口（2026-10-15整理时的历史，后续已授权修复）

- 用户要求整理需要优化的问题，明天（2026-10-16）查看。本轮仅整理文档，没有继续实施修复、请求模型或创建提醒/自动任务。
- 先读 [工作流优化待办](workflow-optimization-backlog-2026-10-15.md)：A01–A07为7项画布功能缺陷，B为真实内容/成片问题，C为显示和本地导出，D为尚需诊断的用量/偶发500。整理时全部保持待办；后续用户授权修复，当前状态见该文件及本文顶部。
- 建议顺序为结果归属/历史回填、来源指纹/图片预览、媒体类型与同步恢复，再稳定场次/对白/动作后局部修图。保留原始验收产物，不对当前项目做无证据的数据清洗；用户编辑草稿、固定素材和已提交快照必须保留。
- Git保留此前两份文档改动并新增上述待办文件；业务代码和数据库未变。原始证据位于忽略目录，跨环境接手需保留；视频/配音/口型模型限制继续有效，临时零费率仍停用。

## 无限画布与真实工作流关联审查（2026-10-15，修复前历史）

- 用户要求沿用刚生成的数据检查关联缺陷。本轮使用 `product-ui-engineering` 审计方法，真实浏览器、只读数据库和实际代码副本交叉核查；未修改业务源码、未请求模型、未新建Session或费率。上一轮两份文档的未提交改动继续保留。
- 当前真实数据首开关联正常：项目 `f36f0caf-3f88-493f-87ed-486c4eb962a3` / 剧集 `fdba179e-fedc-4062-bfae-17c30121ac5f`，画布22节点21边，17可见+5折叠。4镜头、7实体、9已采用图片均映射；时间线4条图片引用一致。成片/工作流/纯声音设计不自动成为节点是已记录的产品边界。第二镜卡片写“引用镜头1”，实际审核预览补齐4张正式参考，顺序边未送入模型。
- 页面直接确认P2：视频节点“采用素材版本”下拉混入图片，4个节点均可由 `nodeCandidates` 复现；未点击选择。源码 `canvas-view-model.ts:176/258`、`canvas-inspector.tsx:86`，截图保留。
- 离线复现P2：普通reference边被 `canvas/generate/route.ts:237` 全部收作canvasAssetTargets；`canvas-asset-links.ts:159/185` 用当前连线给历史成功图片补挂归属且未排除已冻结/过期任务；`target-source-revision.ts:122` 将全画布revision与节点坐标纳入canvas_node来源，纯布局变化也会触发Worker过期/跳过回填。这些是已确认代码路径，当前项目无成功canvas_node任务，不能声称现有候选已被污染。
- 其他离线复现P2：未手改的自动资产图片分支不跟随正式视觉设定更新，旧伞副本实际编译2056字仍无新色板；删除第四镜后残留两个失效panelId，服务端正确400拒绝，需逐节点解绑恢复；独立图片及正式镜头图片在审核到提交之间缺少完整请求指纹校验，外部采用图变化可能静默进入新请求。任务提交后的冻结快照仍保留，不混淆两个阶段。
- P3显示问题：正式镜头反序重排后默认标题仍4/3/2/1但panelId正确；卡片把顺序/关系/实际参考统一显示为“引用”，容易误解。修复时保留用户自定义名称、主动编辑草稿、显式固定版本与服务端归属检查。
- 审查前发现比上轮收尾多1条取消视频任务 `media_task_d6acdc52-c76e-425e-be1c-f7cef3f8533b`：2026-10-15 18:52:27创建、18:54:48取消，target为第一镜storyboard_panel，request含画布字段；未启动、无provider/queue ID、无冻结/账单/输出。不能由DB归因操作者，不将它算成本轮审查调用或画布错配。
- 本轮只打开一次图片审核预览，未确认生成；未改连线/提示词/采用/正式对象。`integrity-after-audit.json` 确认仍11任务（10成功+原取消1）、22账目、9图片和采用，候选、分镜引用、2工作流及节点内容不变，仅视角正常自动保存令revision43→56。浏览器只验桌面与相关控件，删除/重排/设定变化用内存副本验证，没有做付费动态复现、窄屏或全量构建测试。
- 汇总与证据：`artifacts/live-workflow-20261015/canvas-audit/summary.md`，同目录 `data-audit.md`、`frontend-findings.md`、`reverse-link-findings.md`、对应复现JSON及截图。一次性脚本保留在忽略目录 `.backups/live-workflow-20261015/`。后续优先修结果归属/历史回填/布局指纹，再修类型、设定同步、删除收敛和图片审核校验；目前只有审查完成，7项业务缺陷保持未修复。

## 最新实跑：真实文本、生图与本地成片（2026-10-15）

- 用户要求用代码跑完整工作流，明确授权生图、禁止视频和配音模型，随后同意临时应用内零费率。接手 `main@5a6a010` 工作区干净；PostgreSQL/Redis可用，24项本地迁移已应用，库内另保留3项历史迁移。确认媒体/工作流活动任务与Redis等待队列均为空后启动Web3000和Worker，没有迁移或重置数据库。
- 新建项目 `f36f0caf-3f88-493f-87ed-486c4eb962a3`（工作流实跑验收｜雨停之前｜2026-10-15），剧集 `fdba179e-fedc-4062-bfae-17c30121ac5f`。项目发布静音模式，通过正式接口完成策划生成→采用→分镜审查→声音文本设计→资产/镜头图片生成并采用→时间线→本地渲染。故事工作流 `workflow_20789a20-a9c8-4df7-b941-5aaf81ae3f1d` 保存25项阶段/追踪产物；声音文本工作流 `workflow_475853aa-586f-4b0e-87c7-0fc75136981a` 为8句补全设计，音频素材均为空。
- 实际文本模型 `gpt-6-luna` 共13次，输入130,434、输出23,321、缓存读取0 Token；`gpt-image-2` 共9张，包括老周/阿宁、修伞铺、旧伞/钥匙和4个镜头，全部成功且明确采用。工具袋/修伞工具独立生图标记为 `skipped_by_scope`，不虚报生成成功；没有模糊失败后自动重试付费调用。
- 正式时间线4条图片轨各15秒、8条对白字幕。本地渲染任务 `media_task_4bfde9a8-76a7-4f6c-ac65-74400eb21e23` 成功，资产 `render-fdba179e-fedc-4062-bfae-17c30121ac5f-1792060811727`。下载文件为13,115,354字节，SHA-256 `24bd6495d9ceb9e188b372aa463b6069718f353691817ebc855411b39f48d91d`；实测60.04秒、1280×720、24fps、H.264。默认3% zoompan，因此不能将静帧检测比例0解释为生成了人物动作。FFmpeg使用anullsrc补静音AAC轨，容器有音轨不等于调用了配音模型；实际声音/8句字幕检测由只读报告记录。
- 最终媒体复核：完整音轨volumedetect最大/平均均-91dBFS，确认静音；8句字幕中点分别抽帧，逐句与时间线核对完整、清楚、无截断，未逐帧检查切换边界。全部台词机械均分为7.5秒（含单字“嗯。”），节奏仍有改进空间。`visual-review.json`绑定原MP4 hash，检查未改变成片；`final-verification.json`18项收尾检查全通过，余额、累计消费、冻结金额无变化，全库活动媒体/工作流为0。
- 渲染API目前仍要求选择一个已有视频渠道/模型，本轮选中 `minimax_h3_lightx2v_v5` 只用于通过现有接口校验；Worker在 `render_timeline` 分支直接执行本地FFmpeg，未进入视频provider请求，也未产生视频模型费用。应在后续产品改进中解除本地导出对视频模型选择的依赖。
- 内容验收未全部通过：2场硬要求产出4场；第2镜动态提示对白顺序颠倒、第4镜遗漏末尾2句；装袋方向和图片/动态起始状态矛盾；普通道具档案过度展开。图片视觉还有第1→2镜左右站位跳变、第2镜工具袋位置不合提示、第4镜3:2图进入16:9时间线出现黑边。分镜ready只表示允许用其验证静态样片链路，未修正这些问题，也不表示独立导演或动态生产验收通过。
- 收尾已执行：10条媒体任务（9图+1本地合成）、2条工作流全部结束，项目中无禁用模型任务/账目；22条费用账目合计应用扣费0，上游费用未知。4条临时价格通过管理员API停用，临时Session删除并从私有状态移除token；原有2项目及配置、剧集、分镜、交付物前后hash一致。保留验收项目、真实素材和账单供复查。初次配置价格时出现一次Next JSON解析500，恢复请求后成功，根因未确定；不能标成已修复业务缺陷。
- 证据位于忽略目录 `artifacts/live-workflow-20261015/`：`output.mp4`、完整产物 `review.md`、内容缺陷 `content-findings.md`、`media-inspection.json`、`billing.json`、公开进度 `execution.json`。私有驱动位于 `.backups/live-workflow-20261015/`，会话已清理，不应直接重新prepare制造新一轮调用。Web/Worker进程与日志路径在该目录的 `processes.json`；服务保持运行供用户查看。
- 本轮只改交接/清单文档，未改业务源码；验证是正式HTTP/API、真实模型、任务/素材采用、数据库快照及真实文件解码，不重跑无关全量单测/构建，也不声称浏览器像素/交互或视频/配音能力验收。建议下一步依次补创作约束校验、对白/动作统一来源、跨镜与画幅审查，再考虑动态制作。

## 创作 Agent 与百集策划修复（2026-10-15，代码与恢复链路验收）

- 用户反馈导演助手只复述配置和递审批卡，缺人物味道/爽点；并报告百集生成 `response_body/UND_ERR_SOCKET/terminated`，约238秒、约3.6 MB已接收。该日志证明响应中途断线，不证明是本机270秒超时或JSON格式错误；没有该次完整 provider 日志，不能归因到具体上游节点。
- 接手 Git 干净；PostgreSQL/Redis监听，24项迁移最新；Web/Worker未监听。未修改数据库结构、未启动消费现有任务的Worker。
- 已修改中英文协调/策划提示词及版本，创作讨论交付实质草案，生产事实仍依证据；默认协调温度0.55（显式配置保留），回复上限16000字符。用户文字要求与历史用户消息进入批准快照，助手建议不会自动进入；结构默认自动适配，中文集数可识别，长线批次不强收全剧。6文件23项定向测试通过；尚无真实模型质量结论。
- 百集可靠性已实现待集成验收：统一后台任务、5集一批大纲、精简资产名册→最多2份完整资产档案、第一集故事正文→逐场视听设计；各有效阶段写现有WorkflowArtifact，继续完成依输入/提示/配置指纹复用；最终交付物以工作流ID幂等保存。项目视觉/时长等在创建时由服务端捕获，旧任务不读后续编辑。没有新增迁移。接口/页面/数据库断线恢复联验与综合检查尚在进行。
- 原失败请求属于旧同步链路，阶段只在浏览器预览中，没有本轮新增的持久检查点；不得声称能复原未保存产物。提示词只规定创作品质，不能以字符串测试宣称达到用户样例的艺术质量。真实视频/配音生成保持禁用。
- 后续完成真实 Next/PostgreSQL/执行器/钱包联验：新增可复跑 `scripts/verify-story-package-recovery.ts`（`pnpm exec tsx --env-file=.env.local scripts/verify-story-package-recovery.ts --run`，需Web3000且不要同时启动通用Worker消费测试任务）。本地SSE第4次响应正文强制断线，3个有效阶段落库，任务失败且没有不完整交付物；HTTP“继续完成”后复用3阶段，100集、第一集及视听设计保存为待审draft。总33次本地请求、32次成功，测试余额实扣0.32，无重复阶段扣费，冻结归零；最终保存幂等无新增版本。越权404、活动提交去重、项目编辑不影响冻结画风/时长均通过。随机用户/项目/渠道/价格/队列jobs已精确清理，原有交付物和计费表hash一致，无真实模型请求。
- 单测补齐：接口202与权限状态、服务端替换伪造项目快照、最终保存失败后的全阶段复用、输入变更失效及明确重跑不复用、冻结正文对白不被设计阶段改写。消除了单场/单类资产提示词与旧“完整返回”的冲突。首轮226文件1117项及生产构建通过；最终补测后回归进行中。
- 浏览器通过原项目只读入口检查：默认自动适配，长线阶段式可选，键盘End将集数设到100后取消，没有带入对话或修改项目。未做新生产任务的浏览器端到端、窄屏/英文/全部键盘路径或真实文本模型艺术质量验收。Web3000已启动；确认PostgreSQL/Redis及媒体/工作流活动数与等待队列均为0后恢复 `pnpm worker`，不为验证触发真实视频/配音请求。
- 最终补测含资产最多2对象/名称严格一致、前面改100集而最后仅确认生成不回退旧20集。全量227文件1124项通过；最终生产构建含TypeScript通过，全仓lint0错误/14条既有Canvas警告，diff检查通过。构建时只暂停本轮Web，随后恢复3000（exec session 59636，服务PID5632）；Worker（61238，PID6544）保持运行。未登录 `/projects` 返回正常307登录重定向。临时浏览器标签关闭，用户原有项目/设定未改变。尚未提交Git，不自动替用户重新生成旧百集任务；真实文本创作质量仍未验收。

## 常规模型计价重设计（2026-10-15，已验收）

- 用户要求重设计现有另类计价，授权实现常规输入/输出/缓存 Token、图片张数与视频时长计价。新旧费率不能机械换算，不改历史账单和已有冻结快照。
- 接手时 Git 工作区干净，24 项迁移 up to date，PostgreSQL/Redis/Next 3000 均在监听。本轮采用现有 ModelPrice 单位字符串及冻结 JSON，无需新数据库结构。
- 已完成整套原子保存、真实 Token 计量与结算、单模型价格编辑和费用明细。文本 Token 三项必填（可选写入），固定按次互斥；媒体按单一张数/时长/百万字符方案。provider/model/capability 继续共用价格，不扩大为渠道独立定价。旧字符叠加方案仅兼容执行，必须显式重配，历史账单和冻结快照保留。
- 后端对 OpenAI Chat/Responses、DeepSeek 缓存字段和 AI SDK V4 用量归一化；输入减缓存、输出含推理总量，不重复累加。请求前仅估计预留，完成后实量计费，最终总额取 6 位小数。缺合法用量则释放冻结报 502；实际余额不足保留成功标志/真实用量，充值后对账。某一欠费记录不会阻止其他冻结对账；流结算失败明确终止而不悬挂。
- 自动验证：定向 10 文件/59 项和全量 225 文件/1111 项通过；全仓 ESLint 0 错误/14 条既有 Canvas 警告。24 项 Prisma migration up to date，无新迁移。`scripts/verify-model-token-billing.ts --run --http` 的 10 组真实 Next/PostgreSQL 联验通过，覆盖 admin 前置权限、整组保存/停用、旧冻结、缓存写入、改价快照、并发/幂等、缺用量/失败释放、模拟钱包写故障后恢复、余额不足后充值恢复、无效方案拦截及真实适配器到钱包。1 次本地 HTTP stub 的 ¥2.44 只扣随机测试账户；fixture 清理后原有计费表完整 hash 相同。日志里的序列化冲突已被正常重试，钱包行缺失是主动故障注入。
- 浏览器：暗色桌面、390×844 窄屏、浅色桌面检查三项输入、空值错误、明确 0 免费、试算、关闭确认取消保留草稿、互斥模式、保存刷新及整组停用。弹窗 358px 且 scrollWidth=358，内容独立滚动/底部动作可达；截图 `.backups/model-pricing-verified.png` 仅演示临时费率，不是建议模型价格。临时用户/渠道/费率已清理，原登录未改，原主题与视口已恢复；未声称英文、完整键盘/触屏或真实 provider 验收。
- 最终生产构建、显式 4GB heap TypeScript、全量 225 文件/1111 项测试、全仓 ESLint（0 错误/14 条既有警告）、diff 检查均通过。开发生成的 `.next/dev/types` 曾残留重复内容导致语法错误，暂停 dev 后移到 `.backups/pricing-stale-dev-types-20261015` 并由 Next 重建；无业务类型检查豁免。Next dev 已恢复监听 3001，最终 10 组真实 HTTP/PostgreSQL 联验再次通过并清理随机数据，无真实付费模型调用；未启动 Worker，不消费视频/配音任务。README 已同步新方案及部署兼容规则。改动尚未提交，后续按用户要求操作，不自动改实际模型售价。

## 导演方法融入生产链路（2026-10-15，代码与隔离链路验收完成）

- 用户授权首帧空间审计、最终提示词表演精简、成片抽帧诊断。沿用队列、权限、计费、全局 Agent 和声音 mode；不恢复已删除的配置管理功能。
- 初始工作区干净，HEAD 5c619c4；本轮改动未提交。最初 PostgreSQL/Redis/Web 未启动，随后用户启动数据库及 Redis，已连通。原项目库保持未修改。
- 真实视频/配音生成保持禁用。自动测试的 HTTP stub 和本地合成视频仅用于链路验证，不属于真实模型产物。
- 首帧审计及表演精简已实现并通过阶段测试（9 文件/37 项）：实际图片经项目素材归属查询后进入结构化请求；Agent 覆盖后的有效模型在付费调用前检查视觉能力；没有图片时不伪造审计，首尾帧缺失直接拒绝。空间审计可随设计显式保存；声音锁保留原台词。
- workflow store 为设计/诊断步骤生成服务端镜头上下文快照，替换任何通用工作流 API 传来的同名字段；重试复核访问权限但不读取新采用版本。成片诊断与页面入口已接入并完成隔离链路验收，不自动重生成或采用。
- 用户启动 PostgreSQL/Redis 后检查：Redis PONG。原库不是最新迁移状态（缺 7 项，另有 3 项仓库没有的历史迁移）；不重置、不修改迁移历史、不更新原库。新建专用隔离测试库 `cyanyi_director_verify_20261015` 进行后续联验；本地 Prisma Client 已按当前 schema 重新生成。
- 最终证据：完整 Vitest 224 文件/1099 项、TypeScript、生产构建、diff 检查通过；全仓 lint 0 错误/14 条既有 Canvas 警告，配置补忽略 Git 已忽略的本机生成目录 docs/benchmarks。真实 HTTP/PostgreSQL/执行器/钱包联验通过：2 次本地视觉 stub 请求测试余额实扣 0.02；浏览器另完成一次本地 stub 诊断。stub 不是模型质量证据，未请求真实视频或配音模型。
- 浏览器检查暗色桌面和 390×844 窄屏：审计来源、诊断帧时间与限制、pending、显式建议加入草稿、关闭确认/取消保留、方向键加 Enter 切换页签；窄屏弹窗宽度与 scrollWidth 均 358，无弹窗横向溢出，底部操作可达。未检查浅色/英文/完整键盘路径或真实 provider 视觉质量。
- 最终用户插入小改动并要求结束：任务中心单步继续使用 RotateCcw，整条工作流重试改用 ListRestart，保留原提示和行为。生产构建在该纯图标改动之前通过，改后补定向 ESLint/类型检查。
- 隔离 Next 3001 和本地 stub 18881 已停止，测试标签关闭、viewport 已恢复；未启动正式 Web/Worker。专用测试库及 Redis DB15 的本轮测试 jobs 暂留，未 FLUSHDB 或删除用户数据。复验脚本位于 Git 忽略的 .backups；正式使用前需安全对齐原库迁移历史，禁止直接 reset。后续清理只能精确处理本轮测试数据。

## 无限画布同步与切集导航（2026-10-15）

- 用户要求核查工作流/画布关联和共用资产，随后要求在画布顶栏红框位置增加切集。已完成两个功能；开发服务保持运行，保留所有既有未提交改动。
- 真实数据结论：项目 `b020200f-5da8-41af-94b2-33973d81c977` 已存第 1–4 集画布，各 6 个镜头均关联，无缺失镜头；现有媒体为 4 份，角色/场景/道具节点及继承分支使用相同 MediaAsset ID。用户首张截图的“城南屠户院”“临渊城雨夜街巷”有完整视觉设定，但没有 LocationImage、关联媒体或场景图片任务，因此没有实际图片可显示。本轮没有替用户发送图片/视频/配音请求。
- 修复：`canvasAssetSource` 按唯一实体父节点兼容旧随机 ID 生产图片分支；画布预览、候选、基准采用入口都传入完整文档。自身结果与显式版本优先，任务进度/失败跟随共用候选，空图状态区分完整/不完整设定。服务端参考解析验证用户/项目归属，冻结当前真实资产 ID；不会修改旧请求。画布生成到共用候选的现有回填经过真实数据库验收，重复同步幂等且不自动改变已采用基准。
- 刷新：CanvasWorkspace 跟踪所有工作流的步骤/终态及媒体任务变化，强制读取所有资产分页与角色/场景/道具、分镜。request-cache 强制读取不复用旧在途请求，旧响应不得覆盖新缓存。自动整集布局补充新增镜头/资产，迁移旧视频分支正式镜头关联，保留本地编辑及自由布局；其他镜头视频的参考边不被重绑定。
- 导航：CanvasEpisodeSwitcher 使用项目 Select/Button，包含上一集、显示集数/名称的下拉和下一集；首尾/保存/生成期间禁用，窄屏独立一行。WorkspacePage 复用画布离开保存保护：保存完成才切集，失败留在当前集；保留 view=canvas 和阶段，清除 panel/task/run，并按 episode key 重新载入该集文档。
- 证据：`.backups/inspect-canvas-assets.mts` 与 `.backups/audit-canvas-links.mts` 为只读实际数据核查；`.backups/verify-canvas-shared-assets.mts` 完成 16 项真实 HTTP/PostgreSQL 验证，覆盖正式资产→画布、候选切换/冻结引用、角色/场景/道具参考、跨用户读写拒绝、旧画布保存/读取、画布→共用候选、幂等、分镜更新和已有项目内容不变。只使用隔离的临时元数据，不访问 provider，不把测试记录当真实产物；用户/Session/项目/任务/媒体均已清理。
- 完整 Vitest 218 文件/1079 项通过；本轮定向 6 文件/43 项（含导航/状态 SSR）通过，TypeScript、改动文件 ESLint 和 diff 检查通过。修改文件范围存在 10 条此前已知的 Canvas Hook 警告，无新 lint 错误。24 项迁移 up to date；Web PID 4464，原 Worker 28692/28304 保持运行，活动媒体/工作流和待结算文本冻结均为 0；用户现有 7 条费用记录保留。本轮未进行生产构建和浏览器像素/触屏/键盘实测，不声称全部视觉验收完成。
- 后续边界：画布是制作对象/媒体图，执行记录仍在任务中心；原著分块、导演对话、混音/成片交付不是自动画布卡片。音视频可从项目共用素材库添加，独立试验节点只有绑定/采用后才进入正式制作。不跨项目自动共用资产。

## 通知和设置提示 UI 更新（2026-10-14）

- 通知使用项目 Popover/Tabs/Switch 和不透明 `--canvas` 背景，分离通知/设置，限制视口尺寸并保留独立滚动。用户反馈首版条目过松后，已改为两行紧凑条目：24px 图标、8px 纵向内边距、标题与时间同行、单行描述、未读点。历史工作流正文在显示层本地化，不改写数据库通知。
- 设置与制作配置中的 5 处原生确认替换为共用异步 AlertDialog：关闭、切换菜单、重新加载、声音范围切换、采用服务器草稿。`confirmConfigurationDiscard` 统一保存中禁止离开、无修改直接离开、有修改显式确认；取消不改变编辑，确认才执行原操作。范围事件的值在 await 前读取，避免异步事件失效。浏览器刷新/关闭页签仍保留原 `beforeunload` 保护。
- 验证：通知/通知 API、管理编辑器、共享 Tabs、配置确认、弹框 SSR 共 7 文件/32 项通过；TypeScript、改动文件 ESLint、`git diff --check` 通过。未重跑全量或生产构建，没有数据库/模型操作；Web PID 4464 保持监听。视觉证据包括用户提供的首版截图和紧凑需求，本轮未做最终浏览器像素、主题切换或键盘/触屏实测，不以 SSR 替代这些结论。


## 项目整理接手补记（2026-10-14）

- README 已同步当前功能、设置范围、实际扣费和运行步骤。资产生成/M5/M6 说明合并到 `docs/media-integration.md`；审批说明并入 `docs/adding-tools.md`，原 4 份文档删除并更新链接。历史路线图、未完成改编计划、当前清单和验收证据保留。
- 5 个未引用的 Next.js 默认 SVG、7 个空目录、1 个未使用空日志已清理；保留在用服务日志、真实项目媒体、数据库迁移和迁移前备份。
- 独立试验 `examples/voxcpm-python-test/` 已移出仓库至 `D:/Desktop/Code/VoxCPM-Experiment`。递归删除曾被自动审批拒绝（blocked by policy），因此采用保留全部内容的安全移动；移动前后文件数 59,560、总字节 6,765,193,336 一致。历史试用说明不再代表当前项目内路径。
- 本轮为文件和说明整理，无数据库写入或模型调用，无需重复业务回归或重启服务。验证仅记录本轮文件、文档引用和差异核对，不把上一轮测试当作本轮重跑结果。
- 静态核对：1,045 个文件中无空目录，仅保留在用的 `.backups/unified-billing-restored-worker.log` 空日志；10 份 Markdown、15 个本地链接均有效，删除路径无使用引用。ESLint 配置语法与 `git diff --check` 通过。Web 监听 PID 4464；Worker 原进程 28692/28304 保留。


更新时间：2026-10-14（Asia/Shanghai）。完整范围见 `production-configuration-workflow-plan.md`。用户要求每完成一个功能都更新清单和本文件，便于更换环境后 AI 接手。

## 统一实际钱包扣费（2026-10-14，替代此前仅写估算的实现）

- [x] 文本生产、工作台 Agent、Agent 试运行、普通 AI SDK 对话与对话中的图片/视频工具均接入请求前预留、响应后实际余额结算。工作流通过 AsyncLocalStorage 保留用户、项目、剧集和 attempt 归属；每次真实纠错/检索请求分别收费，缓存复用、已保存产物的交付重试不重复收费。未配置价格或余额不足时阻止外部调用，零单价允许调用并记录零金额。
- [x] 统一使用服务端供应商＋模型＋能力的有效价格与 Decimal 计算；支持按次、图片、秒、分钟、字符、千字符。千字符按每次请求输入（系统提示词、用户内容和上下文）向上取整；Unicode 字符计数。图片按返回张数、时间类媒体按 FFmpeg 测量的返回产物时长结算；分钟按秒/60，不再取整成至少一分钟。预留时固定单价快照；结算原子写余额、累计消费、流水和 UsageCost，Serializable 冲突重试且幂等。
- [x] 删除 Agent 试运行的独立估算记账；返回已扣款收据，并汇总检索/纠错的所有收据。文本已返回但结构校验失败仍收费；非成功 HTTP、流错误、取消/未完成的文本响应释放冻结。媒体已生成但后续下载/校验/保存失败仍结算生成费用，已存输出保留，恢复交付不调用模型、不再次收费。未知产物时长的请求按余额及媒体预算的可用上限预留，测量后仅扣实际费用、释放余量；超过预留且余量不足会阻止交付，补充余额后可用检查点继续。
- [x] 价格能力、计费方式和用量显示中文；服务端校验能力与单位组合。账单支持无项目的独立对话与小数分钟；模型统计包含对话/Agent 和工作流费用，并按实际被计费的渠道/模型归类。旧估算与已有账单保留，不编造输入字符数，不补扣历史余额。
- 数据库迁移 `20261014150000_unified_model_billing` 已部署：UsageCost.projectId 可空、quantity 为 Decimal(18,6)。迁移前 6 条账单的金额、用量、来源和项目经真实 PostgreSQL 比对均保留。当前 24 项迁移 up to date，未重置数据库。
- 实际扣费联合验收：`.backups/verify-unified-billing.mts` 的 22 项验证通过，覆盖真实 Next Agent/Chat/费用分页 API、PostgreSQL 钱包、HTTP stub、成功/503/200 流错误/结构纠错失败、价格快照、并发、重复结算、权限、余额不足、无价格、零价格、过期冻结、成功响应后结算中断的持久化标记与对账恢复、真实工作流运行及完成复用、图片数量、视频秒数、合成 WAV 时长、小数分钟、流水和余额总和。11 次本地 HTTP stub 请求、18 条临时费用记录、临时余额实扣 4.96；所有临时用户/项目/渠道/价格/账单清理。stub 和合成音频不是模型产物；没有调用真实视频或配音模型。
- [x] 最终验收：完整 Vitest 212 文件/1033 项通过；钱包/LLM/定价/统计/重试专项 11 文件/60 项通过；TypeScript 和最终生产构建通过；全仓 lint 0 错误、14 条既有 Canvas 警告；24 项迁移 up to date；`git diff --check` 通过。Next dev 恢复，`/projects` 返回登录重定向 HTTP 307；`pnpm worker` 的媒体和工作流消费者已恢复，启动后无错误。恢复前后均核对媒体/工作流活动任务与未结算文本冻结为 0，账单总数仍为原有 6 条。未调用真实视频或配音模型。页面像素级视觉验收未进行，不以代码测试替代。


## 最新进展：工作台 Agent 协作可追溯性补强（2026-10-14）

- 执行 Trace 的 prompt span 现展示生产 Agent 友好名称、模型与可访问渠道名（无可访问名称时保留渠道 ID）、提示词版本和配置来源作用域/版本；诊断 JSON 仍保留作详细排查。Agent 标签复用全局 Agent 展示名称目录。
- `artifact_committed` 事件只从服务端事件 payload 白名单提取 `artifactType` 与 `refId`，前端显示友好产物类型、关联对象 ID，并统计含产物类型的已保存事件数。不会把事件中的任意 payload 传到客户端。
- 新增 view model 本地化和 Trace store 隔离测试，分别验证生产 Agent 标签、配置来源格式、产物名和事件 payload 不泄漏；不创建模型产物，也不发出媒体请求。
- 验收：Trace 定向 2 文件/18 项通过；完整 Vitest 204 文件/1003 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；`pnpm lint` 0 错误、14 条已有 Canvas 警告；`pnpm build` 通过；Prisma 23 项 migration status up to date；`git diff --check` 通过。构建期间仅暂停/恢复 Next dev，worker 未停止；恢复后 `/projects` 返回登录重定向 HTTP 307。数据库未变更或重置。
- 浏览器像素级视检未执行；使用现有项目组件与主题样式，并由代码/自动化验证响应式详情结构，不声称人工视觉验收。视频和配音模型未调用。
- C11 现已完成真实文本 provider 试运行和费用台账核验；视频/配音模型仍禁止调用。后续按清单中的其他未完成项推进，不以 stub 验收替代真实模型证据。

## 最新完成：C11 真实文本 Agent 试运行与费用台账（2026-10-14）

- 数据库费率 `custom / deepseek-v4-flash / text / request / ¥0.004` 与已选渠道 `providerKey=custom` 一致；只核验渠道密钥已配置，未读取或输出密钥内容。项目、剧集、镜头及渠道归属核对一致。
- 通过本地 Next 的正式 Agent 试运行 API 发起两次真实 DeepSeek 文本调用。首次内容未通过 `studioWorkflowAgentSchema`，但 provider 报告用量后仍按固定请求费 ¥0.004 记账；重试 HTTP 200、schema 通过、0 次纠错、24,335 输入 / 299 输出 / 24,634 总 token，`executed=false`、`proposedOperation=null`。成功调用的 `UsageCost` ID 与响应一致，金额 ¥0.004、数量 1、单位 `request`；两次请求合计估算 ¥0.008。
- 失败尝试暴露固定按次价格在存在 token usage 时被错误记录为 token 数量的问题。已改为 request 数量 1，并拒绝把按次与按 token 价格混在一个不可解释的总行；新增测试覆盖成功、失败和不支持组合。将本轮测试创建的失败费用行更正为数量 1/`request`。
- 临时 API session 已删除，Agent draft 仅在试运行请求中叠加，未持久化设置；没有创建操作/媒体任务，没有视频或配音模型调用，无数据库迁移或重置。
- 定向 Vitest 1 文件/6 项、全量 Vitest 204 文件/1004 项、TypeScript、全仓 ESLint（0 错误/14 条既有 Canvas warnings）、23 项 Prisma migration status 与 `git diff --check` 通过；真实 API、真实 provider、schema 和 PostgreSQL 费用台账链路验收完成。C11 已勾选。
- 后续补齐价格管理易用性：表格增加可访问的编辑按钮，表单载入已有模型/能力/计费单位/单价，编辑中锁定计费键以确保 PUT upsert 更新原记录；取消和保存成功后退出编辑态。API 原有管理员权限保持不变，不新增迁移。定向 1 文件/3 项、TypeScript、修改文件 ESLint 通过。

## C11 真实文本试运行续验（2026-10-14，较早记录）

- 凭据状态已更新：对现有用户可访问渠道只检查密钥是否存在，没有打印密钥。选择现有项目的已有剧集/镜头，经本地真实 `/api/projects/[projectId]/agent-test-run` API 发起一次 `deepseek-v4-flash` 文本请求。响应 HTTP 200，`executed:false`、`proposedOperation:null`，`studioWorkflowAgentSchema` 通过，0 次纠错，24,352 输入 / 725 输出 / 25,077 总 token，返回 output hash。配置来自已有用户发布版本并仅在该请求叠加临时 test draft。
- 当时的费用查找返回 `price_unavailable`；此状态发生在后续配置 ¥0.004/次费率之前。另一个已配文本模型的 `1k_character` 价格单位不受试运行估算器支持，因此未借用其费率。
- 对 `gpt-6-luna` 的一次真实试运行返回非 JSON 文本，应用以 `STRUCTURED_JSON_INVALID` 拒绝且没有执行操作。失败请求未提供可用 token 用量/应用台账；上游是否收取费用未知。此风险需纳入成本证据，不将失败伪装为成功。
- 当时两次试运行均未执行工具或生成操作。临时 API session 已删除，未保存草稿配置；无视频/配音模型调用，无数据库迁移或重置。后续完成结果见下方。
- 为弥补失败响应无法审计用量的问题，`requestOpenAiStructured` 现在把 JSON/schema 校验失败的模型、渠道、prompt/config 版本、token 汇总、修正次数和失败输出 hash 附在 `StructuredOutputError` 上；试运行 API 用白名单转成失败摘要，并在可计价时通过同一 `UsageCost` 逻辑尝试落账。原始失败输出不会返回浏览器。界面中英文显示失败 schema、token、费率状态、配置来源和 hash。
- 验证：OpenAI 结构化失败 Trace、试运行路由成本记录调用及失败摘要不泄漏原始文本、组件 SSR 中英文/失败布局定向 4 文件/32 项通过；完整 Vitest 204 文件/1003 项通过，TypeScript、改动文件 ESLint、全仓 lint（0 错误/14 条既有 Canvas warning）、生产构建、23 项 Prisma migration status 和 `git diff --check` 通过。dev 已恢复、worker 存活，数据库未改价/迁移；未再发起模型请求。
- 当时 C11 尚未完成费用记录验收；该段为配置价格前的历史记录。

## 当前状态

### 废弃配置彻底清理（2026-10-14，当前状态）

- 用户明确进一步要求“彻底删”，已按此删除配置 presets/batch API 与对应实现、组件、废弃测试，配乐对话草稿、编排编辑器与动态策略应用/发布校验。共用冲突和差异工具迁入 `diff.ts`，保留 Agent/mode 冲突与旧任务结果比较；实际重新生成接口迁到 `/api/execution/regenerate`，不删除执行器、队列、重试、检查点与产物历史。
- 设置 API 只允许必填 `section` 的 save/publish，Agent 只能用户全局范围，声音仅 mode；不再有 restore/reset/applyPreset、note、通用写入。GET/PUT 的 effective/inherited 只包含 Agent、mode 和来源，没有 workflow 策略、声音明细、history 或 soundContext。Agent 试运行草稿只接受 Agent；单次请求覆盖由 `z.never` 显式拒绝，服务端/客户端 override 参数链已移除。
- `resolveProductionConfiguration` 对旧持久化内容只提取全局 Agent 与声音 mode，不解析废弃策略，畸形旧 workflow/作用域 Agent/声音细节也不能影响新任务。旧执行快照仍由完整历史 schema 解码；继续完成和恢复读取各自固定输入，不读取已删除管理字段。
- Prisma 第 23 项迁移已部署，清理现有 8 条配置的废弃字段，删除 2 条预设所在的配置预设表与配置 history 列。迁移前备份在忽略目录 `.backups/retired-management-before-migration.json`。`.backups/verify-retired-management-migration.mjs` 核对保留 Agent/mode 值和物理表/列删除，并验证 4 个媒体任务、38 个运行、38 个步骤及 38 个尝试的冻结输入 hash 原样，共 118 条。无数据库重置、无模型调用。
- 最新全量 Vitest 203 文件/998 项、TypeScript、lint（0 错误/14 条既有 Canvas 警告）、生产构建、23 项 migration status 与 diff 检查通过。对应旧预设/批量/对话设置/编排管理测试随功能撤除，新保留配置与边界回归已替换；第一次全量的旧编排策略 2 项断言已改为实际执行图/固定快照回归，并在第二次全量通过。另配置/API/执行图定向 7 文件/44 项、最新 Tabs/管理 UI 2 文件/6 项通过。
- `.backups/verify-retained-management.mjs` 真实 HTTP/PostgreSQL 9 项通过，涵盖简化响应、全局 Agent 草稿/发布/刷新、废弃字段忽略、声音 mode 保存/发布/继承、非法旧操作拒绝、旧 API 404、实际重新生成 API 的授权、revision CAS 和跨用户范围拒绝、历史快照解码和无任务创建。随机用户/项目/配置已清理并复查；未调用任何模型，未创建媒体或工作流任务。
- Next/worker 在迁移前无 running/queued 任务时关闭，构建后已恢复。最后补充横向 line 标签选中标记位置，Tabs 回归和最终生产构建通过；Next 已自动再次恢复，3000 监听 PID 20612，worker CLI PID 34760 / 执行 PID 7456；媒体/工作流 running/queued 均为 0。匿名 `/projects` 探测经登录重定向最终 HTTP 200，已登录工作台请求为 200。再次核对迁移后的 Agent/mode 保留值、预设表/history 列删除及 118 条冻结输入 hash，均通过。截图中的空白/加宽修复继续保留；浏览器实际视检限制与 C11 凭据缺失保持历史记录，不以本轮清理测试伪称模型验证。
- 开发日志另有 BullMQ 可选 `@valkey/valkey-glide` 未安装警告；当前项目使用 ioredis，页面/API 返回正常，worker 存活，生产构建通过。此警告未在本轮扩大依赖变更处理。

### UI 精简与设置重构初次记录（2026-10-14，后端保留策略已由上方清理替代）

- 用户最新要求覆盖原制作配置 UI 规划：仅保留 Agent 全局管理与声音三种制作方式，设置采用左侧菜单/右侧内容。声音明细、工作流、历史/版本、预设、批量管理入口已撤除；单个/批量视频生成不再提供“仅本次生成设置”，继续显示最终配置、提示词、参数与 hash 预览。
- 用户追问后明确：废弃配置后端尚未彻底删除。preset/batch API、restore/reset 与无 section 的通用写入路径、workflow/request/声音明细配置和解析仍存在，隐藏发布值仍可能作用于新任务。当前完成的是页面入口删除及分项保存/发布隔离；后续彻底清理需停用废弃配置写入和新任务读取，区分配置编排管理与实际工作流执行，并保留旧任务冻结快照。
- Agent 编辑区分职责规则、提示词、模型权限；左侧可搜索紧凑列表，不再重复长职责说明，列表和内容分别滚动，窄屏使用 Agent 下拉。声音仅显示三种 Radio 制作方式。复用项目 UI、主题色和未保存/冲突保护。
- 新增 `management.ts` 与 API `section`：Agent 限全局范围且仅 Agent 域；声音仅 mode；保存基于原草稿，发布基于原已发布值合并，不顺带发布其他隐藏草稿，包括同 sound 域的其他字段。执行只采用全局 Agent，遗留 scoped Agent 数据保留而不遮盖全局值；声音继承和旧任务快照保持。
- 真实 HTTP/PostgreSQL `.backups/verify-agent-management.mjs` 8 项通过：分项发布隔离、遗留 scoped Agent、声音字段保留与恢复 mode、revision CAS、跨域/非法字段拒绝、跨用户权限、未创建媒体/工作流任务。随机临时用户和项目已清理并检查无残留，无模型调用、无新迁移。
- 最新截图的巨大标签空白由共享 Tabs 的祖先组选择器串扰引起。已改为组件自身 `data-orientation` 与局部 variant 上下文，Root 正式传入 orientation；Agent 标签保持横向，外层设置菜单竖向，避免布局及键盘方向不一致。弹框从最大 1280px 加宽到 1440px，窄屏保留边距。
- 新增 Tabs SSR 回归（嵌套方向、variant、禁用与调用方布局覆盖）及管理 UI 测试：2 文件/6 项通过。最新全量 Vitest 206 文件/1030 项、TypeScript、lint（0 错误/14 条既有 Canvas 警告）、生产构建与差异检查通过。Prisma 22 项 migration up to date；接手时 Next/worker 均未运行，媒体/工作流 running/queued 均为 0。构建后启动 Next（3000 监听 PID 30892）与 worker（CLI PID 26232/执行 PID 19528），HTTP/API 正在复查。
- 浏览器此前因认证/页面 URL 安全策略无法访问，已停止 UI 自动化，不绕过限制；本轮不宣称像素级浏览器视检。C11 真实文本试运行仍缺渠道凭据，保持未勾选；不调用视频或配音模型。


### 最新接手状态（2026-10-14）

- F01–F14 已在计划中勾选。F13 增加任务/运行深链接焦点、恢复 `settings` 标签与 `configScope`，以服务端配置草稿恢复已保存编辑，并按会话用户校验页面项目 API 与直接读写 API。未保存修改仍由对话框确认/刷新保护把关。
- F14 按用户最新验收方式通过代码审查和 SSR 自动 UI 测试，覆盖试运行表单中英文、响应式网格、主题语义色、原生键盘控件、长请求滚动、费用估算与台账 ID；费用统计/通知 UI 及制作配置的 UI 结构也经源码复核。完整验证：定向 1 文件/4 项；全量 Vitest 203 文件/1,013 项；TypeScript；全仓 lint 0 错误/14 条既有 Canvas 警告；生产构建；Prisma 22 项迁移 up to date；`git diff --check`；构建后 `localhost:3000` HTTP 200。该代码验收不等同像素级浏览器视检。
- 保留全部未提交改动。C11 临时 PostgreSQL/API 验收 `.backups/verify-c11-http-postgres-mock.mjs` 已通过：本地 provider stub 返回后，Next 试运行 API 完成 schema 校验、token trace 和费用台账落库；同一临时项目经真实 `processWorkflowJob` 跑通 `story-to-script`，完成 step attempt 并持久化 7 个工件，fixture 清理后逐项确认无数据库残留。所有 provider 响应是明确标记的 stub，不是模型产物。
- C11 的真实模型证据仍缺：项目可访问范围内 4 个已选文本模型无有效凭据，AI Gateway 也未配置，试运行会在 provider 建连前拒绝；不声称真实模型请求通过。待有凭据再完成真实文本输出、token 和费用验收。视频/配音模型持续禁用。

### 最新进度补记（2026-10-14）

- 全量复验已包含 F13 与范围深链接改动：`pnpm test` 199 文件/1,000 项通过；TypeScript、全仓 lint（0 错误/14 条既有 Canvas 警告）、`pnpm build`、Prisma 22 项 migration status、`git diff --check` 通过。构建后 Next dev 已恢复，localhost:3000 HTTP 200。
- F14 最初的浏览器视检受本地页面访问策略限制；之后按用户“代码测试验收”的明确要求，新增试运行结果区 SSR/UI 自动测试并复核统计、通知、深链接及制作配置的 UI 结构。F14 现按代码验收通过，不声称浏览器像素/主观视觉实测。
- 后续只剩 C11 的真实文本试运行凭据条件；若没有可用渠道或可信费用信息，保留未完成，不伪造输出或费用。视频和配音模型保持禁用。

### 最新接手与外部验收阻塞（2026-10-13）

- 已重读 AGENTS/计划/交接并保留全部未提交改动；19 项数据库迁移 up to date，Next dev 启动器 PID 13544、3000 监听 PID 31524，当前无本项目后台 worker。
- 验收前已提醒更换 Codex 使用模型。真实 TTS 请求发送到百炼 `qwen-audio-3.0-tts-plus`，确认配置确实替换原台词；返回 `AllocationQuota.FreeTierOnly`，免费额度耗尽且启用仅免费额度。任务已失败/结算，无音频输出，不替用户开通付费。保留验收项目 `29d580d3-9739-46b4-9666-73d77ae01833` 与任务 `media_task_5bb98891-ea13-49e3-af6c-b1b871732067`。
- `.backups/verify-real-stage-one-audio.mjs` 使用真实创建/预留/入队路径；未启动 worker，只移除此验收任务自己的队列 job 后调用同一执行和结算函数，未处理其他队列任务。`.backups/verify-real-stage-one-video.mjs` 缺可用项目参考图，创建项目之前停止，未请求视频模型。
- 最近全量 158 文件/810 测试、类型通过、lint 0 错误/14 条既有 Canvas 警告发生在最后完整请求指纹/角色失效增量之前；最新代码需要重新终检与构建。请求指纹覆盖模型、提示词、参数、配置、图/音频 storageKey，要求提交校验发生于任务写入之前。
- 继续修复本次显式覆盖引起的间接失效误判、剧本来源变更保护，补后期服务级验证。浏览器安全策略限制不绕过，不能将代码实现或 fixture 验证写成完整页面/模型验收。

### 本轮续做与完整技术验收（2026-10-13）

- 已实现并测试请求覆盖之后再派生台词/角色的精准失效比较；声音无关的 speaker profile 更新不污染对应台词资产。
- 新媒体镜头任务保存来源剧本/分镜指纹；生成完成时再次核对，期间来源变化则保留历史结果、标记 `storyboard_source_changed` 且不自动替换所选素材。新增 `storyboard-source-revision.test.ts`。
- 发现并修复 AutoDL 分辨率映射校验缺陷：适配后的方向字符串与工作流允许的基础分辨率正确比对。`video-production-capabilities.test.ts` 覆盖横屏/竖屏/方形。
- 真实 MiniMax AutoDL 原生声音验收成功：项目 `849d4b44-b8bd-42ad-a6d9-6f82c488c8ce`，任务 `media_task_97d9151f-1e37-41d7-ab51-eece9fd5bcba`。真实模型输出经 FFmpeg 验证 5.17 秒、音轨存在、音轨 5.12 秒、对白覆盖 `not_checked`。该渠道声音类型/精确台词控制属于提示词约束，不能保证。
- 真实 TTS 请求未通过：百炼 Qwen TTS 返回免费额度耗尽且账号限制仅免费层，没有输出；保留项目 `29d580d3-9739-46b4-9666-73d77ae01833` 与任务 `media_task_5bb98891-ea13-49e3-af6c-b1b871732067`。不替用户更改付费设置。请用户检查或充值/调整供应商额度后，重新进行真实 TTS 验收。
- `.backups/verify-stage-one.mjs` 本轮重新完成 14 项 HTTP/PostgreSQL 验证，真实权限/持久化与执行快照路径通过，fixture 未入队。全量 159 文件/815 测试通过；`pnpm build` 成功并包含 TypeScript 检查；`pnpm lint` 0 error、14 条 Canvas warning；`git diff --check` 通过。
- 已在生产构建后恢复 `pnpm dev`，delivery 工作台 `http://localhost:3000/projects/7f2a4629-be37-4ae8-b849-ca53b2341edb?stage=delivery` HTTP 200。数据库 19 项迁移 up to date；没有启动本项目 worker。
- 页面视觉验收仍未完成：此前用户反馈布局问题但未描述位置，本轮已请其提供具体区域或截图。主题/键盘操作、新增配置区/生成覆盖区的实际桌面与窄屏检查仍待用户交互。浏览器本地访问拒绝限制未通过其他路径绕过。按计划的“实际页面操作”完成标准，A/B/G07 未因自动化、HTTP 或真实视频检查而提前勾选。
- 继续顺序：处理用户反馈的实际布局；等供应商额度允许后重新发送 TTS；补后期音轨/字幕的端到端服务验证。每项验证完成再按清单更新勾选。验收前提醒更换 Codex 使用模型。

### 制作配置 UI 修订（2026-10-13，等待人工页面复验）

- 用户明确反馈制作配置整体布局不合理且不好用。已调整 [panel.tsx](../features/production-configuration/panel.tsx)：保存/发布按钮和状态改为滚动时固定可见；桌面分类四列、窄屏两列；批量和预设工具移到主要配置编辑器之后。
- 声音开关/说明改用有边界的卡片；长段声音、Agent 和工作流说明换为项目 Tooltip 组件，提供可聚焦的 40px info 按钮、双语文案和受视口限制的弹层。项目 Select 控件固定 40px，声音、音色、发声类型、批量和冲突选项加大触控行高；原生配置下拉框共用 40px 样式。
- 代码验证：完整生产构建及其 TypeScript 阶段通过；新增/相关 UI 文件 ESLint 0 错误；配置、失效、能力针对性测试 20 项通过；全量 lint 0 错误/14 条既有 Canvas 警告；diff whitespace check 通过。全量 suite 在 UI 调整前通过 159 文件/815 项；UI 修改未改业务逻辑/API。
- 需要用户在浏览器实际确认布局效果，尤其桌面和 390×844 窄屏、固定操作栏遮挡、Tooltip 的键盘/触屏触发和 Select 弹层边界；主题与 Tab/Enter 操作也待复验。用户此前的“发现布局问题”现已明确到制作配置整体，不应再要求用户重复定位；待用户对本次调整复验后，再处理具体残留。

### 制作配置页面人工复验（2026-10-13）

- 用户已复验整改后的制作配置页面，确认固定保存栏、桌面/窄屏分类、Tooltip、下拉菜单及键盘/触屏操作正常；并确认明暗主题下 Tooltip、下拉弹层、卡片与焦点提示清楚可读。
- 因此 G07 的实际页面 UI/布局验收现已通过。该结果不扩展到业务功能或真实执行验收；A01–A15、B01–B16 仍以各自完整验收标准逐项判断。

用户确认的完整范围仍是计划文档中的 98 项；已通过 A04、G05、G06、G07。不能据此宣称制作配置与工作流优化整体完成。

### 第一阶段继续验收状态（2026-10-13）

- 复跑配置/声音执行相关 Vitest：15 个文件、104 项通过；`.backups/verify-stage-one.mjs` 的真实 HTTP/PostgreSQL 检查 14 项通过；批量配置脚本 `.backups/verify-configuration-batch.mjs` 21 项通过；并发冲突脚本 `.backups/verify-configuration-conflict.mjs` 14 项通过。批量/冲突检查创建并清理自己的 fixture，不入队、不请求模型。
- 当前用户打开的 writing 路由 HTTP 200；没有通过其他浏览器、CDP 或旧句柄访问页面。
- 阶段一 A01–A15、B01–B16 均已完成代码验收，范围和限制记录在下方 2026-10-14 补记。G05、G06、G07 另行通过。
- 用户此前通过页面确认 A01–A13 的关键保存/发布、继承、历史、快照、重新生成及请求预览操作；本轮依照新授权以代码、自动测试和构建完成其余代码验收，不再逐项询问页面点击。B15 仅确认真实视频输出有匹配音轨（5.17 秒视频/5.12 秒音轨），对白覆盖为 `not_checked`；百炼 TTS 此前因额度未产出，本轮禁止再次调用配音或视频模型。
- A12 页面及代码验收：用户确认旧执行继续完成仍沿用原快照，新配置重新生成预览显示版本、影响对象/步骤和差异正常。`regeneration.test.ts` 和 `.backups/verify-stage-one.mjs` 覆盖新执行版本/步骤、配置快照、发布变化拒绝、幂等、原运行/检查点保留及权限边界；测试任务从未调用模型。
- A13 页面及代码验收：用户确认镜头预览中的最终提示词、设置、模型参数和配置来源与选择一致。新增 `storyboard-prompt-preview.test.ts` 断言预览哈希绑定配置、提示词、真实规范化参数和参考素材；提示词在预览后改变时，任务不会持久化或入队。配音/视频/图片模型均未调用。

### 最新验收状态（2026-10-13）

- Prisma 检查：本地 PostgreSQL 数据库 `cyanyi` 的 19 项迁移均为 up to date；新增 `20261013150000_production_configuration_presets` 已部署，Prisma v6.19.2 客户端已生成。PostgreSQL 真实接口验证通过；Redis 可用是上一轮证据，本轮未重新检测。
- 自动验证：单 worker 全量测试 151 个文件、776 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；全量 lint 0 错误、14 条既有 Canvas 警告；包含新增 A08 冲突比较代码的 `pnpm build` 生产构建通过；`git diff --check` 通过。新增批量设置和冲突比较均不需要迁移。
- 页面/API：`http://localhost:3000/projects/7f2a4629-be37-4ae8-b849-ca53b2341edb` 返回 HTTP 200。制作配置草稿保存、发布 v1/v2、刷新持久化和恢复旧版本生成 v3 已在页面完成；该项目当前保留对白关闭的设置。未发起真实模型生成请求。
- G07：用户已在整改后的“运行设置 → 制作配置”页面确认布局、固定操作栏、窄屏分类、Tooltip、下拉菜单及键盘/触屏交互正常，并确认明暗主题下控件可读。G07 已完成。用户此前确认保存、刷新、预览应用和恢复默认“功能正常”，补充 A04 页面证据；A11 已经页面确认，A12/A13 由新增服务/任务边界测试继续验收。
- G07 复验进度：用户反馈制作配置整体布局不合理后，已移除预设差异预览的嵌套滚动边界，将滚动交给设置面板，并将预设操作按钮触控高度增至至少 40px、为折叠标题增加同项目焦点提示。用户已在页面复验这些调整，并确认布局、明暗主题、提示框、下拉框及键盘/触屏操作正常；G07 已勾选。
- 工作流续跑策略和并发配置已接入相关设置/执行代码，但没有覆盖清单所要求的全套执行、恢复、限流和服务重启场景；相应 A–F 条目继续保持未勾选。
- 交付时提醒用户更换 Codex 使用模型；不要代替用户切换。

### 第一阶段继续开发（2026-10-13 进行中，当前代码未终检）

- 用户要求完成整个第一阶段 A01–A15、B01–B16，持续实施，不能完成一个小项就结束。A03/A04/A08 不重复实现。
- 本次覆盖：新增 `lib/production-configuration/execution.ts` 与 `features/production-configuration/request-editor.tsx`，单镜头/批量视频生成接入仅本次声音覆盖，视频预览与提交使用同一校验后的配置。预览返回有效配置、来源、请求参数与 SHA-256 配置指纹；提交检测发布变化，409 要求重新预览，不自动发送新的生成请求。
- 入口：单镜头生成、提示词预览、视频批量 API、画布生成接入本次覆盖和校验错误状态。独立画布视频移除 `audioMode: full` 固定值，保存统一配置快照。生成弹窗阻止无预览/失败预览提交，修改覆盖重新预览，关闭时保护未提交覆盖。
- 当前验证：新增 6 项执行配置测试，相关 3 文件/20 项通过；独立类型检查通过；改动 lint 运行中。全量 151 文件/776 项与生产构建证据属于上一轮 A08，不代表后续新改动通过终检。19 项数据库迁移 up to date，3000 监听 PID 31524。
- 下一步：继续声音条目编辑/角色音色与模型能力限制、原生音频保存与后期策略、音轨/时长检测、继续完成/新配置重新生成与执行版本、产物精准失效和默认版本兼容；逐功能更新文档。浏览器策略拒绝 localhost 的限制不能绕过；未取得页面/模型证据不勾选。

#### 声音执行增量（2026-10-13，仍在开发）

- 后续增量：新增 `/api/settings/production/regenerate` 与共享项目 UI 弹窗，先只读预览对象、数量、配置来源、差异和媒体提示词/参数，确认后创建新运行/步骤或新媒体任务，记录 regeneratedFromRunId/TaskId 与 executionVersion，禁止静默复用其他活动工作流。工作流“继续完成”显式保留检查点和原快照；历史重试接口兼容原行为。新配置生成请求幂等，入队失败记录真实失败。
- 发布时在同一事务中比较每个产物的有效声音配置，保留本次显式覆盖、区分语音和视频/成片受影响字段，只标记旧配置元数据，不修改原任务请求或删除原产物。镜头视频候选和运行记录展示旧配置提示；执行完成后发现发布变化的结果不自动覆盖当前选用产物。剧本修订只将对应 clip 的镜头和配音设为 stale，整集分镜审批/成片保持依赖失效。
- 新台词显式配音：声音工作区“配音已发布的配置台词”，在用户发起时将配置里的新增台词以稳定 ID 加入 VoiceLine，原来源台词不改写。TTS 读取镜头来源、类型、语言、预设和表演；参考素材存 storageKey，由 worker 重新授权解析，避免签名 URL 过期。声音时间用于混音与后期字幕，超镜头或不合理语速明确失败。
- 输出：真实 FFmpeg fixture 验证有声音轨、移除音轨和时长不匹配拒绝路径（测试合成素材，不是模型生成证据）；关闭声音/字幕不强制检查相应覆盖。Agnes 首尾帧参考音频被明确拒绝，预览/执行统一 4 秒最短时长与 720P 参数。
- 集成：`.backups/verify-stage-one.mjs` 真实 HTTP/PostgreSQL 14 项通过；用本次创建账号/项目/镜头和明确标识 integrationFixture 的素材验证，全部未入队，只清理本次创建数据。包含默认兼容、五级字段继承、草稿不影响执行、跨账号/预设权限、发布后快照不变、旧内存更新不覆盖快照、镜头合成快照、旧任务首跑快照、配置台词稳定 ID、新版本预览/新步骤/旧记录保留，以及 HTTP 授权。
- 当前终检仍在进行，不使用上一轮 776 测试/构建代表新代码。浏览器限制未绕过，没有本轮实际页面/真实模型证据，A/B/G07 不据此勾选。

- 已新增台词/旁白/心声内容、所属角色、表演和时间条目、角色语言/声音预设、动作音效条目；字段可恢复继承，使用项目 Select、Checkbox、Input、Textarea、Button。
- 视频能力解析区分原生参数、提示词约束与未知/不支持；Ark Seedance、Agnes 和已有 AutoDL 工作流按实际 adapter 接线处理参考音频，重新检查声音预设/素材所属用户，不承诺对白或音色精确保证。
- 独立配音读取镜头配置和已确认来源台词覆盖，角色声音/语言/预设参与真实 TTS 请求。合成按固定快照过滤关闭的声音类型，检测台词更改后仍使用旧配音的情况；字幕关闭不再触发字幕覆盖检查，独立配音/静音移除源视频音量。
- 每个新媒体任务固定配置；旧任务首次执行通过 updatedAt 比较写入快照，竞争失败只读取已固定快照或明确重试。剧集合成任务附带镜头声音快照，不在执行中重新读取发布版本。
- 新增 FFmpeg 真实音轨/视频时长/音视频时长检查，检测失败不能转为存储 fallback 成功；对白覆盖标记 not_checked。
- 当前增量类型检查通过，配置/配音/媒体运行相关 10 文件、87 测试通过；这不是全量终检，真实 FFmpeg fixture、接口、真实模型和页面验证仍待补。19 项迁移 up to date，Next 3000 PID 31524。未勾选未验收项。

### A08 并发冲突比较详情（2026-10-13 已实现并通过页面验收）

- 范围：保存/发布/预设应用/恢复默认/历史恢复遇到 409 后保留原始草稿、本地编辑和修改说明，自动只读获取服务器最新草稿，展示原始、本地、服务器三方值与服务器发布版本/修订。
- 合并：双方独立修改自动保留，相同修改无需选择；冲突字段必须明确选择本地或服务器值。Agent 模型与渠道成对选择；删除覆盖即恢复继承，数组与模板整体选择，不填入默认值，不修改输入对象。合并只更新编辑区与预期修订，不发送写入或自动重新发布，需显式保存/发布；原预设、恢复默认或历史恢复操作需重新确认。
- 保护：比较读取失败或 15 秒超时不清空本地编辑，支持保留编辑重新比较；重新比较会清空旧冲突选择。采用服务器草稿需确认丢弃本地编辑和说明。未处理冲突标记为未保存，切换范围/关闭/刷新走现有保护。冲突处理期间编辑区暂停操作，读取期间仍显示保留编辑状态；同步锁避免重复触发配置写入。
- UI：沿用项目 Button/Select、主题变量与焦点样式，桌面三列/窄屏纵向展示，长模板和模型标识换行，主要控件至少 40px，不增加差异列表嵌套滚动。冲突区打开时接收焦点，选择器有字段标签。
- 文件：`lib/production-configuration/conflict-contract.ts`、`conflict-contract.test.ts`、`features/production-configuration/conflict-panel.tsx`、`panel.tsx`、`copy.ts`。复用现有受权限/校验/expectedRevision 保护的配置接口，无新增迁移。
- 证据：新增 18 项比较/合并测试；相关 3 个文件 39 项通过，类型检查、改动文件 lint 与 `git diff --check` 通过。真实 HTTP/PostgreSQL 验证 14 项通过：冲突拒绝写入与历史不变、只读比较、显式字段选择、越权与非法输入、比较后再次并发更新、重新比较保存、刷新持久化、草稿/发布分离。脚本位于忽略目录 `.backups/verify-configuration-conflict.mjs`，只清理本轮新建验证账号及关联项目；未删除既有验收数据。没有真实模型请求。
- 环境：本轮确认 19 项 Prisma 迁移 up to date，Next dev 在 3000 端口，原 PID 21544。已有 Git 未提交改动全部保留。
- 最终回归：全量 151 文件/776 项通过，独立类型检查与生产构建通过，全量 lint 0 错误/14 条既有 Canvas 警告。构建前核对并关闭本项目 Next dev 的父/子进程，结束后恢复开发服务，启动器 PID 13544、3000 监听 PID 31524，项目路由 HTTP 200；日志 `$env:TEMP\cyanyi-conflict-next-dev.out.log` 与 `$env:TEMP\cyanyi-conflict-next-dev.err.log`。
- 页面验收：用户在两个标签页同一配置范围实际制造冲突，确认本地编辑保留、三方差异显示、字段选择合并、显式保存及刷新持久化正常；未发布。此次未触发读取失败重试，该异常分支由服务端验证和自动测试覆盖。
- 未完成：A11 的真实运行任务快照验证仍未补齐；阶段一其余 A/B 项继续逐项验收。用户已确认制作配置总体布局、主题、Tooltip/下拉及键盘/触屏操作，G07 已通过。验收时提醒用户更换 Codex 使用模型。

### A03 批量应用设置（2026-10-13 已实现，待页面验收）

- 入口：项目工作台 → 运行设置 → 制作配置 → 可折叠“批量应用设置”。先在声音/Agent/请求策略中单独设置字段，再逐项勾选需要复制的字段，选择目标剧集，或选择某剧集内的镜头。源配置可以是当前个人、项目、剧集或镜头草稿；仅复制显式覆盖，模型和渠道需一并选择。
- 预览：目标列表每页 50 个、支持加载更多，每批最多 100 个。提交只读预览后，显示选中目标数、将更新数、覆盖字段数及逐目标差异；无变化目标也明确展示。改变源草稿、字段或目标会清除旧预览。预览状态与保存中状态文案分开。
- 保存：确认提交预览中的字段值、目标 ID 与预期修订，在 Serializable 数据库事务内逐目标合并草稿，保留未选字段、发布版本和历史。任何权限失败、目标丢失、输入/模型校验失败、修订冲突或数据库并发冲突导致整批回滚；409 提示整批未保存，保留当前选择供重新预览。无需变更的目标不增加修订。重叠批次按作用域排序写入。
- 当前范围也被选中时，成功后更新编辑修订，保留其他本地未保存编辑。批量保存仅更新草稿，各目标仍需使用现有发布入口发布后才影响新任务。
- 权限：源范围、目标项目及剧集/镜头归属由服务端重新核对；直接 API 无法混入其他项目目标、伪造用户、遗漏修订或绕过字段校验。所选字段及合并后的目标草稿均校验 Agent 模板和渠道/模型权限。
- UI：沿用项目 Select、Checkbox、Button 与主题色；折叠入口、逐步标题、窄屏纵向确认区、至少 40px 的主要操作触控区域；已有预设入口补回显式展开箭头。用户已确认制作配置总体布局、窄屏分类、主题、提示/下拉和键盘/触屏检查正常；尚未在页面完成批量字段/目标选择、预览、确认和刷新后的数据核对。
- 文件：`lib/production-configuration/{batch-contract,batch,batch.test}.ts`、`app/api/settings/production/batch/route.ts`、`features/production-configuration/{batch-panel,configuration-display}.tsx/.ts`，以及共享校验、差异计算与父配置面板接入。
- 证据：新增 20 项批量配置测试，配置相关 4 个文件、45 项测试通过。真实 HTTP/PostgreSQL 集成 21 项通过，包含选定字段合并、其他字段保留、草稿/发布分离、刷新持久化、无变化跳过、旧修订重复提交、后目标冲突回滚前目标写入、混合越权目标、重复/超量/非法字段/用户伪造、模型渠道校验、源/目标关系、镜头范围和分页。全量测试、类型、lint、构建见上方。
- 验证数据：真实接口验证使用本次创建的独立用户、项目、剧集和镜头；结束后只清理本次创建的两个验证账号及其关联数据，未删除之前的临时验收项目或预设。未发起真实模型请求。
- 用户已完成 A03 页面操作并确认正常；相关实际操作证据记录在计划文档当前验收状态。该条目已勾选。

### A04 制作预设（2026-10-13 已完成）

- 行为：保存当前草稿的单独覆盖字段到个人预设；不存作用域 ID、配置历史或自动填充的默认值。同用户名称忽略首尾空格及大小写不可重复，不同用户允许同名。
- 应用：页面先展示逐字段差异，再由服务端读取属于当前用户的预设并合并当前草稿，保留其他覆盖，校验修订冲突后保存草稿。已发布配置与执行快照保持原值，需用户另行发布。
- 恢复默认：保存空草稿 `{}` 清除当前范围覆盖，回到上级继承；个人范围回到系统默认。预览说明影响范围，确认后仍不自动发布。
- 权限及校验：创建检查来源项目/剧集/镜头权限、严格配置结构、Agent 模板和模型渠道可用性；列表与应用均限定用户 ID，其他账号的已知预设 ID 返回 404。
- 入口：运行设置或通用设置 → 制作配置 → 顶部可折叠“制作预设”。使用项目现有 UI，包含加载、保存、错误、重试、取消与差异预览，中英文文案齐全。
- 文件：`lib/production-configuration/{preset-contract,presets}.ts`、共享 scope/patch 校验、`app/api/settings/production/presets/route.ts`、配置 PUT 的 `applyPreset/reset`、`features/production-configuration/presets-panel.tsx` 和 `ProductionConfigurationPreset` Prisma 模型/迁移。
- 证据：针对性测试 3 个文件、25 项通过；真实 HTTP/PostgreSQL 集成验证 14 项通过，覆盖创建和刷新持久化、同名 409、跨账号隔离、外部来源权限 404、非法字段 400、应用保留其他字段且仅存草稿、修订冲突 409、发布后生效、reset 发布边界、不同账号同名。用户在页面检查问题中回复“功能正常”。全量检查见上方。
- 限制：本轮未发起真实模型请求；未完成新增区域的桌面/窄屏、明暗主题和键盘操作完整检查，G07 待补。其他 A–F 条目不能因预设功能完成而勾选。
- 临时数据：HTTP 验证创建了两个匿名用户，各有 `A04 API acceptance` 预设；其中一个用户个人配置发布恢复默认 v2。保留这些验收数据，不执行不可撤销清理。

本轮已完成准备工作：

- 将前两轮建议逐项展开为 A–G 共 98 个验收项；尚未实现的功能没有勾选。
- 添加根目录 `AGENTS.md`，要求后续 AI 先读清单与交接并持续更新。
- 已读取 `product-ui-engineering` 技能及设计、架构、验证要求；沿用现有 UI。
- 已检查运行设置、项目设置、声音提示词、模型音频参数、Agent 提示词和工作流创建入口。

## 已有且已验证的修复（上一轮工作，当前仍未提交）

- 媒体手动重试使用新队列 ID，避免 BullMQ 返回已保留的终态任务而不执行；批量重试复用相同入口。
- 工作流重新生成清理目标和后续缓存、旧输出、旧租约；保留成功前置步骤。
- 原著手动重新生成不复用跨工作流旧缓存。
- 重试入队失败恢复失败状态；旧媒体队列任务不能改写新重试任务状态。
- 验证：144 个测试文件、705 项测试通过；真实 Redis 独立队列验证通过；类型检查和改动文件 lint 通过。
- 主要文件：`lib/workflow/store.ts`、`runtime.ts`、`retry.test.ts`；`lib/media/task-actions.ts` 及测试；`lib/queue/media-queue.ts` 及测试；`lib/worker/index.ts`；`app/api/media/batches/[batchId]/route.ts`；原著分析模块。

## 实施发现与设计决策（历史背景）

- 当前 `audioMode: "full"` 在 `lib/media/project-asset-tasks.ts` 固定设置；声音提示词在 `lib/media/director-prompt-locks.ts` 固定追加。
- `lib/novel/storyboard-director.ts` 仍有静音/独立配音固定契约；必须随声音策略一起修改，避免生成链路自相矛盾。
- `lib/prompts/registry.ts` 从文件缓存模板，`catalog.ts` 定义 Agent；需加入版本化配置读取与实际执行覆写。
- 现有设置 UI：`components/agent/shell/agent-settings-dialog.tsx` 与 `runtime-settings-panel.tsx`；项目入口是 `features/studio/components/workspace-topbar.tsx`。
- 统一配置计划新增数据库表，保存作用域键、草稿、已发布配置、发布版本、编辑修订和历史；继承顺序为个人→项目→剧集→镜头→本次。
- 计划给 workflow 输入和 media 请求保存配置快照；生产 Agent 使用同一快照，发布仅影响新任务。
- 计划采用服务器执行上下文承载配置，并在公共文本模型请求入口应用 Agent 模板/系统指令，避免各任务读到不同版本。
- 配置基础代码已落盘：`lib/production-configuration/{contract,context,store,agents}.ts`、`app/api/settings/production/route.ts`、Prompt 变量保留及 Prisma 表。
- 增量迁移 `20261013090000_production_configuration` 已通过 `prisma migrate deploy` 应用，客户端已生成；新代码类型检查通过。尚未完成配置测试、执行接入和页面，不能据此勾选端到端验收项。
- 数据库记录存在三项本地缺失的旧迁移：`20260831174500_reviewed_workflow_v2_foundation`、`20260831210000_project_lip_sync_model`、`20260901093000_enable_reviewed_workflow_v2`。保留现有数据，不 reset；本轮只部署新增迁移。

## 当前环境

- 当前工作目录：`D:\Desktop\Code\Cyanyi-Drama`；PowerShell；pnpm 11.7.0。
- 前端：`http://localhost:3000`，生产构建完成后已重启 Next dev，项目路由 HTTP 200。
- PostgreSQL、Redis：本地服务运行；迁移状态已核对。
- 浏览器验收页面为项目临时验收数据；视口已恢复默认。没有新增真实模型请求。数据库中的临时项目未通过不可撤销的删除操作清理。
- 不读取/输出 `.env.local` 的密钥；dotenv 仅用于执行本地数据库或队列检查。

## 下一步（按计划继续，不重复已通过的终检）

1. A04 已完成、A03 已实现并通过接口/事务验证，不重复实现。优先补 A03 实际页面选择、预览、保存/刷新检查，以及预设/批量区域的 G07 布局、主题和键盘验收；工具访问仍被安全策略拒绝时继续记录限制。
2. A08 的三方冲突比较和合并已实现并通过单元/接口验证，不重复实现；补实际页面冲突处理与 G07。按第一阶段顺序继续 A01、A02、A05–A15 与声音全链路验收，补齐配置继承/快照和真实请求证据；再按计划推进后续请求级恢复、并发/限流及 F 阶段功能。每完成一项就同步两份文档。
3. 需要模型能力的项目记录所选渠道的真实支持范围；没有真实模型请求证据时，不勾选依赖该证据的项目。
4. 如再运行生产构建，先确认是否占用同一 `.next` 目录；前端已在本轮构建后重启，无需为本次结果重复构建。
5. 每条只在实现并通过对应验证后勾选；避免将 A04、G05、G06 的验证扩大解释为整体交付。G07 上一轮证据仅覆盖旧 UI。

## 历史功能交付日志（以下较早记录中的状态已被上方最新验收状态覆盖）

2026-10-13 本轮进行中（尚未端到端验收，条目保持未勾选）：

- 配置服务已提供个人/项目/剧集/镜头继承、每字段来源、草稿、发布、历史恢复新版本、修订冲突。新增 4 个配置测试文件，针对配置和既有重试的 47 项测试通过；改动文件 lint 通过；类型检查通过。
- 视频提示词、预览和任务 `audioMode` 已接入同一声音策略；媒体请求保存 `productionConfiguration`。导演静音契约已替换为有效声音策略。默认不生成字幕，配乐仅按已有设计；post/silent 使用 none。
- 新建工作流输入保存快照；旧工作流第一次执行时在租约保护下固定快照。公共 LLM 入口应用 Agent 模板、系统指令、模型/渠道、温度、修正及文本请求策略；请求 trace 包含版本来源。项目助手的工具停用在候选、模型输出和审批执行三处约束。
- UI 已添加到工作台运行设置及通用设置中的“制作配置”：声音、Agent、请求策略、版本、字段继承、预览、草稿/发布/回滚、未保存保护和冲突保留。代码位于 `features/production-configuration`；尚未通过真实页面保存/发布验收。
- 全量测试第一次运行发现旧测试没有模拟新增表读取及断言旧声音文案，正在补齐回归用例，不算全量通过。
- 页面验证发现 Docker Desktop 已退出，PostgreSQL/Redis 不可连接，项目页面 P1001；已请求启动 Docker Desktop。前端和 worker 仍在运行。恢复依赖后继续验证，不重置数据库。

历史 Docker 离线记录已过期；服务于本轮恢复。最新进展：

- 加入配置读取失败保护，避免上一范围记录残留并允许错误范围提交；未复跑检查。
- 单 worker 全量回归：148/148 文件、722/722 项通过；类型检查、改动文件 lint 在最后这次改动之前通过。并行测试尝试遇到 worker 非预期退出，因此不作为通过证据。
- 真实页面只读核验了声音开关、字幕/配乐策略及最终请求提示预览。未更改真实项目设置；保存/发布、版本回滚和 API 错误状态尚未做端到端验证。
- 用户要求“先总结”，暂停更多验收。恢复后优先验证最后的 UI 安全改动，然后落实 `workflow.retryMode` 和 `workflow.concurrency` 至任务调度，并继续完整 A–G 清单。

后续每条完成记录包含：功能编号、行为、文件、测试/页面证据、限制和下一项。不要把文档准备当作功能交付。

### VoxCPM Python API 独立试用项目（2026-10-14）

- 新增 `examples/voxcpm-python-test/`：`generate.py` 提供真实单句 TTS、音色设计、参考音频克隆和高保真续写；`generate_dialogue.py` 读取角色台词 JSONL 与角色参考音频映射，加载一次模型后逐句生成 WAV，并在所有请求/写盘成功后生成清单。附依赖、示例台词、参考音频映射模板和中文运行说明。
- 该目录独立于 Cyanyi-Drama 的生产配置、数据库与任务队列。没有使用静态音频或伪成功；仅调用模型生成成功后才报告 WAV/批次完成。
- 验证：使用本机 Python 3.11.15 对两个脚本执行语法编译、`--help` 和依赖安装；`torch 2.14.1+cpu`、`torchaudio 2.11.0+cpu` 与 `voxcpm 2.0.3` 可正常导入。当前主机为 AMD Radeon RX 6700 XT，标准 API 未检测到 NVIDIA CUDA，故使用官方 ModelScope 下载路径取得模型并以 CPU 执行 `generate.py --model models/VoxCPM2 --text "雨停了，我们现在出发。" --device cpu --output output/smoke.wav`。真实生成文件为 48 kHz、单声道、2.24 秒 WAV，非静音；输出与 4.58 GB 模型权重都被项目 `.gitignore` 排除。CPU 推理已实测，长文本速度与主观音质尚未评估。
- 原 B01–B16 不因独立试用项目而变更或勾选。若要接入生产工作流，仍需按对应清单完成模型能力校验、服务端权限/配置快照和真实任务验收。

### 当前接手点（2026-10-14）

- 用户已授权后续用代码与自动化验收推进，不再逐项询问页面点击；原生产工作流范围仍不调用视频模型或配音服务。用户另外明确授权了独立 VoxCPM Python 试用项目的一次真实本机推理；该测试不替代生产工作流条目的真实渠道验收。
- 已完成 C04：Agent 模板变量说明、插入、缺失/未知变量提示、示意替换预览；不完整模板允许保存草稿但阻止发布，服务端仍校验。相关测试 4 文件/23 项、类型检查和改动文件 lint 通过。没有模型调用或用户配置写入。
- 本轮继续前保留了工作区所有既有未提交改动；不得 reset、覆盖或清理原验收数据。
- 下一步：补 C08 审批自动验收；再实现 C11 的显式 Agent 试运行和 C12/C13 项目助手配置草稿对话。之后继续 D/E/F 缺口。用户已授权使用对话模型做真实试运行；语音/视频模型请求保持禁用。每完成功能同步计划与交接文档。

### A14/A15 代码验收补记（2026-10-14）

- A14/A15 清单项已勾选。声音配置变更用每个任务冻结的旧配置、当前作用域配置、声音类型和单条台词推导精准受影响字段；剧本/镜头内容修订经指纹追踪，未完成的旧来源结果不会覆盖新产物。
- 默认模板版本 `production-defaults-2026-10-13` 随解析配置下发，空旧项目继承默认；历史未带默认版本的任务配置仍可读取。
- 验证：相关 7 文件/37 测试、类型检查、改动 lint、diff whitespace 检查通过。此处只新增了旧项目无配置的单元断言，本轮未重新执行 HTTP/PostgreSQL 集成或真实媒体生成；视频/配音模型仍未调用。

### Agent 配置自动验收补记（2026-10-14）

- C05/C06/C09/C10/C14/C15 已勾选。单独 Agent 模型/渠道/温度/修正/备用渠道已经过请求边界测试，测试覆盖真实 `agentId` 解析；fallback 仅在无输出的可恢复服务故障使用，并记录 fallback 原因和用量。质量指令/验收要求进入 system prompt，修正次数进入 schema 循环，输出结构与服务端授权仍有效。
- 上下文范围目前仅对 Studio 项目助手展示；该路径在查询、二次读取和可操作候选列表上均限制范围。其他 Agent 显示任务快照说明，不暴露无效开关。
- Agent 请求、配置存储、模板校验和上下文范围相关 6 文件/31 测试通过；类型检查、改动 lint 通过。19 项数据库迁移已确认 up to date；项目镜头工作台 HTTP 200。无新模型请求、无音视频模型调用、无数据库配置写入。
- 当时仍未完成 C01–C03、C07/C08、C11–C13；C01–C03 与 C07 后续已有验收记录。C11 当前尚无 Agent 试运行 UI；C12/C13 尚未把项目助手自然语言变成共享配置 API 的草稿流程。

### C01–C03 表单字段补齐（2026-10-14）

- C01–C03 已完成代码验收：Agent 列表扩展为所有已注册文本 Agent；名称、职责、任务范围、成功标准、停止条件、系统指令、风格要求、示例及中英文模板均可配置和恢复继承/系统默认。
- 新增文本进入真实 LLM system prompt，并因 Agent 配置对象/来源参与版本 hash；执行任务继续用快照，不在任务中途重新读编辑值。
- 自动验证 4 文件/26 项测试、TypeScript、改动 ESLint 通过，工作台 HTTP 200。页面验证期间发现发布预检客户端 bundle 引入 `node:crypto`，现改用无 Node 依赖的共享验证函数，HTTP 已恢复 200。未调用模型/媒体接口。
- 剩余工作：C08 审批自动验收；C11 Agent 真实试运行界面；C12/C13 项目助手生成、应用并撤销配置草稿。然后继续 D/E/F。

### C07 项目助手工具执行边界（2026-10-14）

- 发布配置禁用的操作从候选中过滤；确定性解析和模型提议都会被拒绝；执行旧审批时也重新检查最新发布状态，配置不会只停留在提示词中。
- 新增操作策略单元测试，并运行上下文、运行时、Agent 配置/请求相关 7 文件/33 项测试；TypeScript、改动 lint 和项目工作台 HTTP 200 通过。未调用对话或媒体模型，未提交工具操作。

### B01–B16 代码验收与本轮总回归（2026-10-14）

- B01–B16 全部完成代码验收。声音策略覆盖三种制作模式、各声音类型与时间条目、角色语言/预设、配乐和字幕；统一进入视频设计/单个/批量/画布请求、配音、混音和字幕链路。能力清单区分原生参数、提示词约束、未知和不支持项。
- FFmpeg 合成素材验证音轨存在、音视频时长不匹配会拒绝；之前的真实 MiniMax 结果确认 5.17 秒视频/5.12 秒音轨。对白识别未启用，记录为 `not_checked`。真实 TTS 音频在先前因免费额度限制未生成。本轮没有调用任何视频/配音模型，不能据此宣称此渠道的对白或音色实际效果。
- 全量 Vitest：162 个文件、829 项通过。`pnpm exec tsc --noEmit --pretty false` 和 `pnpm build` 通过。ESLint 扫描 `app features lib components` 为 0 错误、14 条原有 Canvas 警告；曾尝试对整个仓库运行 lint 时发现会扫描独立 VoxCPM `.venv`，已中止并改为扫描应用源代码目录，未改动该虚拟环境。
- 构建前停止共享 `.next` 的开发服务，构建后已通过隐藏窗口恢复 `pnpm dev`；目标项目/剧集 shots URL HTTP 200。数据库仍 19 项迁移 up to date。全程保留既有未提交改动，无提交、reset 或清理。

### 最新续接：C08、C12、C13（2026-10-14）

- 用户已授权以后续验收直接使用自动化与代码测试，不再逐项要求用户点击确认；可用对话模型，但本轮未发起真实模型请求，且没有调用配音或视频模型。
- C08 已接入明确的审批策略：普通建议不建工具调用；画布提示更新以草稿确认展示；生产生成、任务控制和重试要求显式批准。审批执行再次校验用户/项目和最新 Agent 操作/上下文权限；拒绝不会执行。新增策略测试。
- C12/C13 新增项目助手窄范围配置意图：支持不歧义的中文/英文配乐开关命令。作用域解析遵循用户措辞（这一集优先 episode，明确说镜头才使用当前 panel），先展示范围及当前值→建议值；需要用户显式应用。应用使用既有生产配置 save API，合并当前草稿，仅保存草稿；撤销会检查最新 revision，冲突时不覆盖并提示刷新。其他配置指令不猜字段，交给普通对话。
- 试运行的费用字段重新标注为“费用估算”；渠道价格未配置时明确金额未知，不伪造金额。因没有持久费用台账，本次不勾 C11；当前试运行 UI/route 仍未经真实文本模型请求验收。
- 自动验证已完成：6 个针对性测试文件、19 项通过（包括 production settings API route tests）；全量 Vitest 165 文件/835 项通过；`tsc --noEmit` 通过；全源码 ESLint 0 错误、14 条既有 Canvas 警告；`git diff --check` 通过；数据库 `prisma migrate status` 显示 19 项 up to date；生产构建通过。构建时只停止并恢复本项目 Next dev；恢复后 3000 端口监听且目标路由 HTTP 200。
- 页面状态：当前浏览器标签的项目 ID 返回“项目不存在或无权访问”；只确认 HTTP 200，没有把不匹配的数据页当成通过证据，也未在生产配置中写入验收修改。
- 当前工作区保留此前全部未提交改动；未 reset、commit、清理数据库或测试数据。

### 自动验收后的当前接手点

1. C11 尚待补可计费/费用台账记录及可用文本模型的真实请求证据；当前显示真实请求内容和 token trace，价格缺失时金额未知。不要因 UI 已存在而勾选。
2. 继续 D 请求级状态、单请求恢复/幂等、异步服务端任务恢复和失败分型；代码已有 workflow steps/attempts、media task IDs/events/checkpoints，但需逐项对照 D01–D16 验证边界，不把表存在视为功能完成。
3. 继续 E、F；每一项实现后补自动测试、更新计划和交接。D/E/F 尚未完整；A/B 和多数 C 的项目完成状态见计划文档。
4. 运行完整最终回归前重新确认开发服务器状态；数据库迁移继续只检查，不执行 reset。媒体模型调用保持禁止。

### D04 / D08 后续修复（2026-10-14）

- 操作中心现区分媒体请求重试与工作流续跑文案：媒体重试沿用已保存输入；工作流续跑复用成功检查点与原配置。使用新配置重新生成的对话框说明会发出新请求、可能计费，并预览目标、范围、配置版本和差异；新执行不覆盖原记录/产物。
- 补齐媒体任务重试竞态保护：`MediaTaskStore.claimFailedTaskForRetry` 通过 `status=failed` 加原 `updatedAt` 条件更新原子认领，认领失败返回冲突且不入队。BullMQ 手动重试继续使用新 queueJobId，避免保留的终态任务吞掉请求。
- D04/D08 已在计划中勾选。定向 retry/regenerate 测试 5 文件/30 项通过；全量 Vitest 165 文件/836 项通过，TypeScript 通过，全源 ESLint 0 错误/14 条既有 Canvas 警告，whitespace 检查通过。D 阶段其他项仍未完成。
- 最终生产构建（包含 D08 原子重试和 D04 文案修改）通过；构建后启动器 PID 19888、3000 端口监听 PID 35968，Next dev Ready，根路径 HTTP 200。无 Cookie 的项目 URL 会重定向至 `/login`，浏览器标签当前项目也无权访问，因此没有把它记成项目工作台 UI 验收通过。请保持服务运行，勿用测试创建或改写用户配置来规避登录状态。
- 后续：继续 D01–D03、D05–D07、D09–D16 的实现/自动验收；每项完成后同步计划和交接。C11 费用台账与文本模型真实请求证据仍待补。无配音/视频模型调用。

### D10、D12、D13 自动验收增补（2026-10-14）

- D10 将 provider 的 HTTP/错误信息规范映射为鉴权、额度、限流、参数、内容拒绝、输出校验、超时、网络与服务不可用；工作流失败记录对应代码，运行中心中英文显示下一步修复建议并保留原始错误。
- D12 媒体 worker 对明确不可恢复的鉴权/参数/额度/内容/校验错误，把 BullMQ 当前 job 的 `opts.attempts` 限至当前次数，避免自动再发请求；网络、限流、超时、暂时不可用沿用有界指数退避。对未知错误保持既有处理。定向测试验证当前轮次截断、瞬时错误重试和耗尽边界。
- D13 定向结构修正使用原始请求、失败输出和 schema 反馈，并按已有 Agent 请求配置限制 0–2 次；现有公开 LLM 和制作配置请求测试覆盖配置接线。本轮未调用文本模型。
- 测试证据：8 个定向文件、66 项通过；全量 Vitest 167 文件/858 项通过；`tsc --noEmit` 通过；全源码 ESLint 0 错误/14 条既有 Canvas 警告；whitespace 检查通过。D10/D12 修改后生产构建仍需再跑。
- 本轮 TypeScript 曾报告 `.next/dev/types` 自动生成文件重复尾段造成语法错误；重启项目 Next dev 后文件重新生成，未手动改生成文件，`tsc` 恢复通过。数据库和源文件未受影响。
- D04、D08、D10、D12、D13 已勾选。C11 未完成；D01–D03、D05–D07、D09、D11、D14–D16、E/F 仍未完成。

### D03 批次部分失败与计数（2026-10-14）

- 修复镜头图片、镜头视频、项目资产图和配音批次的逐项异常处理：一项失败后继续处理余下项目，响应带回已提交任务、逐项失败原因及 requested/submitted/failedToSubmit 汇总；全失败时返回完整错误，不把成功与失败混为单一结果。
- 镜头工作台按剧集、媒体类型和最新批次汇总成功/失败/待处理/已取消请求数；部分提交失败时弹窗以当前语言显示已提交数量和首项错误。计数以持久化 MediaTask 的实际状态生成。
- 验证：批次提交与批次视图 2 个测试文件/8 项通过；全量 Vitest 168 文件/861 项通过；`tsc --noEmit`、改动文件 ESLint、生产 `pnpm build`、`git diff --check` 通过。迁移状态 19 项 up to date。构建时先停止 dev，构建后已恢复 dev，3000 根路径 HTTP 200。
- 没有发起文本或媒体模型请求，没有改数据库 schema/配置，也没有 reset、提交或清理验收数据。已勾选计划 D03。
- 下一步按请求级阶段继续 D01/D02 与 D05–D07、D09、D11、D14–D16；C11、E/F 继续未完成。真实语音/视频模型请求保持禁止。当前开发服务器保持运行。

### D01 / D02 请求追踪与执行阶段（2026-10-14）

- D01 已完成。原著分块和分层合并使用真实的逐块/逐组模型请求 ID；分镜导演逐场景生成或修复镜头；角色/场景素材、单镜头媒体和视频片段各有独立 `MediaTask` ID、冻结请求和产物关系。工作流 request event 保存输入快照、指纹、目标、状态、错误和产物引用，Trace API 还原独立 request span。没有把一个模型批量响应伪装成多条 provider 请求。
- D02 已完成。媒体任务 coarse status 兼容原有状态，新增阶段字段和阶段事件覆盖 queued、waiting_quota、connecting、request_sent、submitted、generating、downloading、saving、succeeded、failed、canceled。任务查询/SSE/执行 Trace 可读阶段。异步 provider task ID 在 provider 接受后立刻持久化；watchdog 根据 provider、ID 和阶段重新入队并继续轮询，不重复提交。旧记录用状态映射得到兼容阶段值。
- 本轮自动验收：全量 Vitest 170 文件、873 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；`pnpm exec eslint app features lib components` 0 错误、14 条既有 Canvas 警告；`pnpm build` 通过；Prisma migration status 为 20 项 up to date；`git diff --check` 通过。请求事件/原著分块/分镜导演测试和 Ark、AutoDL HTTP mock、phase transition、recovery tests 覆盖独立快照与产物、阶段边界、provider ID 和恢复路径。没有模型网络调用，未调用视频或配音模型，也没有重置数据库。
- 开发服务检查发现 localhost:3000 当时无监听进程；生产构建完成后会重启 Next dev 并核对 HTTP 状态。本地数据库/Redis 迁移和数据保持原样。
- 下一步优先 D05：统一单请求、单步骤及整条工作流的继续/重试范围，并在操作前展示具体对象、数量和将复用/重做部分；其后继续 D06、D07、D09、D11、D14–D16。用户已授权自动化代码验收，音视频模型仍不得调用。

### D05 / D06 重试范围预览与产物交付恢复（2026-10-14）

- D05 已完成。运行中心现分别确认单个媒体请求、选中工作流步骤及传递依赖项、整条工作流的操作范围；弹窗显示具体目标/步骤和数量、沿用输入与配置快照的方式及再次调用模型可能产生费用。工作流客户端预览与 `retryWorkflowStep` / `retryWorkflowRun` 服务端使用同一纯依赖图算法，避免计数和实际重跑范围漂移。媒体重试仍保留现有 user/project 权限、CAS 认领与单请求队列语义。
- D06 已完成。模型输出先写入原媒体任务 payload 的 `providerOutput` 检查点，再进入下载/存储；worker 失败事件区分 `generation` 与 `result_storage`。操作中心按阶段解释错误，用户显式重试和 BullMQ 有界自动重试优先复用检查点执行下载/保存，避免重复付费生成；保存完成后响应仍只返回持久化产物，不暴露 checkpoint URL。
- 定向自动验收：9 文件/58 项通过（重试 scope/server retry、任务 payload 保留、结果 checkpoint 恢复、provider HTTP mock、错误阶段说明及存储路径）；本轮全量 Vitest 172 文件/881 项通过；`tsc --noEmit` 通过；全源码 ESLint 0 错误、14 条既有 Canvas 警告；生产构建通过；`git diff --check` 通过。
- 生产构建前已停止共享 `.next` 的开发服务，构建后已重启 `pnpm dev`；`localhost:3000` 返回 HTTP 200 且仍在监听。数据库 migration status 为 20 项 up to date，无数据库重置。没有调用对话、配音或视频模型。
- 下一步：继续 D07–D09、D11、D14–D16。随后推进 E 并行与成本、F 执行与历史页面，C11 真实文本模型请求/费用台账仍待解决。用户授权自动代码验收；不得调用视频或配音模型。

### D07 异步 provider 提交与恢复（2026-10-14）

- D07 已完成：`MediaTask.providerTaskId` 在 provider 接受后、首次查询前通过任务阶段更新写入；同一 `submitted` 阶段事件保存服务端提交时间（事件创建时间）与 provider ID。阶段字段及后续事件保留已查询状态。Ark、AutoDL 的恢复 adapter 用已保存 ID 继续 GET/status 查询；watchdog 在心跳超时后只为可恢复的 provider/阶段重新入队；不支持恢复或缺 ID 时不尝试重复生成。
- 自动证据：Ark 和 AutoDL 模拟 HTTP 测试确认原 provider task ID 不重复 POST 并继续轮询；`media-task-recovery` 覆盖可恢复阶段、缺 ID、失败终态和不支持的协议。全量 Vitest 172 文件/881 项通过，TypeScript、lint、生产构建、迁移状态 20 项 up to date、`git diff --check` 均通过。未调用视频或配音模型。
- 接手范围：D09 的当前参考素材/剧本/提示指纹全覆盖尚需核对；D11 的队列、连接、生成、下载、保存分阶段 timeout 和 D14–D16 的暂停/取消/一致重试仍待逐项实现与验收。保持开发服务运行于 3000。

### D09 生成中源内容与配置变更隔离（2026-10-14）

- D09 已完成并勾选。任务创建时保存所针对内容的来源指纹，覆盖原著/剧本、分镜提示和设计字段、引用素材、角色/场景/道具设定、声音台词及画布节点修订；私有引用 URL 只进入 hash，不写进来源快照。worker 完成生成后重新读取内容与有效配置；若来源/相关 Agent 或声音设置已变、目标已有更新的排队/运行/成功请求，则保留结果作为历史产物并记录 stale reason/fields，不链接到当前目标，也不把画布候选资产标记为当前引用。旧镜头任务的旧版指纹保持可恢复兼容。镜头候选卡片提示应先复核旧来源/引用/设置。
- 自动验证：目标来源采集权限、字段/引用 fingerprint 变化、剧本与提示设计/来源字段、旧指纹兼容、配置字段差异、stale 分类共 4 个定向文件/23 项通过；全量 Vitest 173 文件/886 项通过；TypeScript 和 `pnpm build` 通过；全源 ESLint 0 错误/14 条既有 Canvas 警告；迁移 20 项 up to date；`git diff --check` 通过。Next dev 已恢复在 3000，首页 HTTP 200。未调用对话、配音、视频或生图模型，也未改数据库数据/结构。
- 下一步：D11 分阶段超时；随后 D14–D16。C11 的费用台账和真实文本模型证据、E/F 仍未完成。用户之前要求验收前提醒更换 Codex 使用模型；继续执行前需在验收提醒中保留该提示。

### D11 媒体请求分阶段超时（2026-10-14）

- D11 已完成并勾选。队列 15 分钟与额度等待 5 分钟由 watchdog 按 phase start CAS 终结并写事件；运行 worker 的连接/准备默认 60 秒、请求响应 20 分钟、provider submitted/generating 20 分钟、download 2 分钟、save 3 分钟。各值可用 `MEDIA_PHASE_TIMEOUT_<PHASE>_MS` 覆盖。阶段 deadline 在每个真实阶段变化时重置；HTTP、参考内容获取、最终输出下载接受 AbortSignal，超时存储 `MEDIA_PHASE_TIMEOUT:<phase>` 及具体阶段说明。provider output checkpoint 确保交付阶段重试不再次生成。
- 自动验证：7 个定向文件/46 项通过；全量 Vitest 174 文件/891 项通过；`pnpm exec tsc --noEmit --pretty false`、全源 ESLint（0 错误/14 条既有 Canvas 警告）、`pnpm build`、Prisma migration status（20 项 up to date）、`git diff --check` 均通过。生产构建时短暂停止 Next dev，构建后恢复，3000 根路径 HTTP 200。没有模型调用，没有修改数据库数据或结构。
- 接手点：D14–D16、C11（费用台账和真实文本试运行）及 E/F 未完。未来验收按用户约定提醒先切换 Codex 使用模型。不得调用配音/视频模型。

### D14 工作流暂停与检查点恢复（2026-10-14）

- 暂停使用同一工作流状态转换持久化并释放 lease；仅把仍在 running 的步骤回到 pending、关闭对应 running attempt。既有 succeeded 步骤、checkpoint、artifact 和 run input（含生产配置快照）不被删除或重建。worker 的状态/lease 检查使暂停后旧执行不能继续写回。
- 恢复对原 run ID 更新为 queued 并重新入队，worker 继续沿用原 input/config snapshot，从未完成步骤继续；不生成新 workflow run。
- 自动验收：新增 `lib/workflow/pause.test.ts` 覆盖暂停只修改活动步骤/attempt、保留 run input 且不删除 checkpoint/artifact；`actions.test.ts` 覆盖恢复同一 run 和用户/项目入队。定向 workflow pause/action/lease/runtime artifact 4 文件、19 项通过。D16 合并回归随后全量 177 文件/901 项通过；视频/配音模型未调用。
- 当前数据库确认 20 项迁移 up to date；3000 端口由项目服务监听。本轮没有更改数据库结构/数据。
- D15/D16 接续：本地取消会移除排队 job；运行中 worker 每秒观察持久化取消请求，将其转成 AbortSignal，并在最终保存前用 CAS 防止迟到结果成为成功产物。所有现有 provider 都没有通用远端取消接口，所以 API 返回 `cancellationPolicy`，事件及相关页面说明远端任务可能继续、迟到结果会丢弃、上游费用仍可能产生。单媒体/批量/项目助手取消重用 `controlMediaTask`；单媒体及批量重试与助手入口重用同一任务控制服务。工作流 run 控制统一经 `controlWorkflowRun`，单步骤 retry 路由现在共享 `retryWorkflowStepAndEnqueue`，恢复沿原任务快照/checkpoint。
- 验收：取消策略、取消中断信号、worker 取消终态与扣费收敛、媒体 task action、工作流步骤 retry/pause、worker recovery 定向 12 文件/67 项通过；全量 Vitest 177 文件/901 项、类型检查、全源码 ESLint（0 错误/14 条既有 Canvas 警告）、生产构建、迁移状态 20 项 up to date、`git diff --check` 通过。构建后 `pnpm dev` 已恢复，3000 根路径 HTTP 200。未调用对话/配音/视频模型，未改动数据库数据或 schema。
- 接手：D 阶段完成。开始 E01 前确认现状：workflow run 持久化并发数但 runtime 每轮仅执行一个 runnable step，现有 workflow 模板多为单步骤或线性依赖；并行依赖调度与可见阻塞原因尚未实现。C11 费用台账/真实文本试运行及 E/F 仍未完成。用户约定模型验收前提醒切换 Codex 使用模型；视频/配音模型不得调用。

### E01 工作流独立步骤并行调度（2026-10-14）

- E01 已实现并勾选：`lib/workflow/scheduler.ts` 按成功前置依赖、稳定步骤顺序和 run 已冻结的并发值（限制 1–8）选择并行 wave，所有已派发步骤收敛后统一进入下一 wave。每个步骤的领取都事务性验证 run 状态和 lease；失败后直接及传递依赖步骤会持久化为 blocked，独立分支保留其完成结果。Inspector 显示等待的前置步骤和状态。
- 并行范围是独立 workflow steps；单个 batch provider 请求不会被包装成多个虚构请求。当前工作流多为单步骤/线性依赖，代码调度能力已验证，实际可并行程度由已配置依赖图决定。
- 验收证据：scheduler 定向 6 文件/29 项、inspector view model 1 文件/11 项；全量 Vitest 178 文件/908 项；`pnpm exec tsc --noEmit --pretty false` 通过；全源码 ESLint 0 errors、14 条既有 Canvas warnings；`pnpm build` 通过；Prisma 20 项迁移 up to date；`git diff --check` 通过。构建后已恢复 localhost:3000 的 Next dev；未调用对话/视频/配音模型，未重置数据库。
- 下一项 E02：按渠道/模型隔离并发槽位与请求速率；继续 E03–E15、F 与 C11/G 剩余项。用户已授权使用自动化/代码验收；未来用户参与验收前按约定提醒更换 Codex 模型。禁止调用视频或配音模型。

### E02 渠道/模型独立并发与速率槽位（2026-10-14）

- E02 已实现并勾选。媒体任务通过 Redis Lua 原子脚本按 channelId、model、providerKey、protocol 独立占用并发槽并记录固定 60 秒请求窗口；多 worker 共享同一限额。默认每组并发 1、每分钟 30 个新请求；可以设置 `MEDIA_PROVIDER_DEFAULT_CONCURRENCY` / `MEDIA_PROVIDER_DEFAULT_REQUESTS_PER_MINUTE`，或配置 `MEDIA_PROVIDER_LIMITS_JSON`：以 `channelId/model` 为键、`{ "concurrency": 2, "requestsPerMinute": 12 }` 为值。并发范围 1–32，速率至少 1/分钟；非法配置回退到有效默认值。
- 额度竞争会落库为 `waiting_quota`，UI 显示“等待模型请求名额”，通过限额后恢复连接或已提交 provider 阶段。继续已保存的 provider task ID 不消耗新请求速率额度；媒体取消会终止等待，不向 provider 发请求。并发租约每 30 秒续期、2 分钟过期兜底；provider 调用返回/失败都在 finally 释放占用。
- 自动证据：provider-capacity/任务 phase/recovery/timeout/Ark 与 AutoDL HTTP mock 等 7 文件/56 项定向测试通过；全量 Vitest 179 文件/914 项通过；TypeScript、全源码 ESLint 通过（0 错误、14 条既有 Canvas 警告）；`pnpm build` 通过；20 项迁移 up to date；`git diff --check` 通过。生产构建已恢复本项目 Next dev。没有真实 provider 或模型调用，数据库无变更。
- 下一项 E03：rate limit 自适应降低并发、恢复后逐步回升，并为调整设定上下限；然后继续 E04–E15、F 和 C11/G 未完成项。用户已授权自动验收；视频和配音模型仍禁用。

### E03 Provider 限流自适应并发（2026-10-14）

- E03 已实现并勾选：`provider-capacity.ts` 检出 provider 429/限流后，将该 channel/model 的有效并发目标减半，最低 `minConcurrency`；新目标不超过配置的 `maxConcurrency`，旧配置 `concurrency` 作为兼容别名。全局 `MEDIA_PROVIDER_MIN_CONCURRENCY` / `MEDIA_PROVIDER_DEFAULT_CONCURRENCY`，或 `MEDIA_PROVIDER_LIMITS_JSON` 中的 `minConcurrency` / `maxConcurrency` 可设边界。
- provider 成功返回后，只有经过限流冷却（60 秒）且至少距上次扩容 30 秒才把并发加 1，逐步回到上限；多 worker 的状态由 Redis 原子维护，各模型互不影响。自适应记录暂时不可读写时，不会改变 provider 结果及任务既有处理。
- 自动验收：capacity 定向 7 项通过（限流减半且尊重最小值、成功后受冷却/步长约束、不同模型隔离）；全量 Vitest 179 文件/916 项通过；TypeScript、全源码 ESLint 通过（0 errors/14 条既有 Canvas warnings）；生产构建通过；20 项迁移 up to date；`git diff --check` 通过。没有进行真实 provider 或模型调用，无 schema/data 改动。
- 下一项 E04：让当前编辑对象/手动重试提升优先级，同时确保项目间公平，避免大批量独占额度；随后继续 E05–E15、F、C11/G 剩余工作。用户已授权自动验收；禁止配音或视频模型。

### E04 交互优先级与项目间公平队列（2026-10-14）

- E04 已实现并勾选：单项编辑/用户即时请求设为 interactive 优先级 2；显式手动重试优先级 1。普通恢复任务优先级以 200 为基础，批次以 100 为基础，再加项目当前 pending 数。BullMQ 使用较小数值优先，因此大批次后续任务不会永久压住其他项目新到的工作。
- `lib/queue/media-fairness.ts` 通过 Redis Lua 对 job ticket 和 project pending count 做原子增减，避免并行批次插入发生计数竞争。job active、成功取消、enqueue 失败时释放占位；job ticket 七日过期兜底。`media-queue` 在真正 reserve 前先按 queueJobId 检查 BullMQ 现存 job，保持重复入队幂等。
- 自动验收：队列、动作与提交相关 3 文件/17 项通过；完整 Vitest 179 文件/919 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；全源码 ESLint 0 errors/14 条既有 Canvas warnings；`pnpm build`、Prisma 20 项迁移状态、`git diff --check` 通过。构建后 localhost:3000 返回 HTTP 200。无模型请求和数据库迁移/数据改动。
- 下一项 E05：让缓存指纹包含源版本、提示词/Agent 配置、模型参数与参考素材等所有影响输入；继续 E06–E15 和 F、C11/G 剩余项。视频/配音模型继续禁用。

### E05 工作流产物缓存指纹（2026-10-14）

- E05 已实现并勾选：新增 `lib/workflow/cache-fingerprint.ts`，以格式化版本、规范化对象键的 SHA-256 键绑定真实 prompt/template hash、来源和范围、channel/model、Agent/production configuration snapshot、schema/生成参数及参考素材身份。URL 不进数据库缓存键输入，先转成 SHA-256；assetId、storageKey、内容 hash、MIME、角色也都参与。
- 原著 chunk/merge、分集切分、改编原文笔记已使用新指纹；原创续写 key 增补策划包内容、上一集正文 hash、大纲、提示版本、locale、模型参数和当前生产配置快照。变更输入会错过旧缓存，旧 artifact 保留；校验通过的同输入内容仍可复用。Storyboard Director 原有缓存键继续绑定场景快照、来源、资产视觉规范、模板、schema、模型、locale 与生产配置。
- 验收：workflow-cache-fingerprint 测试检查字段任一变化都会失配、对象顺序稳定及签名 URL 仅 hash；原著分析、适配笔记、分集切分、原创续写、分镜导演定向测试通过。全量 Vitest 180 文件/929 项；TypeScript、全源码 ESLint 0 errors/14 条既有 Canvas warnings、`pnpm build`、20 项 migration status、`git diff --check` 均通过。无模型调用或数据库变更；构建后服务已由当前项目恢复。
- 下一项 E06：审查剩余工件复用入口，只接受输入一致且通过校验的结果，并显示复用原因与版本；继续 E07–E15、F 与 C11/G。

### E06 缓存结果校验与复用追踪（2026-10-14）

- E06 已完成并勾选。分集切分缓存现在必须通过 schema 与当前原文语义边界校验；伪造、过期或边界无法落片的缓存将触发新的文本模型请求。原著分析的当前运行缓存与历史运行结果，及改编笔记缓存，均只在输入指纹一致且 schema 有效时复用。Storyboard Director 和原创续写保持其缓存 hash/schema/业务语义校验，再写复用记录。
- 被复用结果会形成独立的成功请求事件：持久化 request ID、冻结输入或来源摘要、SHA-256 输入指纹、模型渠道与模型、关联产物、复用原因、`workflow-cache-v2` 或具体生产生成版本、提示词版本及其摘要。运行追踪拼成 workflow-request span，Studio 属性面板用中文显示复用与版本字段；原媒体/工作流终态及既有事件兼容。
- 定向验收 6 文件/26 项通过，涵盖有效命中、错误分界重新请求、输入指纹/产物关联/复用元数据以及时间线字段翻译。全量 Vitest 181 文件/932 项、`pnpm exec tsc --noEmit --pretty false`、全源码 ESLint（0 错误、14 条既有 Canvas 警告）、`pnpm build`、Prisma migration status（20 项 up to date）、`git diff --check` 全部通过。构建后 `pnpm dev` 已恢复，`http://localhost:3000` 返回 HTTP 200。
- 本轮未调用对话、配音、视频或图像模型，未修改/重置数据库，保留所有既有未提交改动和工作数据。
- 下一项 E07：进一步收窄单场剧本及角色/场景/道具修改的产物失效范围；随后继续 E08–E15、F 与 C11/G。用户已要求以代码与自动化验收为主，无需逐项 UI 点击；禁止配音和视频模型调用。

### E07 精准失效分镜与媒体（2026-10-14）

- E07 已完成并勾选。剧本来源指纹按镜头/片段内容及提示字段追踪，单场修改不会因其他剧集原文变化而使不相关镜头过期；旧任务继续使用旧版指纹规则兼容。角色、场景、道具资料、视觉设定与已选择参考图变更，通过镜头中精确的角色/场景/道具引用定位受影响镜头，只标记相关分镜、已关联媒体和对应剧集的渲染状态。
- 来源指纹纳入被引用资产资料及已选外观/图片的稳定身份；签名 URL 仅纳入 hash。失效信息记录在关联媒体元数据中，已有元数据和其他未受影响字段保留。
- 自动验收：本轮复跑全量 Vitest 182 文件/936 项通过，覆盖新旧指纹兼容、剧本/提示及素材变化判定、引用关系匹配和媒体/剧集定向失效。此前此代码版本的 TypeScript、全源码 ESLint、生产构建、20 项迁移状态及 `git diff --check` 均通过；本次没有重置数据库或调用模型。页面项目与当前登录用户不匹配，未记录人工页面操作证据。
- 下一项 E08：让结构/语义校验失败只修正受影响片段，并保留其他有效结果；继续 E09–E15、F 与 C11/G。视频与配音模型保持禁用。

### E08 局部校验修正与有效结果保留（2026-10-14）

- E08 已完成并勾选。Storyboard Director 将每个场景作为独立请求、检查点和产物；结构/语义错误反馈到同一场景的定向修正请求，最终审查也只重修有 blocking/major finding 的场景及相邻边界场景。其他场景的已通过结果和检查点保持复用，不会因为单个场景错误而重做整集。
- 新增自动回归：双场景输入中，第一场景的对白时长校验失败并触发一次定向修正，第二场景只生成一次；两者均保留最终产物。没有调用真实对话或媒体模型。
- 验证：新增用例所属测试文件 5 项通过；全量 Vitest 182 文件/937 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；全源码 ESLint 0 错误、14 条既有 Canvas 警告；生产构建通过；Prisma 20 项迁移 up to date；`git diff --check` 通过。构建前停止共享 `.next` 的 Next dev，构建后重新启动，localhost:3000 返回 HTTP 200。数据库未重置。
- 下一项 E09：核对分析、剧本等文本步骤的输入预算、分块/分层摘要、原文引用与顺序；继续 E10–E15、F 与 C11/G。视频和配音模型继续禁用。

### E09 按任务限制上下文与保留原文范围（2026-10-14）

- E09 已完成并勾选。长篇剧集角色/场景/道具分析由整段输入改为最大 12,000 字符的连续原文块；每个角色分析与地点/道具分析请求有独立 request ID、原文 start/end 范围、指纹、事件和 prompt trace。候选资产库只传入该块实际提及的名称/别名。
- 各块结果按原文顺序合并，角色别名/证据及资料字段保留，场景/道具摘要事实去重合并；原始分块和引用证据仍有范围可追溯。已有原著分析、改编笔记、分集边界和超长剧本分块/分层汇总路径保持有效。
- 新增 `parser-runtime.test.ts`，以模拟请求验证两段长文本产生四个不同请求、每次上下文不超上限、范围连续无丢失、实体顺序保留、按块筛选资产和 prompt trace 关联；没有真实模型调用。
- 验证：全量 Vitest 183 文件/938 项通过；TypeScript 通过；全源码 ESLint 0 错误、14 条既有 Canvas 警告；生产构建通过；Prisma 20 项迁移 up to date；`git diff --check` 通过。构建后 Next dev 已恢复，localhost:3000 返回 HTTP 200。未执行配音/视频模型或数据库重置。
- 下一项 E10：检查分析、剧本、资产、分镜、提示词、声音与媒体生成是否能按任务配置模型和参数，排查设置显示与真实执行不一致；继续 E11–E15、F 与 C11/G。配音/视频模型保持禁用。

### E10 分生产 Agent 与媒体任务配置模型/参数（2026-10-14）

- E10 已完成并勾选。已注册文本生产 Prompt 均由配置 Agent catalog 单独呈现；实际 structured/text 请求边界根据 `prompt.agentId` 读取发布快照中的 channel/model、temperature、校验修正次数、模板和备用模型，凭证仍由服务端权限查询。导演生成/复核/修复、视频提示、资产提示等制作 Agent 使用独立 `production_*` 身份，不共用同一配置项。
- 图片、视频、配音等媒体执行保留各自任务入口选定的 channel/model 和明确参数；服务端按被选模型/渠道能力检查参数并映射真实 provider 请求。比例、分辨率、时长、参考素材/音频等运行设置作为有效请求参数，而非仅保存页面状态。运行快照和追踪记录模型、参数及来源。
- 验证证据：完整 Vitest 183 文件/938 项通过，其中 production request route/mock 覆盖普通与 production Agent 身份、模型/渠道/temperature 实际注入、配置快照并发隔离、fallback 原因及鉴权错误不切换；媒体 provider/参数 capability 测试覆盖真实请求映射与不支持参数拦截。TypeScript、全源码 ESLint（0 错误、14 条既有 Canvas 警告）、生产构建、Prisma 20 项 migration status、`git diff --check` 均通过。无视频或配音模型调用。
- 下一项 E11：增强备用渠道切换前的能力/价格/参考素材兼容检查和不可静默丢弃保证；继续 E12–E15、F 与 C11/G。音视频模型继续禁用。

### E11 备用渠道能力、价格和输入兼容（2026-10-14）

- E11 已完成并勾选。备用渠道只在可重试的瞬时故障且尚无输出时切换，最终 trace 记录 fallback model/channel、触发原因、token 使用和来源版本。结构化输入继续使用 fallback 自身实际能力支持的 JSON 模式；运行时比较主备模型在 `text` 能力下已配置的单位价格，trace 标记 same/different/unknown，不伪造缺失价格。
- `resolveEpisodeTextProvider` 返回已发布模型的参考图片能力。带参考图的请求若备用模型能力为否/未知，返回 `PRODUCTION_FALLBACK_INCOMPATIBLE:REFERENCE_IMAGES` 并保持主请求失败；不会静默丢弃图像输入。该错误归类为参数不兼容。执行追踪面板翻译并展示备用价格兼容状态。
- 验证：production request、provider failure classification、Studio trace view-model 3 个测试文件/32 项通过，覆盖 transient fallback、主备价格不同和未知、能力不兼容时不发第二个 HTTP 请求、原因及价格状态追踪；TypeScript 与改动 lint 通过。未发起任何模型或媒体请求。
- 下一项 E12：批量提交前集中校验必填输入、模型参数、参考素材和额度，展示所有阻塞项后才允许派发；继续 E13–E15、F 与 C11/G。视频和配音模型保持禁用。

### E12 批量提交预检与阻塞收敛（2026-10-14）

- E12 已完成并勾选。新增镜头批量预检 API，由服务端按当前用户重新验证项目/镜头访问、媒体渠道及模型、提示词、模型能力参数、参考帧/素材、首尾帧模式、重复目标和进行中任务；批量对话框在派发前集中显示每个镜头的阻塞原因。图片与视频批量提交路由在创建任务前再次运行完整预检，只要有任何阻塞就返回 409 和全部阻塞项，不创建、不入队任务；通过的每项仍由原任务创建路径做最终校验及平台额度冻结。
- 预检读取已配置的渠道/模型计费单价和用户可用余额，汇总批次所需额度；价格未配置时标记未知，不伪造费用或余额。渠道服务商的实际余额没有通用只读协议，预检不会发模型请求；该余额显示为不可预查，worker 仍按原队列限流/额度等待和服务商错误处理执行。
- 自动验收：全量 Vitest 185 文件、945 项通过；新增预检计费与服务端阻塞不派发覆盖；TypeScript 通过；本轮改动文件 ESLint 通过；`git diff --check` 通过；Prisma migration status 为 20 项 up to date；`pnpm build` 通过。构建前已停止共享开发服务，构建后重启，`localhost:3000` 返回 HTTP 200。未调用任何文本、图像、视频或配音模型，未修改/重置数据库。
- 下一项 E13：补齐预计请求数量和费用展示（无价格时明确未知）；继续 E14、E15、F 与 C11/G 未完成项。按用户要求继续以代码/自动化验收为主，不调用视频或配音模型。

### E13 批次预计请求量与费用提示（2026-10-14）

- E13 已完成并勾选。批量镜头预检返回当前可提交的 provider 请求数：图片按镜头任务数、视频按实际分段数；镜头工作台同时显示可提交视频请求总秒数。计费价格已配置时，按真实计费单位汇总本平台即将冻结的额度并与可用余额比较；没有价格时费用显示未知，不显示 0 或伪精确金额。UI 明确区分本平台额度冻结、服务商实际费用未知以及无法通用预查的渠道余额/速率名额。
- 定向验证 4 个测试文件、14 项通过（新增请求量/计费汇总和阻塞时不派发测试）；TypeScript 与本轮改动文件 ESLint 通过；`pnpm build` 通过；构建后开发服务已恢复，`localhost:3000` 返回 HTTP 200。E12 完整验收同轮全量 Vitest 185 文件/945 项通过，Prisma 20 项迁移 up to date；E13 的小幅展示改动后复跑了定向测试、类型、lint 和生产构建。没有调用图像、视频、配音或对话模型，没有修改数据库。
- 下一项 E14：项目/批次预算上限、实际消耗和剩余预算；预算不足时阻止派发。继续 E15、F 与 C11/G 未完成项。

### E14 项目/批次媒体额度预算（2026-10-14）

- E14 已完成并勾选。新增 `MediaBudget` 按项目或批次持久化平台额度上限；制片控制台显示项目上限、已结算额度、活动任务冻结额和剩余额度，镜头批量提交可设置本批上限，并在提交后回显批次额度统计。批量预检将请求费用同时和用户余额、项目预算、批次预算对照，超限或预算启用但模型无计价时整批阻止派发。
- 每个媒体任务冻结额度时会在数据库事务中锁定适用预算、合计已结算使用和仍在冻结的任务，再检查本次请求；并行批次不能绕过预算。没有价格且已有预算的单项任务会以不可重试的计费错误终止，不发送 provider 请求。失败或取消任务仍沿用既有释放冻结逻辑。
- 数据迁移 `20261014130000_media_budgets` 已通过 `prisma migrate deploy` 应用，只新建预算表及索引/外键，不改写或重置既有数据；迁移状态 21 项 up to date。
- 自动验收：全量 Vitest 187 文件/954 项通过；新增预算汇总、超额拦截、未知价格、并发 reservation 规则、项目/批次 API 及失败任务不可重试测试；TypeScript、改动文件 ESLint、`git diff --check` 通过；此前全源码 ESLint 0 errors/14 条既有 Canvas warnings；最新 `pnpm build` 通过。构建后恢复 localhost:3000，HTTP 200。未调用任何图像、视频、配音或对话模型。
- 下一项 E15：重试前展示重做范围、预计计费部分和缓存复用/仅保存重试的区别；继续 F 与 C11/G 未完成项。

### E15 重试范围与额度预览（2026-10-14）

- E15 已完成并勾选。媒体重试确认前先调用用户范围内的预览 API，展示目标、请求数量、平台额度估算、可用余额和项目/批次预算剩余；未知价格明确显示未知，额度阻塞禁用确认。工作流步骤或整 run 的对话框列出受影响步骤与检查点范围。
- 修正真实保存重试路径：provider 输出检查点位于私有 `MediaTask.payload.providerOutput`，现在读任务时只派生 `hasSavedProviderOutput` 布尔值，不向 API 返回原始 provider 输出。预览和任务动作按这个持久状态跳过额外额度预留；重试只继续下载/保存。普通生成重试按新 retryCount 幂等冻结；预算/余额由实际重试 API 再校验，入队失败释放本次冻结。
- 自动验证：重试、检查点、预算、账务和队列 6 文件/31 项通过；全量 Vitest 188 文件/960 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；全仓 `pnpm lint` 通过，0 错误、14 条既有 Canvas 警告。首轮 lint 曾扫描 `.venv` 的 vendored JS 并报第三方错误，已在 ESLint 全局忽略中排除 `**/.venv/**`，保留项目源码扫描。`pnpm build`、`prisma migrate status`（21 项 up to date）、`git diff --check` 通过；构建后恢复开发服务，首页 HTTP 200。没有调用任何模型，没有修改/重置数据库。
- 保留工作区既有改动和验收数据。
- 下一步：继续 F01，核对模型/渠道、项目制作设置、Agent、工作流设置和运行中心的入口；然后继续 F02–F14、C11/G 未完成项。

### F01 设置入口与运行中心入口（2026-10-14）

- F01 已完成并勾选。核对全局 `ProductNavigation`：项目、AI 对话始终可达，管理员角色可达渠道管理。项目 `WorkspaceTopbar` 的桌面按钮和窄屏“更多操作”都打开共享 `AgentSettingsDialog`，并将当前项目、剧集、镜头范围传到制作配置面板。配置面板的 Sound / Agents / Workflow / Versions 标签分别覆盖生产声音、Agent、工作流与版本入口；默认模型设于偏好页。Studio 检查器的 Tasks 标签打开运行中心，支持请求/工作流操作和 Trace，Costs 标签展示费用。
- 页面沿用当前项目的 Button、Dialog、Tabs、DropdownMenu 和工作台检查器组件；没有增加第二套配置存储或绕过服务端权限接口。针对 API 权限和操作视图已有路由/视图模型测试；代码构建和 lint 可验证所有这些入口解析正常。
- 本轮验收：全量 Vitest 188 文件/960 项、TypeScript、全仓 ESLint 0 错误/14 条既有 Canvas 警告、生产构建、21 项迁移状态及 `git diff --check` 通过；开发服务恢复且 `localhost:3000` 返回 200。无模型请求。
- 下一步 F02：复核单镜头的本次设置覆盖、继承恢复、完整提示词和实际 provider 参数预览；完成后继续 F03–F14、C11/G 未完成项。

### F02 单镜头设置、继承和最终请求预览（2026-10-14）

- F02 已完成并勾选。镜头视频弹窗使用共享 `ProductionRequestEditor` 编辑本次声音策略覆盖，字段可恢复继承且不改发布配置；图片/视频预览由服务端编译并显示完整最终 prompt、来源、安全改写、模型能力与最终 provider 参数。发起任务时携带配置和请求指纹，服务端复核后才创建/派发；预览后提示/请求变化会拒绝旧预览。
- 定向分镜预览、生产配置执行和运行中心视图模型 3 文件/28 项通过，覆盖 preview 与实际任务提示/声音/参数一致、能力映射、旧指纹拒绝；文件 lint 通过。完整 Vitest 188 文件/960 项，TypeScript、全仓 lint、生产构建及 migration status 同轮通过；本轮没有真实模型请求。
- 下一项 F03：审查运行中心的服务端阶段事件与批次部分完成数量；之后继续 F04–F14、C11/G 未完成项。

### F03 服务端进度数量和部分失败（2026-10-14）

- F03 已完成并勾选。阶段导航新增完成/总数徽标，存在失败或阻塞时额外显示数量。写作和分镜按持久化 workflow steps 计数，资产、镜头、声音、交付按服务端媒体 task 状态计数；工作台 snapshot 在有活动任务时每 5 秒重新读取，隐藏页暂停，重新可见时立即刷新。阶段标签保留 status indicator，运行中心继续显示各媒体请求的执行阶段。
- 计数元素在窄屏导航中采用紧凑数字样式，导航本身保持水平滚动；中英文 accessible label 包含成功数、总数与失败/阻塞数。单个失败会显示为部分失败，而不是盖掉其他成功结果。
- 验收：stage-state 与 stage-navigation 定向 2 文件/24 项，全量 Vitest 188 文件/962 项、TypeScript、全仓 lint（0 错误/14 条既有 Canvas 警告）、生产构建、21 项 Prisma migration status、`git diff --check` 通过；开发服务构建后恢复，HTTP 200。无模型请求和数据库改动。
- 下一项 F04：复核等待状态所显示的具体前置步骤、额度、人工确认、队列/后台及 provider 原因；继续 F05–F14、C11/G 未完成项。

### F04 等待原因和服务端状态提示（2026-10-14）

- F04 已完成并勾选。媒体阶段把 queued 标为等待后台队列、`waiting_quota` 明确为等待模型名额；连接、发送、受理、生成、下载、保存使用各自持久化阶段。workflow `WORKFLOW_DEPENDENCY_BLOCKED` 显示具体等待步骤与状态，Trace 事件按其消息区分前置依赖阻塞和人工确认；provider 失败使用已分类错误和修复建议。
- 进度由服务端 workspace snapshot / workflow events / media task events 驱动。活动任务刷新取数据库记录；没有浏览器本地计时器假装模型进度。
- 验收：状态/标签/Trace 定向 4 文件/47 项通过；全量 Vitest 188 文件/963 项、TypeScript、全仓 ESLint 0 错误/14 条既有 Canvas 警告、生产构建、21 项 Prisma migrations、`git diff --check` 通过。构建后服务恢复，HTTP 200。没有模型调用或数据库改动。
- 下一步 F05：核对时间线的模型、有效参数、耗时、错误、重试原因、缓存、额度和产物字段；继续 F06–F14、C11/G 未完成项。

### F05 Trace 执行时间线信息（2026-10-14）

- F05 已完成并勾选。媒体 Trace 现在展示模型/渠道、执行阶段、异步 provider task ID、重试次数、失败阶段与错误、产物 ID、平台额度冻结和结算费用；有效参数使用白名单过滤，避免输出 prompt、参考素材和签名 URL。额度/费用查询同时限定当前 userId 和 Trace 下媒体 task ID。
- Workflow request event 按独立 requestId 汇总为子请求 span，展示目标对象、冻结输入和 hash、provider/model、关联产物、缓存复用原因与版本、提示词版本。Inspector 显示中英文事件与 span 类型，并按持久化起止时间计算耗时；未结束 span 标为进行中。窄屏详情保留滚动和断行，复用项目 muted/card 主题样式。
- 验收证据：新增 Trace Store 覆盖安全参数筛选、失败阶段、重试、产物和 user/task 范围账务查询；Inspector 覆盖持久化耗时和中英文属性。定向 2 文件/14 项、全量 Vitest 189 文件/965 项、TypeScript、全仓 ESLint（0 错误/14 条既有 Canvas 警告）、生产构建、Prisma 21 项迁移 up to date、`git diff --check` 全部通过。Next dev 先前残留的路由类型半写缓存经单实例 dev 重生成后恢复；首页返回 HTTP 200。未调用模型，数据库未修改/重置。
- 保留所有已有未提交改动和验收数据。
- 下一步 F06：关联历史结果与输入/配置版本并检查结果比较、选择与恢复；随后继续 F07–F14 和 C11/G。视频与配音模型保持禁用，自动化验收优先。

### F06 历史结果、冻结输入与版本比较（2026-10-14）

- F06 已完成并勾选。镜头候选网格提供图片/视频结果并列比较、预览、选用；每个有关联任务的结果可展开项目 Accordion 查看冻结提示词、provider/model、有效参数、输入/配置指纹和发布配置来源版本。参数经过白名单筛选，不包含参考素材 URL。
- 制作交付物 `VersionHistory` 对历史 payload 提供逐字段差异视图，并列当前与历史版本的输入来源、依赖指纹及安全摘要后的 prompt/config trace；保留已存在的服务端恢复操作（恢复为新草稿版本）。原著/剧集 source version 的既有选择/激活入口不变。
- 新增 shot snapshot 和 version diff 自动测试；定向 2 文件/9 项通过。完整 Vitest 190 文件/968 项、TypeScript、全仓 ESLint（0 错误/14 条既有 Canvas 警告）、生产构建、Prisma migration status（21 项 up to date）、`git diff --check` 全部通过。数据库未修改/重置，无模型请求。
- 下一步 F07：验证重生成失败时保留有效旧产物，并将生成成功状态与批准/选用状态分开；然后继续 F08–F14 与 C11/G。自动化代码验收优先，禁止调用视频或配音模型。

### F07 保留有效产物与显式采用（2026-10-14）

- F07 已完成并勾选。Storyboard 图片和视频任务请求固定 `deferredSelection`，worker 将成功生成结果保存为候选，不自动改写镜头当前 image/video asset；失败无输出，不进入资产关联路径。镜头工作台中候选成功状态与采用选择状态独立，只有显式“选用”操作通过项目授权 API 更新当前引用。
- 新候选和原采用结果同时保留，生成成功不会覆盖旧的有效版本；过期候选仍标记旧来源/配置，供复核。视频片段通过各自任务/segment 关系保持关联。
- 验证：媒体运行选择延迟、分镜图片/视频请求冻结及既有镜头引用不变、候选选择状态定向 3 文件/29 项通过；全量 Vitest 190 文件/970 项、TypeScript、全仓 ESLint（0 错误/14 条既有 Canvas 警告）、生产构建、Prisma 21 项 migration status 和 `git diff --check` 全部通过。未调用模型，数据库未修改/重置。
- 下一项 F08：增加失败列表原因/模型/阶段筛选与批量继续/新配置重生成；随后继续 F09–F14、C11/G。视频与配音模型保持禁用。

### F08 失败处理与批量操作（2026-10-14）

- F08 已完成并在实施计划中勾选。运行中心增加原因/模型/持久化阶段筛选、可继续记录勾选、批量继续确认；媒体请求逐项加载 retry preview，显示额度、余额和预算阻塞，任何被选媒体阻塞时禁止确认。继续沿用现有用户范围控制 API 与原任务输入/配置快照。
- “新配置重生成”对选择对象逐项读取后端预览，显示目标、影响数量、执行版本、配置来源、字段差异和可能费用，所有预览有效后方可提交；逐项独立 token/idempotency key，提交失败保留每条错误并继续后续目标。修复了刷新异常时批量继续忙碌状态未释放、批量重生成刷新失败时确认状态卡住的问题。
- UI 使用现有 NativeSelect、Checkbox、Button、Dialog；窄屏三类筛选自适应两列，动作区可换行，长对象/错误可断行并在内部滚动区域查看。此次依用户要求用代码和自动化验证，不等待手动逐项点击。
- 验证证据：定向 Inspector / retry preview / regeneration 3 文件/21 项通过；完整 Vitest 190 文件/971 项；`pnpm exec tsc --noEmit --pretty false` 通过；`pnpm lint` 通过（0 错误、14 条既有 Canvas warning）；`pnpm build` 通过；Prisma 21 项迁移 up to date；`git diff --check` 通过。生产构建前暂停项目 dev，构建后恢复，localhost:3000 HTTP 200。没有调用图像、视频或配音模型，也没有发起模型请求；数据库未修改/重置。
- 保留本工作区所有既有未提交文件和验收数据。
- 下一步：继续 F09 工作流编排视图和策略编辑，再完成 F10–F14；C11 真实文本 Agent 试运行仍需确认计费台账/费用证据，后续 G 项需持续回归。

### F09 可视化工作流与策略编辑（2026-10-14）

- F09 已完成并在实施计划中勾选。新增工作流编辑器，图示 `story-to-script`、`script-to-storyboard` 和实际 `episode-preproduction` 四步链；可启停步骤、勾选依赖、控制瞬时失败重试和最大尝试数。并发、请求超时、传输尝试和结构化修正使用原工作流策略控件。
- 新策略放入制作配置的 `workflow.templates`，按已有范围继承、草稿保存和发布。`createOrReuseWorkflowRun` 根据用户已发布快照应用步骤开关/边/重试策略，并把完整快照写入运行输入；旧任务/配置解析缺少该字段时默认空映射。用户通用工作流 API 不接受客户端伪造的注册模板步骤或并发值，配置读取、项目权限和写入间发布变化由配置 hash 拒绝。
- 动态前期制作若上游步骤已因现存产物而略过，则这条已满足依赖不会阻塞本次执行；如果用户显式关闭仍被执行步骤依赖的前置项，拒绝创建任务。未知步骤、空启用图、依赖缺失/循环/重复边均有自动验证或服务端错误路径。预发布的全图循环/产物需求审查由 F10 覆盖。
- 验证证据：配置契约/旧快照兼容、模板图校验、工作流创建路由及 store 应用冻结 5 文件/18 项通过；全量 Vitest 192 文件/979 项、`pnpm exec tsc --noEmit --pretty false`、全仓 `pnpm lint`（0 错误、14 条既有 Canvas 警告）、`pnpm build`、Prisma 21 项迁移状态、`git diff --check` 全部通过。构建后服务恢复、首页 HTTP 200。无模型调用；无数据库迁移、修改或重置。
- 保留工作区原有全部未提交改动。
- 下一步：实现 F10 发布前图校验（环路、缺失前置、产物契约）和运行编排版本快照；之后继续 F11–F14、C11/G。

### F10 发布校验与编排快照（2026-10-14）

- F10 已完成并勾选。对 pending 草稿发布时，服务端在配置事务中合并继承值并验证所有有效模板：模板和步骤需注册匹配；图不能有循环、重复/缺失依赖或全停用步骤；活动步骤要求的 artifact 必须由传递前置产物提供。任何校验失败都会中止发布/回滚事务，不改生效版本；UI 同步显示错误并禁用发布。保存无效草稿仍允许随后编辑修复。
- 注册模板声明 `requiredArtifactTypes`，生产四步前期链将剧本场景 → 分镜 → 台词分析 → 声音设计的产物要求编码为校验契约。工作流创建时记录匹配模板版本号、冻结配置、有效步骤定义、依赖、输出/输入产物契约的 `orchestrationSnapshot`。运行中心摘要显示模板版本；既有运行使用原持久化步骤和快照。
- 验收证据：模板图/产物需求校验、服务端不发布无效草稿、动态省略已完成前置、模板/配置快照和版本展示定向 5 文件/27 项；完整 Vitest 193 文件/983 项；TypeScript；全仓 ESLint 0 错误（14 条既有 Canvas 警告）；生产构建；Prisma 21 项迁移状态；`git diff --check` 均通过。构建后恢复开发服务并确认 HTTP 200。无需新增 migration；无模型请求、无数据库修改/重置。
- 保留工作区既有未提交改动。
- 下一步：完成 F11 模型/渠道统计和明确口径，再继续 F12–F14、C11/G。

### C11 Agent 试运行费用记录续验（2026-10-14，历史阻塞；后续已完成）

- 试运行 UI 已显示估算费用和台账记录 ID；无法可靠计算时按原因给出中英文说明。服务端只对当前用户可访问且已选中的文本渠道/模型查价；支持拆分输入/输出 token、总 token 和固定按请求计价，拒绝缺少必要 token 用量、负价、缺失组成或不支持的价格单位。估算通过 `UsageCost` 幂等 upsert 记录，元数据记录渠道和模型报告的 token 用量。
- 验证：`agent-test-cost.test.ts` 覆盖计价边界、未知原因、文本模型范围、台账与权限；Agent test-run route 测试覆盖会话用户、项目 scope、恶意额外字段拒绝和授权失败。加上 schema contract 定向运行共 3 文件/10 项通过；TypeScript 与改动文件 ESLint 通过。完整 Vitest 202 文件/1009 项、TypeScript、全仓 ESLint 和生产构建均已通过（lint 0 错误、14 条既有 Canvas warnings）。
- 真实文本试运行在 provider 建连前因可选文本渠道 API key 均缺失返回 `AGENT_MODEL_API_KEY_MISSING`；检查只比较凭据是否配置，未读取/记录密钥内容，没有发出模型请求。视频和配音模型未调用，数据库未修改/重置，无新迁移。故 C11 保持未勾选：真实模型输出、schema 校验、token trace 和费用入账的端到端证据仍需有凭据的文本渠道。
- 后续 HTTP/PostgreSQL stub 补充验收：真实 Next 试运行 API 与 `processWorkflowJob` 使用临时 PostgreSQL 项目运行；C11 API 返回通过 schema 校验的 stub 输出，写入 156 token trace 和估算费用 `0.000175` 的 `UsageCost` 记录。另一个 `story-to-script` workflow 完成并保存 7 个工件；长原著解析将两个文本块分成 4 个独立 request ID，持久化 8 条 running/succeeded 请求事件及 4 个 prompt trace 关联。总计 6 次 HTTP 请求均由本地 stub 返回，不是模型产物。
- 临时用户、项目、渠道、价格和台账按随机 ID 删除，并逐表确认无残留。该证据验证 API、工作流执行器、PostgreSQL 持久化和费用逻辑，不替代真实模型验收。C11 仍需有效文本渠道凭据与真实 provider 响应后才能勾选；视频及配音模型未调用。
- 构建前已停止项目 Next dev，构建后恢复并确认 localhost:3000 返回 HTTP 200；内置浏览器仍显示 localhost 连接被拒绝，因此不将新增 UI 的浏览器实际视检记为通过。G01–G04 已自动回归；本轮新费用估算 UI 的浏览器实际视检仍未完成。

### G01–G03 自动回归（2026-10-14）

- G01 定向回归覆盖原生声音能力限制、静音/后期字幕和声音快照、媒体重试以及工作流已完成检查点保留。
- G02 覆盖五层配置继承/单字段恢复、冲突比较、发布快照、服务端权限、实际模型参数映射和请求缓存指纹。
- G03 覆盖 provider HTTP 失败分类与限次重试、生成/保存失败分界、取消/暂停/恢复、provider task ID 恢复续查和重复提交边界。
- G04 自动生命周期测试覆盖页面共用 API、保存草稿与发布隔离、连续发布、恢复历史生成新版本、GET 刷新读取和 `resolveProductionConfiguration` 执行来源。另在真实 PostgreSQL 建立随机临时项目，完成上述保存/发布/恢复/重新解析；按 owner、专用 name、随机 ID 删除，复查无残留。
- 验收：G01–G03 专项 19 文件/119 项、G04 route-store 1 文件/1 项通过；全量 Vitest 202 文件/1009 项通过；TypeScript、全仓 lint（0 errors/14 条既有 Canvas warnings）、生产构建、`git diff --check` 全通过；Prisma 22 项 migration up to date。构建后 localhost:3000 HTTP 200。无模型调用、无迁移、未保留临时数据或重置数据库。
- G01–G05 已完成；G06 持续维护。C11 因当前文本渠道缺少 API key 保持未完成；F14/G07 对本轮费用估算 UI 的浏览器检查同样未完成。

### 当前工作区自动复验（2026-10-14）

- 全量 Vitest：203 个测试文件、1013 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；`pnpm lint` 0 错误、14 条既有 Canvas warning；`git diff --check` 通过。
- 重跑 `.backups/verify-c11-http-postgres-mock.mjs`：真实 Next API + 临时 PostgreSQL 项目 + 本地 HTTP stub 全流程通过；6 次 stub 请求、156 token trace、1 笔 `0.000175` 费用估算台账、story-to-script 7 个工件、长原著 4 个独立 request ID / 8 条阶段事件。脚本清理并断言临时用户、项目、渠道、价格和费用无残留；媒体任务数为 0。stub 结果不是模型产物。
- 数据库 Prisma 22 项 migration up to date；开发服务 `localhost:3000` 返回 HTTP 200。视频与配音模型未调用。仍只有 C11 未完成：本轮没有可用真实文本渠道凭据，未发起真实 provider 请求，不以 stub 证据勾选 C11。生产构建此前已有通过记录；本次复验没有修改应用代码。

### 当前工作区自动复验（2026-10-14）

- 全量 Vitest：203 个测试文件、1013 项通过；`pnpm exec tsc --noEmit --pretty false` 通过；`pnpm lint` 0 错误、14 条既有 Canvas warning；`git diff --check` 通过。
- 重跑 `.backups/verify-c11-http-postgres-mock.mjs`：真实 Next API + 临时 PostgreSQL 项目 + 本地 HTTP stub 全流程通过；6 次 stub 请求、156 token trace、1 笔 `0.000175` 费用估算台账、story-to-script 7 个工件、长原著 4 个独立 request ID / 8 条阶段事件。脚本清理并断言临时用户、项目、渠道、价格和费用无残留；媒体任务数为 0。stub 结果不是模型产物。
- 数据库 Prisma 22 项 migration up to date；开发服务 `localhost:3000` 返回 HTTP 200。视频与配音模型未调用。仍只有 C11 未完成：本轮没有可用真实文本渠道凭据，未发起真实 provider 请求，不以 stub 证据勾选 C11。生产构建此前已有通过记录；本次复验没有修改应用代码。

### F12 通知菜单分组上下文错误修复（2026-10-14）

- 用户点击全局执行通知按钮会触发 Base UI `MenuGroupContext is missing`。从开发服务浏览器异常栈定位到 `ExecutionNotificationMenu` 的 `DropdownMenuLabel` 没有处于 `DropdownMenuGroup` 内；通知 API 同期返回 HTTP 200，因此故障在弹层渲染而非通知读取。
- 将通知标题、通知列表和偏好选项分别放入项目现有 `DropdownMenuGroup`，保留原有按钮、通知项和菜单布局。新增中英文组件回归测试，以分组上下文断言每个菜单标签均位于正确分组中。
- 验证：定向通知组件测试 1 文件/2 项、完整 Vitest 204 文件/1015 项、TypeScript、改动文件 ESLint、生产构建及 `git diff --check` 通过。构建后恢复 Next dev；`/projects` 返回 HTTP 200。工作流 worker 仍运行。没有调用任何模型。

### 六种生产任务 Agent 接入全局管理（2026-10-14）

- 用户确认六种生产任务应作为 Agent 管理，并保留各自的提示词模板。原配置目录已有六个 `production_*` 条目，但通用描述过于宽泛；资产/剧本两个实际提示链路仍只带领域 Agent ID，六个条目的配置并未完整作用于所有真实请求。
- 为六种 Agent 定义独立职责、范围、验收标准、停止条件和质量检查提示，并在全局 Agent 编辑器展示其默认质量要求。分镜生成/审查/修正直接编译进各自的 Agent ID；视频提示词、资产提示词与剧本生成请求也映射到对应生产 Agent。资产视觉/剧本改编同时合并原领域 Agent 配置，任务 Agent 的同名字段优先。每项请求版本 hash 包含新的系统约束；发布的任务模板仍通过 `task_snapshot` 输入，领域模板所需变量继续可用。
- 镜头图片提示词编辑沿用 `storyboard_media_prompt_design`，不再误用结构化分镜生成模板。服务端 schema/语义校验仍由现有调用方负责；配置里的质量检查文字仅作为模型指令，未宣称自动执行。
- 验收：定向 8 文件/37 项、全量 Vitest 204 文件/1001 项、TypeScript、全仓 ESLint（0 错误/14 条既有 Canvas 警告）、生产构建、23 项 Prisma migration status、`git diff --check` 通过。没有数据库迁移或重置，也没有调用文本、视频或配音模型。开发服务继续运行且 localhost:3000 响应登录重定向；workflow worker 未停止。
- 当前没有待做的六 Agent 接线工作。该段记录形成时 C11 仍等待可用文本渠道凭据；其后已完成真实 provider 试运行和费用台账验收，后续工作按清单其他未完成项继续。
### 2026-10-14 Agent 回复与费用面板改进

- `studioWorkflowAgentSchema` 改为兼容 reply-only 与可选操作字段；normalizer 接受 `response/message/content/text`、`proposedOperation/action`、`target_id` 等常见别名并剥离额外字段。非法或缺失操作被清空，不从自然语言推断；schema 结构失败但模型确实返回文本时，工作台/试运行显示普通文本并标注结构未校验，绝不附带操作目标。空响应仍报错。
- 项目费用侧栏移除了密集的模型/渠道统计卡片，改由加宽的响应式统计弹窗展示明细表；表格列出模型/渠道、任务类型、请求量、成功率、耗时、限流、取消、费用及缓存复用。窄屏可横向滚动；逐条计费记录由 API 以 `(createdAt,id)` 键集游标分页，并防止追加重复记录。项目累计金额和计费用量使用按当前用户及项目范围完整聚合的数据库值，不再误用当前页面记录数。
- 中文界面枚举检查修复了费用记录中的 `Agent test run estimate`、`canvas_node`、`character_appearance` 等历史值；同时本地化时间线图片/视频、画布媒体版本标签及原著资料状态。未知费用枚举回退中文通用名，英文界面仍显示后端原文。
- 验证：定向 6 文件/21 项、全量 Vitest 209 文件/1021 项、TypeScript、全仓 ESLint（0 errors/14 条既有 Canvas warnings）、生产构建、Prisma 23 项 migration up to date、`git diff --check` 均通过。开发服务 `/projects` 返回登录重定向 HTTP 307。无模型请求、无迁移/重置。未做浏览器像素级手工视检。
- 没有勾选其他工作流清单项；旧工作区改动均保留。
