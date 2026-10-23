# 03 渠道、模型与密钥

状态：渠道管理、能力索引、候选选择和多 Key 路径已读；未逐供应商实测。

## 职责与概念

渠道保存上游类型、地址、凭据和运行配置；模型名表示请求目标；分组参与访问和计价；`Ability` 将可用的分组、模型、渠道关联起来。模型元数据目录还保存展示信息，不能把目录中出现的模型当成某条渠道已经能调用。

前端主要是 `features/channels`、`features/models`；后台由 `router/channel-router.go`、`controller/channel.go`、`controller/model_meta.go` 管理；运行数据与缓存集中在 `model/channel.go`、`model/ability.go`、`model/channel_cache.go`。

## 配置到运行的链路

1. 管理接口执行角色/动作权限检查，渠道配置经过服务端校验。
2. 写入渠道及相关能力信息；管理操作会更新或重建渠道缓存。
3. 实际请求按分组、模型和额外约束形成候选集合。
4. 选择渠道后，从该渠道选择可用凭据，执行真实上游请求。
5. 检测和调用结果可触发健康状态变更，影响后续候选资格。

不是保存一个表单就能完成接入。模型映射、上游支持的协议、可用 Key、所属分组和健康状态都影响真实执行。

## 选择与凭据机制

`GetRandomSatisfiedChannel` 会按优先级降序分层；重试索引用于选择优先级层，同层按权重随机选择。全零权重有等权处理。该算法不是依据实时延迟自动选择最优渠道，也不能解释成严格轮流尝试所有渠道。

渠道有多 Key 随机/轮询模式、单 Key 状态以及禁用原因和时间。自动禁用需要满足相应策略和渠道开关；自动恢复也有成功测试与原禁用状态约束，不能描述成所有错误都会立即永久下线。

模型目录有上游同步预览、同步应用和缺失模型入口。新增目录项、增加渠道能力和设置价格是相关但不同的操作，应分别向管理员解释。

## 对我们的启发

现有 [channel-runtime.ts](D:/HomeCode/Cyanyi-Drama/lib/server/channel-runtime.ts) 对普通调用返回第一个 Key；[media-runtime.ts](D:/HomeCode/Cyanyi-Drama/lib/queue/media-runtime.ts) 的 Key 列表也明确截为一个。我们应先解释清楚配置多个 Key 的真实行为，再决定是否加入凭据健康、轮换和停用机制。

结构化文本已经存在受约束的备用渠道，见 [openai-structured.ts](D:/HomeCode/Cyanyi-Drama/lib/llm/openai-structured.ts)。因此建议是统一渠道和凭据的可观测性，不是笼统地“从零实现容错”。

对于已提交的图片/视频任务，原上游任务 ID 和凭据可能关联。不能把同步文本的任意切换机制直接套到媒体任务，否则可能重复生成或无法查询原任务。

## 尚未验证

未验证全部渠道适配器、真实 Key 轮换、多节点配置传播延迟、上游模型同步结果及自动恢复效果。只确认上述源码机制存在。

## 固定源码

- [渠道路由与权限](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/router/channel-router.go)
- [渠道管理](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/channel.go)
- [渠道与多 Key 数据](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/channel.go)
- [能力关联](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/ability.go)
- [候选分层与权重选择](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/channel_cache.go#L117)
- [健康处理](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/channel.go)
