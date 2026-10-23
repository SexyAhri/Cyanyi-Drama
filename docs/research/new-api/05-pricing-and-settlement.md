# 05 价格、额度与请求结算

状态：定价保存、请求预扣、同步结算、退款及异步计价上下文核心路径已读；没有运行资金相关测试。

## 分清四类数据

| 数据 | 用途 |
| --- | --- |
| 模型价格与分组倍率 | 定义一次调用按什么规则收费 |
| 用户钱包额度 | 用户可支付的余额 |
| API Key 额度 | 对特定调用凭据设置的独立使用约束 |
| 订阅额度 | 套餐及周期内可用量，是另一种资金来源 |

额度内部使用整数 quota 表达，显示时再按单位转换。一次调用可能同时影响资金来源、令牌计数、用户/渠道用量和消费日志；这些记录不能当成一张账表理解。

## 同一个模型是否只需设置一次价格

**常规模型计价基本是这样：基础价格按全局计费模型名查询，而不是按渠道 ID 查询。** `GetModelPrice(name)`、`GetModelRatio(name)` 以及输入/输出/缓存倍率都以模型名查全局配置；渠道数增加不会自然生成一份新的模型价格。

例如下面使用虚构名称，且假设采用相同分组和普通计价：

| 客户端请求模型 | 选中的渠道 | 渠道实际发送的模型名 | 读取的基础价格 |
| --- | --- | --- | --- |
| `story-text` | 渠道 A | `vendor-a-model` | 全局 `story-text` 的价格 |
| `story-text` | 渠道 B | `vendor-b-deployment` | 同一份 `story-text` 的价格 |
| `story-text` | 渠道 C | `story-text` | 同一份 `story-text` 的价格 |

代码明确分开三个名称：`OriginModelName` 是客户端模型名，`UpstreamModelName` 是发给供应商的模型名，`BillingModelName` 是生效的计价标识。普通 `ModelMappedHelper` 修改上游名称，不会顺带把客户端名和计价名全改掉。因此，上游改名不等于必须给每个渠道重新定价；也不等于配置上游模型的价格后，所有任意别名都会自动继承。

计价名称解析还会处理已支持的模型修饰符、基础名和特定通配规则。这是明确的名称归一化逻辑，不是任意两个相近模型名都视为同一个模型。

仍需分清三类差异：

- 全局基础价格共用，不代表不同分组的最终售价一致；分组和用户分组的特殊倍率会参与计算。
- 异步插件可配置 `pluginKey::model` 形式的表达式覆盖；任务表达式还会处理映射模型回退，不能用普通文本路径概括全部计价。
- 对用户的销售价格不等于渠道采购成本。配置一份销售价，并不能得知每家供应商实际扣了多少钱。

### 与我们当前实现的准确对照

[ModelPrice 数据模型](D:/HomeCode/Cyanyi-Drama/prisma/schema.prisma:1371) 的唯一键是 `provider + model + capability + unit`，没有 channelId。因此同一供应商、同一模型和能力在多个渠道之间，本来就共用价格；不同 providerKey 下的同名模型则是不同价格配置。

若目标是“任何供应渠道接入同一个模型，都只配一次对用户的价格”，适合明确一个统一模型 ID：渠道保存其上游模型名和协议绑定，用户价格关联统一模型及计费规格。这个方向不需要先部署 New API 才能实现。

不能只删除 provider 字段便宣布完成：需处理同名不同模型、渠道别名、能力/分辨率/时长规格、旧价格冲突和历史任务快照；旧账目不能被新的映射重新解释。本轮只是记录设计方向，没有改价、改库或改执行逻辑。

## 管理员改价链路

前端入口为 `features/model-pricing`。`/api/option/model_pricing` 属于 root 路由，服务端支持读取、预览、转换预览和更新。

`UpdateModelPricing` 要求每个变更带预期版本，检查重复模型、版本冲突及价格合法性；底层在事务中更新相关 options，控制器对版本冲突返回 409，并记录改价审计。旧的单 option 更新也接入同一条价格修改路径，避免新旧入口采用不同校验。

