# 01 整体架构与首次初始化

状态：已阅读核心源码；未部署、未实跑。研究基线见[总目录](D:/HomeCode/Cyanyi-Drama/docs/research/new-api/README.md)。

## 职责与边界

New API 接收客户端模型请求，负责认证、选择上游、协议适配、额度结算及运营管理。它有对话/调试入口，也承接异步媒体任务，但不负责我们项目中的剧集策划、资产采用、分镜连续性或时间线创作。

该提交使用 Go 1.26、Gin、GORM；前端使用 React 19、TypeScript、Rsbuild 2、TanStack 系列、Zustand 和 Tailwind 4。不能沿用旧版本的技术栈介绍来描述这次研究对象。

## 分层与入口

| 层 | 源码入口 | 主要职责 |
| --- | --- | --- |
| 启动与宿主 | `main.go` | 初始化数据库、缓存、配置、授权、后台服务和 HTTP 服务 |
| 路由与认证 | `router/`、`middleware/` | 区分控制台 API 与模型 API，执行权限和限流 |
| 请求处理 | `controller/`、`relay/`、`service/` | 配置管理、中转、选路、计费、轮询和后台任务 |
| 持久化 | `model/` | 用户、渠道、额度、任务、日志等表及访问方法 |
| 协议转换 | `relaykit/` | 独立 Go 模块，处理协议数据与流事件转换 |
| Token 估算 | `tokenkit/` | 独立 Go 模块，负责 Token 计数相关能力 |
| 任务扩展 | `pkg/jsplugin/`、`plugins/tasks/` | JavaScript 插件运行时与内置任务适配 |
| 控制台 | `web/src/features/` | 按业务功能组织页面，通过 API 读取真实状态 |

前端构建产物嵌入 Go 二进制。关系数据库支持 SQLite、MySQL、PostgreSQL；日志库可以独立配置，代码也提供 ClickHouse 日志路径。Redis 和进程内缓存各有用途，不能把 Redis 简单理解为唯一数据源。

## 首次初始化的真实链路

前端 `setup-wizard.tsx` 将安装分成数据库检查、管理员账号、使用模式、确认初始化四步。使用模式包括自用和演示相关开关。

`GET /api/setup` 返回初始化状态、管理员是否存在及数据库类型。`POST /api/setup` 在服务端检查状态和输入，必要时创建 root 用户，再保存模式选项和安装记录。成功后前端转到首页；这个 handler 本身没有签发登录会话。

初始化检查依赖进程内 `constant.Setup` 和数据库中的 root/Setup 记录。`PostSetup` 的管理员创建、两个选项更新、安装记录写入没有被一个外层数据库事务包住；代码还会先设置进程内完成标记，再写安装记录。这里记录的是已观察到的提交顺序，未做并发或故障注入，不据此宣称已复现漏洞。

## 对我们的启发

我们适合借鉴安装流程的信息组织：管理员创建成功后，继续展示数据库迁移、Redis、Worker、模型与价格配置的就绪情况，让部署者知道还缺什么。

管理员创建本身保留现有实现：[initial-admin.ts](D:/HomeCode/Cyanyi-Drama/lib/server/initial-admin.ts) 用 `global` 安装单例主键竞争初始化资格，并把安装记录、用户与 Session 放在同一事务中。没有必要为了模仿向导而替换这层保证。

使用模式、充值入口和演示站限制属于产品选择，不应因为上游存在就全部加入我们的制作工具。技术栈也不构成迁移理由。

## 尚未验证

不同数据库的全新安装、失败回滚、多实例同时初始化、旧版本升级和前端实际交互均未运行。当前只确认源码设计与执行顺序。

## 固定源码

- [启动入口](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/main.go)
- [Go 依赖](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/go.mod)、[前端依赖](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/package.json)
- [安装向导](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/web/src/features/setup/setup-wizard.tsx)
- [初始化接口](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/controller/setup.go)、[安装记录模型](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/setup.go)
