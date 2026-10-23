# 06 充值、订阅与兑换

状态：Stripe、Epay 入账及订阅/兑换核心路径已读。Creem、Waffo、Pancake 只确认路由与实现入口，未逐分支审查；所有真实支付均未验证。

## 业务边界与入口

前端分为 `wallet`、`subscriptions`、`redemption-codes`。后台路由分别管理充值订单、支付跳转、支付通知、套餐购买与兑换码。

付款成功、钱包充值、API 调用扣费是三个不同事件。订阅购买也不等同于钱包充值；它创建用户订阅实例，后续调用消耗相应额度。页面跳回成功地址不能代替可信回调入账。

## 充值主链路

```text
用户请求充值 → 服务端创建 pending 订单 → 请求支付服务
  → 支付通知 → 校验签名与事件 → 按本地订单定位用户/额度
  → 事务检查支付渠道、订单状态与钱包上限
  → 订单成功与钱包增加一起提交 → 同步缓存、记录日志
```

Stripe handler 调用 SDK 校验签名，区分 checkout 完成、延迟支付成功/失败及过期。普通完成事件还检查支付状态为 paid。共享完成逻辑先尝试订阅订单，再处理钱包充值。

Epay 回调先验签，`RechargeEpay` 在数据库事务中锁订单并检查支付渠道。已成功订单返回已处理；pending 才能入账。`creditTopUpQuota` 把钱包上限条件和余额增加放进同一次 UPDATE。

进程内订单锁只是并发优化，跨实例正确性主要依靠数据库中的订单状态和事务，不能仅靠内存互斥锁保证。

## 订阅与兑换的数据变化

| 路径 | 数据与控制 |
| --- | --- |
| 外部支付购买套餐 | `SubscriptionOrder` 成功时，在事务中创建 `UserSubscription`，并处理购买次数与用户分组 |
| 钱包购买套餐 | 事务内检查套餐、锁用户、扣钱包、创建订阅及成功订单 |
| 调用消耗订阅 | `SubscriptionPreConsumeRecord` 以 requestId 关联预扣，退款有对应幂等路径 |
| 周期重置 | 根据套餐重置周期与订阅时间推进，清理周期用量 |
| 套餐失效 | 处理有效期和用户分组恢复，不只修改页面徽标 |
| 兑换码 | 事务内检查有效/到期状态，条件更新 enabled→used，随后增加钱包 |

**快照需要按字段理解。** 完成订阅订单时会读取套餐并生成用户订阅数据；周期重置函数也接收套餐配置。不能从“有 UserSubscription”推导购买时的全部套餐规则从此完全冻结。若我们增加套餐，应先明确购买时、付款时、周期重置时分别使用哪版规则。

## 已观察到的边界

Stripe 的 `fulfillOrder` 在内部入账失败时记录错误并返回；外层 webhook 在正常解析分发后仍返回 HTTP 200。Epay 的入账错误路径则返回 fail。由此不能假定所有支付渠道都依靠支付平台重试完成自动补偿；需要单独验证失败补单和对账。

回调日志中存在记录原始载荷的路径。若借鉴实现，需要审查日志实际包含哪些客户信息、哪些人能读以及保留多久。本次没有查看真实客户数据。

未完成所有支付渠道的金额/币种一致性、乱序通知、并发失败事件、退款、拒付和漏单恢复审查，不能声称整个支付模块已验证安全。

## 对我们的启发

优先借鉴“订单状态与余额同事务”“可信回调决定入账”“重复通知可识别”“失败可补单且有审计”。这些原则比支付按钮数量更有价值。

目前没有证据表明我们的核心制作流程需要增加多家支付、推广返佣或复杂订阅。若以后需要商业化，另立明确需求和验收；本次研究不自动扩大实施范围。

## 固定源码

- [Stripe 通知与完成逻辑](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/topup_stripe.go)
- [Epay 通知](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/topup.go)
- [充值事务与钱包上限](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/topup.go)
- [套餐、订单、周期和预扣](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/subscription.go)
- [兑换事务](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/redemption.go)
