# 04 请求中转与容错

状态：同步中转主循环、重试决策、路由事件与协议转换边界已读；未实跑跨供应商请求。

## 一次请求的链路

主要入口是 `router/relay-router.go`，普通文本请求经过系统压力检查、Token 认证、模型请求限流、分发中间件，再进入 `controller.Relay`。

```text
客户端请求
  → 身份 / API Key 限制 / 限流
  → 解析与校验请求
  → 准备计费与预扣
  → 按模型、分组、约束选择渠道
  → 准备所选分组的计价
  → 协议转换并调用上游
  → 成功：响应与结算
  → 失败：记录原因 → 决定停止或在预算内重试 → 失败退款
```

`controller/relay.go` 的外层循环受全局重试次数约束。`service/channel_select.go` 处理候选与自动分组；`service/relay_error.go` 将重试判断集中为明确的动作、原因和来源。

## 容错边界

| 条件 | 核心行为 |
| --- | --- |
| 严格会话亲和失败 | 停止自动切换，保留会话约束 |
| 单次渠道固定约束 | 抑制重试；不同固定模式有不同语义 |
| 显式不可重试错误 | 停止 |
| 状态码命中可重试规则 | 在外层预算内继续 |
| 自动分组 | 依据用户/令牌允许的分组和策略选择，不是无限跨组 |
| 上游/Key 健康异常 | 按健康策略和渠道开关处理，而非一律禁用 |

`DecideRelayRetry` 的特殊 channel error 分支先于剩余次数判断，但总尝试数仍由外层循环约束。不能只看单个函数就断言重试无上限。

是否已输出、能否安全重放，还涉及具体适配器及流处理路径。本次没有证明所有协议在输出之后都绝不重试，不能给出全局保证。

## 协议兼容的实际含义

`relaykit` 将 Chat、Responses、Claude Messages、Gemini 的转换独立出来，返回转换步骤、质量等级和未完整映射字段的诊断。

其说明将 Chat↔Responses 标为 `good`，多数其他组合为 `fair`，Claude↔Gemini 标为 `discouraged`，原因是经 Chat 两次转换更容易丢失字段。统一接口不意味着工具、图片、结构化输出、缓存用量和流事件全部等价。

主路由里仍有明确未实现的接口，包括文件、旧 fine-tunes 和图片 variations；Claude count_tokens 路由被停用，Gemini countTokens 也有拒绝处理。不能宣称兼容全部原生 API。

### 为什么很多新模型不需要单独开发

它主要适配的是协议和供应商差异，而不是为每一个模型名称写一套处理函数。已有协议可以承载很多模型，但能否执行还取决于请求端点、参数、认证、响应和 usage 是否符合约定。

| 上游情况 | 可能的接入方式 | 不能省略的检查 |
| --- | --- | --- |
| 新文本模型使用已支持的 OpenAI 风格接口 | 配置渠道地址、Key、模型及价格，必要时映射名称 | 必要字段、流事件、结构化输出和实际 usage 是否兼容 |
| Claude Messages、Gemini 等不同原生协议 | 对应适配器，或使用 relaykit 转换 | 转换是否保留工具、图片、缓存及协议特有能力 |
| 特殊路径、Header 或模型别名 | 已支持的自定义渠道/路由配置 | 配置能否表达完整请求及响应行为 |
| 视频、音乐、文档等异步任务 | 内置任务适配或任务插件 | 提交、查询、终态、产物、实际用量是否都实现 |
| 全新私有协议或没有 API 的服务 | 需要开发对应适配；无接口时无法直接中转 | 不是填写名称即可获得调用能力 |

`relay/channel/adapter.go` 的接口本身就区分文本、Responses、Claude、Gemini、图片、音频、Embedding、Rerank 等转换。高级自定义渠道仍会检查“此模型和请求路径是否匹配已配置路由”，匹配不到会报不支持。

对于我们，还必须分别确认“New API 能访问上游”和“我们的客户端会使用 New API 暴露的那种接口”。当前媒体分发有明确的协议注册表和特定任务字段，见 [媒体适配入口](D:/HomeCode/Cyanyi-Drama/lib/providers/media/registry.ts)。网关支持某个视频模型，并不自动让我们的首尾帧、参考音频、口型和恢复功能都兼容。

更适合借鉴的方向是：统一模型目录描述能力，渠道绑定协议及上游名称，执行层按协议选择适配器；普通兼容模型尽量配置接入，特殊能力由独立适配器处理。价格共用与协议兼容是两件分别验证的事。

## 可解释的失败记录

`service/request_policy.go` 记录每次尝试的渠道、分组、状态、错误、耗时、策略原因和健康动作，并限制事件数量。流式成功会检查正常结束及流错误，不能仅凭 HTTP 200 算成功。

这使运营人员能够区分“没有可用候选、鉴权错误、限流、重试耗尽、流中断”，而不是只看到生成失败。

## 对我们的启发

先把已有文本备用渠道、媒体任务恢复和限流策略的执行证据接入统一日志；再考虑按模型/能力配置候选池。重试必须沿用任务冻结的模型、能力和价格边界。

若额外部署 New API，需要明确哪一层负责重试，检查真实 usage 是否完整保留，并验证 JSON Schema、参考图、工具调用、长流中断及异步任务 ID。不能假设增加网关就自然解决创作质量或长任务稳定性。

## 固定源码

- [中转路由](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/router/relay-router.go)
- [请求主循环](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/relay.go)
- [渠道选择](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/channel_select.go)
- [重试决策](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/relay_error.go)
- [决策与流终态记录](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/request_policy.go)
- [协议转换矩阵](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relaykit/README.md)
- [适配器契约](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/channel/adapter.go)、[OpenAI 适配](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/channel/openai/adaptor.go)、[自定义渠道路由检查](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/relay/channel/advancedcustom/adaptor.go)
