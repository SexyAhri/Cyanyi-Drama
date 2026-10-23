# New API 逐模块研究

研究日期：2026-10-16。对象：QuantumNous/new-api。本文档用于理解项目和比较设计，不代表已经接入 Cyanyi Drama。

后续实施入口：[统一模型接入与计价实施计划](D:/HomeCode/Cyanyi-Drama/docs/model-access-and-pricing-plan.md)。按用户要求参考设计、自行实现，先做统一模型与跨渠道共价，再完善协议、任务和渠道可靠性；当前仅完成计划编制，未开始实施。

## 固定研究基线

- 源码提交：`d032204733db31208f10bac118b6e683aab3bf29`，提交时间为 2026-10-16 14:45:17（UTC+8）。所有上游源码链接固定到这个提交。
- GitHub Releases API 本次返回的最新发布是 `v1.0.0-rc.44`，发布时间为 2026-10-12 21:42:01（UTC+8）。研究的 main 提交比该发布新，不能把本文所有实现都当成此发布版已经具备的功能。
- 对照项目：Cyanyi Drama，当前 HEAD `ad9e381`。开始研究时工作区干净。
- 方法：读取官方仓库、路由、前后端源码、数据模型、关键测试与发布配置；重点追踪真实调用路径。
- 本次没有安装或运行 New API，没有执行它的测试，没有调用真实模型或支付服务，也没有对其进行完整安全审计。源码里有检查，不等于本次已验证检查有效。

## 模块目录与阅读进度

“已整理核心路径”表示已经追踪主要入口、调用关系、状态变化及异常分支，不表示逐行审完所有文件。

| 顺序 | 模块 | 进度 | 重点 |
| --- | --- | --- | --- |
| 01 | [整体架构与首次初始化](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/01-architecture-and-setup.md) | 已整理核心路径 | 系统分层、启动、安装向导、配置边界 |
| 02 | [账号、会话与权限](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/02-identity-and-permissions.md) | 已整理核心路径 | 登录会话、权限矩阵、敏感操作、不同凭据 |
| 03 | [渠道、模型与密钥](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/03-channels-and-models.md) | 已整理核心路径 | 渠道配置、能力索引、多 Key、模型目录 |
| 04 | [请求中转与容错](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/04-relay-and-routing.md) | 已整理核心路径 | 选路、重试、亲和、协议转换、流式终态 |
| 05 | [价格、额度与请求结算](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/05-pricing-and-settlement.md) | 已整理核心路径 | 定价快照、预扣、用量来源、结算与退款 |
| 06 | [充值、订阅与兑换](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/06-payments-and-subscriptions.md) | 核心路径已整理；部分支付渠道仅定位 | 支付回调、重复通知、套餐周期 |
| 07 | [异步任务与插件](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/07-tasks-and-plugins.md) | 已整理核心路径 | 提交、轮询、终态竞争、产物读取 |
| 08 | [日志、统计与审计](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/08-logs-metrics-and-audit.md) | 已整理核心路径 | 个人/全站隔离、导出、诊断、统计口径 |
| 09 | [前端组织与交互状态](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/09-frontend-and-state.md) | 基础设施与代表页面已整理 | 页面分层、查询缓存、错误状态、权限显示 |
| 10 | [运维、部署与交付](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/10-operations-and-delivery.md) | 已整理核心路径 | 多实例任务、停机、CI、发布、恢复证据 |

每个模块都按“职责 → 前后端入口 → 数据与执行链路 → 异常和权限边界 → 对我们的启发 → 未验证项”整理。不是只按页面截图罗列菜单。

## 本轮重点：统一模型价格与广泛兼容

用户特别关注的两个问题已补充到 [05 模型价格](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/05-pricing-and-settlement.md) 和 [04 请求兼容](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/04-relay-and-routing.md)。

常规模型计价按全局计费模型名共用配置，渠道模型映射与计价身份分开；同模型不同渠道通常无需重复定价，但分组倍率、插件覆盖和实际规格可能不同。我们的当前价格按供应商、模型、能力组织，跨供应商的统一模型身份是需要进一步设计的差异。

广泛兼容来自协议适配与任务插件。已支持协议的新模型通常可以配置接入；新私有协议、特殊能力和异步生命周期仍要适配。网关支持某模型，不等于我们的所有生产功能自动支持它。

## 后续验证清单

模块文档已形成第一轮完整整理，但以下工作尚未完成：所有供应商适配器逐项验证、全部支付路径审查、每页 UI/无障碍验收、New API 本地构建与测试、真实模型/支付联验、并发故障注入、多实例与备份恢复实验。各模块保留了更具体的未验证项，不以文档完成冒充产品验证完成。

## 当前判断

New API 的主体是模型网关及运营管理平台，Cyanyi Drama 的主体是内容生产工作流。比较时应看渠道可靠性、计费解释、权限、运维与发布过程，不能以菜单数量判断谁更成熟。

目前值得重点借鉴的是：把渠道状态、每次重试、计费来源、后台任务与管理员操作变成可查询、可解释的运营能力。我们已有的事务账本、任务快照、受约束的备用渠道和媒体任务恢复应继续保留；是否需要额外部署 New API，要等接口兼容性与运维成本评估后再决定。

本轮只整理研究文档，不把建议记为已实现功能，不修改既有工作流验收清单。

## 官方来源

- [项目仓库](https://github.com/QuantumNous/new-api)
- [本次研究提交](https://github.com/QuantumNous/new-api/commit/d032204733db31208f10bac118b6e683aab3bf29)
- [本次查询到的最新发布](https://github.com/QuantumNous/new-api/releases/tag/v1.0.0-rc.44)
- [最新发布查询接口](https://api.github.com/repos/QuantumNous/new-api/releases/latest)（动态接口；上述日期是本次查询结果）

具体实现的来源分别放在各模块末尾。阅读结论以固定源码为准，官方 README 的功能介绍不能替代执行路径验证。
