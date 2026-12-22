# 视频声音与实际模型参数

视频任务默认使用项目内部的 `audioMode=full`，提示词包含对应镜头已有的对白、旁白、画外音、角色心声、环境声与动作音效。对白要求口型同步；旁白和心声来自画外，不驱动画面人物口型。字幕由后期合成。模型返回的原声在保存、剪辑和导出时保留；另行指定整集对白音轨时使用该音轨，避免两份对白叠加。

`audioMode` 是项目内部约定，各服务商只接收其实际接口支持的参数。

## 官方视频渠道

在「管理后台 → 模型渠道 → 新增渠道」选择带「视频」的厂商协议。确认地址，填入对应凭据，只勾选账号已开通的模型。下方列表来自本站支持的接口，保存时会校验格式，账号权限和余额以厂商实际返回为准。已有 OpenAI 兼容网关可继续使用。若同一模型还要直连，另建渠道即可。

模型 ID 决定[价格预设](model-catalog-configuration.md)，渠道协议决定向哪家服务提交请求。Sora 只保留兼容渠道的手动定价。Seedance 沿用原有火山方舟渠道。

| 协议与资料 | 已接入模型 | 凭据和使用限制 |
| --- | --- | --- |
| [可灵](https://kling.ai/document-api/api/get-started/authentication) | 3.0、2.6 | API Key 或 `AccessKey:SecretKey`。2.6 的 720p 只接受无声文生或单首帧 |
| [MiniMax](https://platform.minimax.cn/docs/pricing/overview) | H3、Highspeed、Lite、Max，海螺 2.3、2.3 Fast、02 | API Key。预设按中国区计价。海螺 1080p 只可选 6 秒 |
| [万相](https://help.aliyun.com/zh/model-studio/wan3-video-generation-api-reference) | 3.0，2.7 文生和图生，2.6 文生、图生和 Flash 图生 | 百炼北京区 API Key，支持北京区工作空间地址。3.0 参考图与首尾帧不能混用 |
| [混元](https://cloud.tencent.com/document/product/1823/137202) | hy-video-v1.5 | 腾讯云 TokenHub API Key。720p、5 秒 |
| [即梦](https://docs.volcengine.com/docs/jimeng-ai/jimeng-ai-video-generation-billing-instructions?lang=zh) | 3.0 文生、3.0 Pro | `AccessKeyId:SecretAccessKey`。接口正在下线，仅适用于仍有权限的账号 |
| [Vidu](https://platform.vidu.cn/docs/overview/pricing) | Q3 Pro、Turbo、Pro Fast | API Key。Pro Fast 需要一张首帧 |
| [PixVerse](https://docs.platform.pixverse.ai/pixverse-api-pricing-2394995m0) | V7、V6、V6 Max | API Key。站内图片先上传至厂商素材接口 |
| [Runway](https://docs.dev.runwayml.com/api/) | Gen-4.5、Gen-4 Turbo | API Key。Turbo 需要一张首帧 |
| [Luma](https://docs.agents.lumalabs.ai/guides/videos/generation/) | Ray 3.2 | Agents API Key。5 秒或 10 秒，参考价为积分换算估值 |
| [Pika](https://dev.pika.art/models/pika/pika-2.5/text-to-video) | 2.5、2.5 Keyframe | API Key。Keyframe 需要两张图片。配置来源白名单时还需允许 `https://upload.r2.pika.art` 上传站内素材 |
| [LTX](https://docs.ltx.io/pricing) | 2.5、2.3 各含 Fast 与 Pro | API Key。Fast 在 1440p 和 4K 下仅可选 6、8、10 秒 |
| [Grok Imagine](https://docs.grok.com/developers/model-capabilities/video/generation) | Video、1.5、1.5 Lite | API Key。多图参考最高 720p，1.5 支持首尾帧 |
| [Google Cloud Veo](https://docs.cloud.google.com/gemini/platform/models/veo/3-1-generate) | 3.1、Fast、Lite 的 001 版本 | 将地址中的 `PROJECT_ID` 换为项目 ID，填写可调用 us-central1 的 OAuth 访问令牌。到期需更新，未配置自动续期 |

分镜和聊天按模型能力提供可用的时长、分辨率及画幅。模型未提供画幅设置时由上游决定。需要原生声音时请选支持音轨的模型。提交后保存厂商任务号和渠道凭据标识，恢复时只查询原任务。已生成的视频下载失败可重试交付。切换地址或移除原凭据可能使在途任务无法恢复。

## AutoDL H3 多图生视频 15 秒

工作流 ID 为 `minimax_h3_lightx2v_v5_15s`。

| 接口参数 | 实际支持 | 项目提交行为 |
| --- | --- | --- |
| `prompt` | 必填视频提示词 | 提交画面设计与完整声音要求 |
| `duration` | 整数 1–15 秒，默认 5 秒 | 按镜头时长生成，超出 15 秒先拆分 |
| `resolution` | `480p竖`、`480p横`、`480p(1:1)`、`768p竖`、`768p横`、`768p(1:1)`；默认 `768p竖` | 按分辨率和画幅映射；全局 `1080p` 在本工作流映射到 `768p`；审核显示实际档位 |
| `ref_image_0` | 必填图片 URL | 第一张参考图片 |
| `ref_image_1`–`ref_image_8` | 可选图片 URL | 按顺序最多提交 9 张，超限报错 |
| `seed` | 可选整数 | 请求提供整数时透传，不强制固定 |
| 音频开关 | 未声明 | 不发送 `audioMode` 或 `generate_audio` 等未列出的字段；在提示词要求声音，保留工作流返回的原声 |
| 音频参考 | 未声明 | 此工作流不接受 `ref_audio_*`；需要音频参考时使用对应的多图多音频工作流 |

提交：`POST /api/v1/comfyui/comfyui_workflow/minimax_h3_lightx2v_v5_15s`。

查询：`GET /api/v1/comfyui/comfyui_workflow/result/{task_id}`。按 `data.status` 判断完成，读取 `data.results[].url` 的视频结果。

项目售价由管理员在[模型配置](model-catalog-configuration.md)中维护。服务商实际收费以其账单为准。

## 其他协议

- 火山 Ark：项目 `audioMode=full` 对应真实参数 `generate_audio=true`。
- Agnes Video 2.5 Flash：[官方接口文档](https://wiki.agnes-ai.com/zh-Hans/docs/agnes-video-25-flash)列出 4–12 秒、固定 `720P`、最多 5 张图片与 3 段参考音频，未列出独立的生成音频开关。使用声音提示词和原声保留，不添加未声明字段。审核显示实际 `720P`。
- 自定义 OpenAI 兼容模板：提供布尔变量 `{{generate_audio}}`，模板可按服务商实际字段映射；不修改用户模板中的接口字段。

参数映射已通过本地请求测试，原声保留与后期合成已通过 FFmpeg 集成测试；这些测试不调用付费模型，不代表模型必然逐字生成或达到指定口型效果。
