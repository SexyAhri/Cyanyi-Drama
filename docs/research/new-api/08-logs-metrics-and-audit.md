# 08 日志、统计与审计

状态：日志查询/导出权限、路由诊断、性能结果分类及审计入口已读；未使用大数据集或实际浏览器验证。

## 先区分三类记录

| 类型 | 回答的问题 | 入口 |
| --- | --- | --- |
| 调用与费用日志 | 调用了什么、耗了多少、为何失败、如何选路 | `usage-logs`、`controller/log.go` |
| 性能与看板统计 | 模型成功率、时延、首字时间、输出速度、消费趋势 | `dashboard`、`performance-metrics`、`pkg/perf_metrics/` |
| 操作与安全审计 | 谁修改了价格/渠道、查看了密钥、改变了账号安全设置 | `middleware/audit.go`、`controller/audit.go` |

系统文本日志还服务于进程诊断。它们不应混成一个“日志列表”，也不能代替用户账本。

## 日志查询与权限链路

普通用户接口从认证上下文读取 userId，`GetUserLogs` 和 `StreamUserLogs` 都在数据库查询中加 owner 条件；不是让前端传一个用户 ID 自行过滤。

结果再按普通用户、管理员、root 分层整理。普通用户结果会去除渠道名称并限制额外诊断字段，管理员也不会直接拿到 root 专属诊断。查询和导出应保持同样的字段可见性。

查询支持时间、模型、Token 名、分组、请求 ID 及上游请求 ID 等条件；管理员另有用户和渠道条件。普通用户查询和导出存在时间范围限制，导出还需要服务端开关与权限。

## 导出如何判断成功

服务端逐条输出 NDJSON，最后单独写一条成功/失败结果，前端再处理导出内容。HTTP 200 可能早已发出，因此客户端必须读到最终成功记录，流中断不能显示“导出完成”。

每个用户限制一个并行导出；共享 Redis 时锁可以跨节点，没有 Redis 时只在当前进程内生效。锁有续期和过期机制；本次没有测试续期失败时的并行行为。

这是值得借鉴的真实异步状态设计：开始、传输中、完成和失败分别有证据，不能收到第一个字节就宣告成功。

## 统计口径与诊断

请求策略事件保存渠道尝试、重试原因、错误来源、健康动作及时间。性能统计另有 `ClassifyRelayOutcome`，区分成功、失败和不纳入样本。

例如用户主动取消、部分业务拒绝可以不计入上游健康失败；达到输出 Token 上限的 incomplete 在性能健康分类中可能算成功。这不意味着内容生成任务完整交付，更不代表分镜或角色连续性通过。运营看板必须说明统计口径。

审计既有通用中间件也有明确的业务动作记录，例如改价、修改渠道、读取密钥及账号安全操作。通用层会协调已记录标记以减少重复，但不能从有审计中间件推导每个业务字段都已完整审计。

## 对我们的启发

我们已有真实用量、费用与任务记录，下一步应通过 requestId/任务 ID 把它们串起来：排队、渠道尝试、开始输出、上游任务提交、产物保存和结算各自展示状态。

优先展示“重试了哪条渠道、为何停止、费用为何待对账”，并区分用户取消、供应商失败、配置问题和内容验收失败。不要只追加一个综合成功率。

导出可以借鉴统一过滤和终态校验；管理员查看与普通用户查看必须由服务端执行各自的范围和字段限制。

## 尚未验证

所有审计动作覆盖率、日志敏感字段泄露、大规模导出内存占用、导出锁故障、ClickHouse 查询一致性、各看板实际数据与图表准确性均未验证。

## 固定源码

- [日志接口与导出终态](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/log.go)
- [日志 owner 条件与字段过滤](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/log.go)
- [导出并发控制](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/log_export.go)
- [前端导出协议](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/features/usage-logs/api.ts)
- [性能结果分类](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/pkg/perf_metrics/outcome.go)
- [审计中间件](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/middleware/audit.go)、[业务审计动作](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/audit.go)
