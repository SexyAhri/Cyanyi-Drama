# 09 前端组织与交互状态

状态：前端基础设施及渠道、日志等代表页面已读；其他业务页面主要完成入口定位，未运行浏览器界面验证。

## 组织方式

`web/src/features/` 按业务划分渠道、模型目录、价格、密钥、用户、安全、钱包、订阅、插件、日志、系统设置等功能。页面组件、API 调用、表单处理、纯数据转换和测试尽量围绕业务聚合。

公共布局使用 `SectionPageLayout` 的标题、操作区、内容区等插槽。渠道页再组合表格、查询状态、弹框与筛选。统一布局有助于后台密度与滚动规则一致，但不能仅从组件名推导所有页面的窄屏交互已经正确。

主页、关于、法律信息、对话、Playground、排名等也有独立 feature。本轮没有逐页检查其全部交互，它们不属于已完成核心链路审查的范围。

## 服务端状态与本地状态

TanStack Query 管理请求、缓存、分页筛选和变更；Zustand 管理身份、通知及界面偏好等客户端状态。渠道查询把筛选和页码放入 query key，翻页期间可以保留上一份数据，同时区分初次加载和后台请求。

写操作在收到服务端业务成功后显示成功提示；渠道编辑还会根据权限处理敏感字段。服务端仍必须独立校验，前端删除字段不能作为安全边界。

`requireServerSuccess` 会把 HTTP 成功但业务 `success:false` 的返回转成错误。公共 Query/Mutation 缓存提供错误提示，业务自行处理错误时可避免再次提示。认证失败和普通查询失败也有不同处理。

## 登录刷新与请求重放

HTTP 层给请求附加身份，401 时按受控路径刷新并重试。刷新状态与多标签同步有专门代码；退出路径提供清理身份及查询缓存的方法，减少不同会话之间残留数据。

涉及一次性 Security Proof 的请求会提前刷新，并禁止在失败后按普通 401 流程重放。这个细节说明请求重试不能只看 HTTP 状态，还要考虑动作是否可重放。

GET 去重使用会话标识和查询参数组成键，但这只是请求合并；不能替代后端权限或业务写入幂等。

## 权限目录与可见操作

前端从服务端获取权限目录及当前用户权限矩阵，再决定可见操作；不会在每个页面复制一套完整角色规则。后端的资源/动作目录仍是权威，且实际访问需通过 API 检查。

日志导出则单独处理流式读取、取消及最终成功标记，不能完全交给普通 JSON 请求封装。

## 对我们的启发

值得学习的是统一后台布局、数据表和错误处理规则，以及“业务成功以后才给成功反馈”的状态约束。应继续复用我们现有组件，不需要为了借鉴布局而更换框架。

在渠道和模型界面上，建议明确区分统一模型、渠道绑定、协议、价格及可用能力，让管理员知道“模型已添加”和“模型可真实执行”之间还差什么。

## 尚未验证

没有对 New API 做桌面/窄屏截图、键盘与屏幕阅读器验证，也未测试断网、切换账号、所有弹窗的恢复或每个页面的错误状态。因此不能给出 UI 全面验收结论。

## 固定源码

- [渠道页面组合](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/features/channels/index.tsx)、[表格查询](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/features/channels/components/channels-table.tsx)
- [渠道写操作](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/features/channels/hooks/use-channel-mutate-form.ts)
- [页面布局](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/components/layout/components/section-page-layout.tsx)
- [查询和错误策略](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/lib/query-client.ts)、[业务错误识别](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/lib/server-error-message.ts)
- [HTTP 层](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/lib/http-client.ts)、[会话协调](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/lib/auth-session.ts)、[权限目录](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/lib/admin-permissions.ts)
