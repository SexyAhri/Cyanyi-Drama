# 07 异步任务与插件

状态：任务提交、持久化、轮询、终态更新、产物授权及插件契约核心路径已读；没有运行模型任务或第三方插件。

## 职责与入口

同步接口主要在一次 HTTP 请求内返回内容；媒体和其他长任务需要单独维护任务 ID、状态、进度、用量和结果。New API 既有供应商专用路径，也有通用任务插件路径。

前端对应 `task-plugins` 与 `usage-logs` 的任务分类。主要后端是 `controller/relay.go` 的任务提交部分、`relay/relay_task.go`、`service/task_polling.go`、`model/task.go` 和 `controller/task.go`。

## 提交与终态链路

```text
检查原任务/渠道约束 → 估价与预扣 → 上游提交并解析结果
  → 写入本地任务 → 提交阶段结算 → 向客户端呈现结果
  → 后台轮询 → 条件更新终态 → 最终费用调整或失败退款
```

`executeTaskSubmissionWith` 在数据库写入成功前保持 `durable=false`；未持久化的错误会走退款路径。任务落库后，才结算并展示提交结果。上游任务 ID 与对外任务 ID 分开保存，后续查询不能用任意用户提供的 ID 绕过归属检查。

轮询和超时清理都可能改变同一任务。`UpdateWithStatus` 用旧状态作为 UPDATE 条件，只有赢得终态转换的处理者继续结算，避免两个进程都认为自己首次完成任务。实现还特别避免使用可能退化为插入的 GORM Save 路径。

超时任务按批次清理，并对历史退款边界作区分；不能因为旧记录仍有 quota 就一律补退。部分即时结果可按路由策略不保留，异步任务则需保留轮询/查询所需数据。

## 插件如何扩展

插件负责构造提交/查询请求、解析响应、呈现协议事件、报告用量事实和列出产物；宿主负责选路、实际 HTTP、持久化、轮询、计价与结算。

上传前会编译并检查元数据和导出函数；同 key/version 不允许以不同源码覆盖；后台提供版本、激活和 dry-run 入口。dry-run 只执行函数，不发送其生成的上游请求，不能当作真实接口验收。

插件 API 文档明确把当前契约标为 **unreleased**。一次请求会固定插件 generation，但后台轮询可能采用更新的活动版本，因此新版本需继续识别在途任务。这里的版本约束不是我们要求的“任务全程所有配置不可变”。

运行时有执行时限、并发和请求目标校验，但官方文档也明确不是严格的内存隔离边界。我们不应把“能运行 JS 插件”当成可以开放给任意普通用户上传代码。

## 产物读取与访问

普通任务查询会按用户与任务 ID 查找；管理员和带产物访问凭据的路径另有分支。插件产物由已保存任务数据投影，下载地址由宿主构造，不直接把供应商凭据交给客户端。

产物 capability URL 使用宿主签名，文档及签名构造表明它没有普通短时下载链接的到期字段；读取时仍检查任务/owner 等状态，轮换密钥会使旧签名失效。不能把它描述为默认短期授权，也不能无条件照搬到我们的素材分享机制。

## 对我们的启发

可以借鉴适配器契约：统一“提交、查询、标准状态、产物、用量事实”，让钱包与任务状态由宿主管理。我们已有媒体执行阶段、上游任务恢复、渠道限流和被冻结的输入，应在这些机制上统一供应商适配。

当前不建议直接引入通用 JS 插件市场。先把现有适配器接口和契约测试做好，通常能获得大部分维护收益，且无需增加热加载、权限及版本兼容复杂度。

## 尚未验证

上游已提交而本地未落库、落库后结算失败、节点崩溃、插件升级时在途任务、产物签名撤销及各供应商轮询错误均未注入验证。终态 CAS 不能替代这些完整恢复实验。

## 固定源码

- [任务提交与持久化顺序](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/relay.go#L468)
- [上游任务提交](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/relay_task.go)
- [轮询和超时清理](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/task_polling.go)、[任务条件更新](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/task.go)
- [任务与产物接口](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/task.go)、[产物签名](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/task_artifact_access.go)
- [插件契约与限制](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/docs/plugin-api/README.md)
