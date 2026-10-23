# 02 账号、会话与权限

状态：核心会话、鉴权和渠道权限路径已读；OAuth、Passkey、2FA 尚未逐提供商/设备验证。

## 先分清三种凭据

| 凭据 | 使用场景 | 关键区别 |
| --- | --- | --- |
| 浏览器登录会话 | 控制台登录 | 短期 Access JWT 配合 Refresh Cookie，服务端会话记录决定有效性 |
| 控制台个人访问令牌 | 程序访问管理 API | 有单独的访问范围目录、创建/撤销接口和审计 |
| 模型调用 API Key | `/v1` 等中转接口 | 关联调用额度、分组、模型限制、IP 及到期约束 |

不能把“API Token”笼统当成管理员登录凭据，也不能因为名称相近就共用权限判断。

## 前后端与数据入口

前端对应 `features/auth`、`profile`、`security`、`users`；路由集中在 `router/api-router.go`。会话核心是 `service/auth_session.go`、`service/auth_token.go` 和 `model/user_session.go`；授权策略位于 `service/authz/`，由 `middleware.RequirePermission` 落实到接口。

官方鉴权文档说明：浏览器 Access Token 默认有效 15 分钟并保存在内存；Refresh Token 使用 HttpOnly、SameSite=Strict Cookie，服务端保存摘要并在刷新时轮换。`ValidateLoginSession` 还会核对会话状态、到期时间、用户状态以及用户/会话版本。

密码、角色或安全因子变更会通过授权版本使旧会话失效。多实例共用数据库时，Redis 仍有部署差异：共享 Redis 可以传播撤销；独立 Redis 的陈旧窗口受会话缓存 TTL 限制；无 Redis 则回源数据库。不能宣称任何拓扑都瞬时撤销或全局限流。

## 权限如何落实

授权矩阵按资源和动作区分，采用 Casbin 存储策略。`Can` 先处理超级用户，再处理明确的用户覆盖规则，最后检查角色基线；未知权限和未初始化的普通授权路径默认拒绝。渠道权限进一步区分读取、运维操作、普通编辑和敏感编辑。

渠道密钥读取是具体例子：路由同时要求 root、关键操作限流、禁用响应缓存和二次安全验证。用户界面隐藏按钮只改善交互，真正限制发生在服务端。

这套资源/动作权限不能自动等同于任意对象的租户隔离。个人日志、API Key、任务等仍需要各自查询中的 owner 条件，后续模块分别核对。

## 异常与安全边界

刷新/登出的 Origin 检查受 `SessionCookieSecure` 配置控制：安全 Cookie 模式下启用；本地不安全模式下跳过。配置环境和部署方式会影响最终保护，不能只因源码有中间件就断言生产已正确开启。

路由存在注册/登录限流、验证码、OAuth、2FA 和 Passkey 入口，但本次没有完整追踪所有身份提供商，也未检验密钥轮换和并发刷新。以上不构成完整认证安全审计。

## 对我们的启发

我们当前以 USER/ADMIN 及对象归属校验为基础。团队运营需要出现时，可先细分“查看账目、维护渠道、修改价格、查看密钥”四类权限，并给敏感操作加可追踪的二次验证与审计。没必要为了对齐功能表一次接入所有登录方式。

优先借鉴会话撤销、权限在服务端执行、凭据用途分离；JWT 本身不是成熟度目标，现有服务端 Session 不需要仅为统一技术外观而替换。

## 固定源码

- [鉴权说明](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/docs/authentication.md)
- [会话服务](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/auth_session.go)
- [权限决策](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/authz/resolver.go)
- [权限中间件](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/middleware/auth.go#L410)
- [渠道权限与密钥读取](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/router/channel-router.go)
- [Cookie 来源检查](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/middleware/auth_origin.go)