价格既有普通倍率/固定价格，也有表达式和分层计价。复杂度用于覆盖多种供应商的收费规则，不代表我们的制作工具需要同样多的配置项。

## 请求与结算链路

`PrepareRequestBilling` 根据请求估算预留量，构造价格信息并建立 `BillingSession`。同一个请求在渠道重试之间保留计费会话；分层计价的分组倍率会根据最终选路调整，必要时先补预留，再发上游请求。

资金来源由 `FundingSource` 抽象为钱包或订阅。钱包预留在 Redis 路径使用 Lua 检查并扣减，数据库路径使用余额充足条件更新。缓存补偿失败会留日志；这些局部原子操作不等同于整个计费过程是一个分布式事务。

成功后按使用量及规则计算差额；失败调用最终退款路径。异步任务还会保存计费上下文，如模型名、倍率、表达式快照及用量事实，方便完成任务时结算与解释。

## 必须明确的实现边界

1. **不保证全部按实测 Token 结算。** `service/text_quota.go` 对缺失 usage 有估算输入 Token 的分支，`service/billing_usage.go` 区分原生、转换和估算用量来源；分层表达式计算失败时也存在返回预留额度的回退。接入前必须确定具体模型实际走哪条路径。
2. **同步结算分两步。** `BillingSession.Settle` 先提交钱包/订阅，再调整 API Key 额度。后一步失败会记错并标记已结算，避免把已提交资金误退。这里没有一个覆盖所有账务状态的外层事务。
3. **退款幂等依赖具体实现。** 同步会话通过进程内状态避免重复调用；钱包退款本身是加额度操作，代码明确不能随意重试。订阅退款则有 requestId 相关的幂等保护。
4. **批量持久化是额外取舍。** 开启批量更新时，部分 quota 差额先积累在进程内 map，再周期落库。源码阅读不能证明进程崩溃时这些差额一定可恢复。
5. **异步退款与标记更新也有顺序。** `RefundTaskQuota` 先退款、再清任务 quota；回写失败会告警。并发终态竞争有其他 CAS 保护，但不能据此推导全部崩溃窗口都达到 exactly-once。

以上是设计边界和应测试的路径，不是本次复现了线上丢账，也不是对项目财务安全作完整结论。

## 对我们的启发

保留 [model-charge.ts](D:/HomeCode/Cyanyi-Drama/lib/billing/model-charge.ts) 中的冻结记录、价格快照、幂等键、真实用量校验和成功结果先保存后结算；保留 [transaction.ts](D:/HomeCode/Cyanyi-Drama/lib/billing/transaction.ts) 的数据库事务与冲突重试。

可借鉴的是把“预留、实耗、退款、使用哪套价格、是否估算、为何待对账”显示完整，以及改价冲突提示。不能为了提高吞吐，未经测量就把账本改成进程内批量落库。

如果使用 New API 作为上游，网关的销售额度和我们的用户收费是两层账。需要明确用量来源与成本口径，避免把网关估算的 usage 当成供应商实测值。

## 尚未验证

Redis 故障切换、批量落库时进程崩溃、钱包成功而令牌失败、跨组改价、真实缓存 Token 和故障后的自动对账均未实跑。本模块不能作为计费正确性认证。

## 固定源码

- [全局模型价格与倍率查询](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/setting/ratio_setting/model_ratio.go#L360)、[计价模型名解析](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/helper/price.go#L66)
- [客户端名、上游名和计价名](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/common/relay_info.go#L850)、[渠道模型映射](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/helper/model_mapped.go)
- [插件计价覆盖](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/setting/billing_setting/tiered_billing.go#L107)
- [价格接口](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/model_pricing_config.go)、[价格版本与事务](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/model_pricing_config.go)
- [请求预扣](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/request_billing.go)、[资金来源](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/funding_source.go)
- [结算会话](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/billing_session.go)、[原子预留](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/quota_reserve.go)
- [文本结算](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/text_quota.go)、[用量来源](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/billing_usage.go)、[分层结算](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/tiered_settle.go)
- [批量落库](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/utils.go)、[异步账务](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/task_billing.go)
