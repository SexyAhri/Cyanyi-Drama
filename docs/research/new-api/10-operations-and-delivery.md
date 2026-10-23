# 10 运维、部署与交付

状态：启动/停机、系统任务租约、实例报告、Docker 和主要 CI/发布配置已读；没有部署或重跑 CI。

## 运行方式与数据依赖

一个 Go 宿主同时承载控制台、模型接口和后台逻辑。数据库、Redis、可选日志库是外部依赖。多实例还要协调配置、授权缓存和后台任务，不能只增加容器副本数便认为完成水平扩容。

`main.go` 初始化数据库与安装状态、授权、选项、日志库、Redis 和渠道缓存，启动同步和后台服务。实例报告会定期记录节点、版本、角色及资源状态，后台可查询实例列表。

## 系统任务如何避免重复执行

日志清理等系统任务使用数据库任务记录、active key 和按类型租约。调度器创建待执行记录，执行器尝试领取；心跳续租，失去租约后取消运行上下文。

状态更新会检查任务仍归当前执行器且租约有效，避免旧执行器在租约失效后继续写进度。过期租约有失败标记与清理路径。它与模型异步任务的轮询不是同一种任务机制，应分开理解。

## 停机与恢复边界

进程处理 SIGINT/SIGTERM，默认给 HTTP 请求 120 秒结束时间，随后保存启用的看板缓存。这是优雅停机机制，不是所有长流、内存额度和上游任务在任意强制退出下都能恢复的证明。

健康接口、容器存活、数据库可用和真实模型成功也不是同一层指标。正式运维仍需针对自己的流量做恢复和备份演练。

## 构建与发布

Docker 使用分阶段构建：Bun 编译前端，Go 构建包含静态资源的二进制，运行镜像使用较精简的 Debian 基础。构建和运行阶段的基础镜像有摘要固定。

主要 PR CI 定义了根 Go 模块、relaykit、tokenkit 的 vet/build/test，以及前端冻结依赖安装、类型检查和测试。该 CI 文件没有直接执行前端 lint 和正式构建；正式前端构建出现在 Docker/发布路径，不能把两个路径混成一个无遗漏的 PR 检查。

Docker 发布工作流还配置多架构镜像、构建来源信息、SBOM 和 cosign 签名。源码说明这些步骤被定义，未核对本次提交对应运行结果，也未检查仓库保护规则是否要求它们全部通过。

阅读到的测试包括路由重试、协议用量、任务退款竞争、权限和导出等边界案例；`e2e/doc_parse_test.go` 使用本地 HTTP 测试服务及内存数据库，不能称为真实供应商端到端验收。

## 部署示例与许可

示例 Compose 使用可变镜像标签和示例密码，并要求部署者调整。不能原样当成加固过的生产模板。固定发布版本、共用需要一致的密钥、正确设置安全 Cookie/代理、持久化与备份都要根据实际部署落实。

仓库 LICENSE 为 AGPLv3，NOTICE 另有修改版界面的署名和项目链接要求。学习架构与直接复制代码是不同的使用方式；当前研究没有复制实现代码进入本项目。

## 对我们的启发

[现有镜像发布工作流](D:/HomeCode/Cyanyi-Drama/.github/workflows/deploy.yml) 负责 main 推送后的构建和发布，还没有独立声明 PR 测试门禁。应优先把已有测试、类型检查与构建变成可重复的合并前检查，而非只依赖本地执行记录。

[现有 Dockerfile](D:/HomeCode/Cyanyi-Drama/Dockerfile) 是完整 Node 工程安装与构建流程。可评估分阶段构建和运行依赖裁剪，但需要同时照顾 Next、Worker、Prisma 与 FFmpeg；不能直接模仿单 Go 二进制的部署结构。

最有价值的运维借鉴是可见的 Worker/实例就绪状态、失败系统任务、请求诊断、账目对账和恢复演练。是否拆更多服务，应由实际容量与维护需求决定。

## 尚未验证

New API 的长期运行、峰值吞吐、多实例竞态、停机中的长流、数据库升级/回滚、备份恢复、镜像供应链产物及全部 CI 结果均未验证。不能据此给它或我们项目颁发“生产稳定”结论。

## 固定源码

- [启动与停机](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/main.go)
- [系统任务调度](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/system_task.go)、[数据库租约](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/model/system_task.go)、[实例报告](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/service/system_instance.go)
- [Dockerfile](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/Dockerfile)、[Compose](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/docker-compose.yml)
- [PR CI](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/.github/workflows/ci.yml)、[镜像发布](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/.github/workflows/docker-build.yml)、[可执行文件发布](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/.github/workflows/release.yml)
- [任务插件集成测试样例](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/e2e/doc_parse_test.go)
- [LICENSE](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/LICENSE)、[NOTICE](https://github.com/QuantumNous/new-api/blob/d032204733db31208f10bac118b6e683aab3bf29/NOTICE)
