# Cyanyi Drama · 1.1.1

Cyanyi Drama 是面向短剧与漫剧创作者的 AI 制作工作台。可以从一句故事梗概、一本小说或现成剧本开始，在同一个项目里写稿、管理角色与场景、设计分镜、制作视频、配音并导出 MP4。

**在线体验** [image.cyanyi.com](https://image.cyanyi.com)

[创作流程](#创作流程) · [本地运行](#本地运行) · [1Panel 更新](#1panel-更新) · [模型与费用](#模型与费用) · [生产部署](DEPLOYMENT.md) · [技术文档](#技术文档)

![首映剧场中的《雾港来电》和灵感片单](docs/images/home.webp)

**1.1.1 的写作工具**支持剧本分色、按场跳转和专注写作。保留原生纯文本编辑、撤销、选段讨论和双栏对照。界面可切换绯红夜场、极光蓝紫、青瓷晨光、宣纸朱砂四套主题，也支持中英文。

## 创作流程

### 1. 选画风，建项目

从首页进入画风片库，先看剧照和剧本，再点「用此画风创作」。登录后仍会保留所选画风。填写项目名称，按发布平台选择画幅、分辨率和单集目标时长。已有项目可以从「继续创作」返回。

| 画风片库 | 带入所选画风登录 |
| --- | --- |
| [![在画风片库浏览《第七感官》](docs/images/styles.webp)](docs/images/styles.webp) | [![登录后继续创建赛博科幻项目](docs/images/login.webp)](docs/images/login.webp) |

<details>
<summary>查看创建项目与剧本设定器</summary>

![新建项目时展开制作规格](docs/images/new-project.webp)

原创故事可以从「剧本设定器」选择题材、情绪、节奏和叙事视角，把设定带入导演助手。审核故事大纲、人物和逐集规划后再采用。导入小说时，先检查分卷和章节范围，确认后创建原稿，按需建立原著资料和发起改编。已有正文也可直接粘贴。

![剧本设定器中的叙事设计](docs/images/story-setup.webp)

</details>

### 2. 写剧本，按场修改

下面用演示项目《南城旧影》第一集《一盏河灯的去处》走一遍工作台。示例包含六场戏、十二个镜头、十五条台词。截图使用人工编写的草稿，图片、视频和声音仍待制作。

![从改编稿的场次导航跳到纸扎铺、青石巷或东渡口](docs/images/script.webp)

- 在行首写 `场次 1｜时长：18秒｜纸扎铺`、`第二场 青石巷` 或 `Scene 3 | Ferry`，目录会随草稿更新。点「场次导航」选择场次，光标会落到对应行。用方向键和 Enter 也可以跳转。
- 人物、道具、动作、对白和镜头提示会分色。选中一句台词，点「选段讨论」带入导演助手，确认内容后再发送。
- 点「专注写作」收起导航与侧栏。Esc 先关闭打开的菜单，再退出专注。仍可对照原稿、修改和保存。已有下游制作内容时按界面提示另存为新集。
- 未保存文本的场次导航和已整理的「场次」分开。完成修改后保存，再按需整理或拆镜，现有镜头不会随键入自动重排。

| 专注写作 | 双栏对照 |
| --- | --- |
| [![隐藏侧栏后在正文中切换场次](docs/images/focus.webp)](docs/images/focus.webp) | [![对照原稿核对改编台词](docs/images/comparison.webp)](docs/images/comparison.webp) |

### 3. 备齐角色、场景与道具

进入「资产」，按本集或缺图状态筛选。先核对宋禾、程叔的人物设定，再为纸扎铺、旧渡船票和河灯上传或生成素材。选好版本后，在需要它的镜头中引用。

![本集的两名角色、六处场景与六件道具](docs/images/assets.webp)

### 4. 拆镜，制作视频

在「分镜与视频」里检查场次顺序、景别、运镜、时长和台词。示例第一镜用八秒交代船票落进竹篓，第二镜转为近景。选中镜头可改提示词、补首帧，或上传已有视频。新结果先作为候选，确认采用后才进入成片素材。

![按场次浏览十二镜草案并编辑首镜的画面与运镜](docs/images/shots.webp)

「画布」提供另一种组织方式。关联镜头节点与工作台共用正式镜头数据。剧情连线用于梳理关系，需要将素材交给模型时再添加参考连线。

### 5. 校对声音，导出成片

在「声音」中核对说话人、台词和关联镜头。按制作方式保留视频原声、制作独立配音，或使用静音。导出前检查已采用的视频数量，点「去生成」返回缺失的镜头。补齐素材后用「快速成片」选择片段并合成 MP4，精调顺序、时长和裁剪可进入「高级时间线」。

| 台词与配音 | 导出前检查缺失片段 |
| --- | --- |
| [![核对宋禾的台词和第一镜的对应关系](docs/images/sound.webp)](docs/images/sound.webp) | [![快速成片列表显示十二个待补镜头](docs/images/export.webp)](docs/images/export.webp) |

## 本地运行

建议使用 Node.js 22.13 或更高的 22.x 版本、pnpm 11.7.0、Docker 和 Docker Compose。Web 使用 Next.js 16、React 19 和 TypeScript，数据存入 PostgreSQL 17，Redis 7 与 BullMQ 负责队列和任务事件。

### 安装与启动

在项目根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
docker compose up -d
```

首次运行时，将 [.env.example](.env.example) 复制为 `.env.local`。已有配置请保留。

```powershell
Copy-Item -LiteralPath .env.example -Destination .env.local
```

macOS 或 Linux 使用 `cp -n .env.example .env.local`。默认配置连接本机 Compose 服务，PostgreSQL 和 Redis 分别监听 5432 和 6379。建议在开始保存渠道凭据前设置随机的 `APP_SECRET`，后续保持不变。

Prisma CLI 读取进程环境和 `.env`，默认连接本机的 `cyanyi` 数据库。使用自定义数据库时，先在当前终端设置与 `.env.local` 一致的 `DATABASE_URL`，确认目标后再执行迁移。

```sh
pnpm exec prisma migrate deploy
pnpm db:generate
pnpm dev
```

在第二个终端从项目根目录启动后台任务进程。

```sh
pnpm worker
```

打开 [http://localhost:3000](http://localhost:3000)。全新数据库首次访问首页或登录页时，按「设置管理员账号」完成初始化。首位管理员创建后该入口关闭。Web 和 Worker 需要共用数据库、Redis 和应用密钥。只启动 Web 时后台任务会等待处理。

| 入口 | 用途 |
| --- | --- |
| `/`、`/login` | 画风片库、继续创作、登录与注册 |
| `/projects`、`/projects/:projectId` | 项目列表、剧集工作台和画布 |
| `/chat` | 独立对话与图片、视频生成 |
| `/admin` | 渠道、模型、计费和账号设置 |

## 1Panel 更新

1. 备份应用数据库和原有 `APP_SECRET`。复用 PostgreSQL 实例时，为本应用单独建库，检查 Web、Worker 的 `DATABASE_URL` 都指向这个库。保留原密钥、Redis 配置和端口映射。
2. 拉取同一版本的镜像，**重建 Web 和 Worker**。保留镜像默认入口，Web 使用默认命令 `pnpm start`，Worker 使用 `pnpm worker`。只拉取镜像不会执行迁移。
3. 两个容器日志出现 `[migrate] 数据库迁移已就绪。` 后，分别检查网站和任务处理。镜像默认初始化空库，已有迁移记录的库只应用新迁移。不会把开发机的项目、账号或配置复制到线上。

如果已有业务表却缺少本项目迁移记录，启动会停止。先备份并核对目标库和建表历史，按[升级排错指南](DEPLOYMENT.md#database-upgrades-in-1panel)处理。只有单独管理迁移时才在两个容器上设置 `AUTO_MIGRATE=false`，并在启动服务前完成迁移。

## 模型与费用

1. 在「模型渠道」配置协议、服务地址和凭据。使用网关时保留 OpenAI 兼容协议。使用[官方视频服务](docs/video-model-parameters.md#官方视频渠道)时选择对应厂商，核对自动填入的地址，只勾选已开通的模型。生产环境使用 HTTPS。修改接收凭据的地址或切换协议后需要重新填写密钥。
2. 在「计费与余额 → 模型价格」核对渠道已勾选的模型。常用模型自动带出参考价，已有手动价保留。视频可按分辨率、时长和声音模式组合定价。全站统一倍率默认 1，设为 0 后已定价的新请求在本站免费。未定价或已停用的规格仍会阻止调用。
3. 在项目中选择模型，检查钱包余额，再提交生成任务。可在「任务」查看进度、错误和可用的恢复操作，在「费用」核对每次请求的用量和金额。

| 能力 | 支持的计费单位 |
| --- | --- |
| 文本 | 每百万 Token 的输入、输出、缓存读取及可选缓存写入，或按次 |
| 图片 | 按次、按图片 |
| 视频与口型同步 | 按次、按秒、按分钟 |
| 配音与声音设计 | 按次、按秒、按分钟、每百万字符 |

请求前按单价快照预留预算。文本按实际用量结算，媒体按返回数量或实测时长结算。文本已返回但结构校验失败仍可能计费。媒体已生成、下载或保存失败时可从交付检查点恢复。应用钱包费用与服务商账单分别管理。细节见[模型与价格配置](docs/model-catalog-configuration.md)。

<details>
<summary>运行设置、长篇处理和第三方登录</summary>

- 全局 Agent 管理可调整提示词、模型、工具和上下文权限。保存草稿后需要发布才能应用到后续任务。已创建的任务继续使用当时的配置快照。
- 在「设置 → 运行设置 → 模型请求」选择「策划包资产并发数」并保存。每个新策划包可同时生成 1–8 批角色、道具和场景档案，默认 2 批。渠道余量充足时可试 4 批，遇到限流可调回 2 批或 1 批。并发越高，同时预留的费用可能越多。已提交的任务和断点续跑沿用原设置。
- 原著分析、长篇改编和 AI 分集会分段处理。用 `SOURCE_ANALYSIS_CONCURRENCY` 调节并发，`MANUSCRIPT_ANALYSIS_CONCURRENCY` 可单独覆盖原著分析。修改后重启 Worker。分集预览和候选改编稿需要人工确认。
- 邮箱验证码需配置 SMTP。可选的 GitHub、LinuxDO OAuth 回调分别为 `{APP_BASE_URL}/api/auth/oauth/github/callback` 和 `{APP_BASE_URL}/api/auth/oauth/linuxdo/callback`。
- 上线前配置独立的数据库和 Redis、随机强密钥及 HTTPS 站点地址。限制模型服务来源可设置 `PROVIDER_ALLOWED_ORIGINS`。完整变量见 [.env.example](.env.example)，生产运行方式见[部署指南](DEPLOYMENT.md)。

</details>

## 技术文档

| 主题 | 文档 |
| --- | --- |
| 模型 | [模型配置与定价](docs/model-catalog-configuration.md) · [文本协议](docs/model-text-protocol-contract.md) · [媒体恢复](docs/model-media-recovery-contract.md) |
| 工具与媒体 | [添加 Agent 工具](docs/adding-tools.md) · [媒体与任务](docs/media-integration.md) · [视频与声音参数](docs/video-model-parameters.md) |
| 维护 | [部署与升级](DEPLOYMENT.md) · [工作清单](docs/production-configuration-workflow-plan.md) · [验收与交接](docs/production-configuration-workflow-handoff.md) |

开发时用 `pnpm db:migrate` 创建迁移，更新数据库结构后用 `pnpm db:generate` 生成客户端。提交前可执行以下检查。

```sh
pnpm test
pnpm lint
pnpm exec tsc --noEmit
pnpm build
```

## 许可证

本项目采用 [Cyanyi Drama 个人使用许可证 1.0](LICENSE)。自然人可用于个人非商业用途。公司使用、客户项目、收费服务和 SaaS 等商业用途须事先取得版权所有者的书面授权。第三方依赖及素材遵循各自许可证。首页字体 Ma Shan Zheng 的授权见 [SIL Open Font License 1.1](licenses/ma-shan-zheng-OFL.txt)。
