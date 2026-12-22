import { parseEpisodeNumber } from "@/lib/production/story-extension-contract";

export type DirectorTool = "extension" | "continuity" | "shot" | "production" | "linkage";

export function isProjectQuestion(text: string) {
  if (/续写\s*第|改编本集|当前镜头|this shot|(?:生成|编写|创建|重做|启动).{0,8}(?:全剧策划|策划包)|(?:generate|create|start).{0,15}story package/i.test(text)) return false;
  return /全剧|全项目|所有剧集|整部剧|跨集|前\s*[\d零〇一二两三四五六七八九十百千]+\s*集|whole (?:project|series)|across episodes|all episodes/i.test(text);
}

// Accessing a workbench never approves a model request. Keep ordinary writing in chat.
export function directorIntent(text: string, selectedShot = false): DirectorTool | undefined {
  const value = text.trim();
  if (/只(?:想)?(?:聊|讨论|分析)|先别动|不要操作|只给建议|just discuss|advice only/i.test(value)) return;
  const outline = /(?:扩[写展充]?[到至]|补齐至|延长至)\s*[0-9零〇一二两三四五六七八九十百千]+\s*集|扩集|续排|追加(?:策划|大纲|分集)|续季|新开一季|(?:增加|新增|补|加|延长|续写|追加|扩充|扩展).{0,14}(?:集(?:的)?(?:策划|大纲)|后面.{0,6}集)|(?:大纲|策划包|全剧).{0,16}(?:再加|怎么加|往后|接着写|番外|续[集卷])|(?:extend|append|add).{0,26}(?:outline|episodes|season)/i;
  const moreEpisodes = /(?:增加|新增|补|加|延长|续写|追加|扩充|扩展)\s*(?:后续|后面|另外|接下来)?\s*[0-9零〇一二两三四五六七八九十百千]+\s*集(?:到|至|[，。！!？?\s]|$)/;
  if (outline.test(value) || moreEpisodes.test(value)) return "extension";
  if (/制作检查|(?:检查|核对|同步|排查|修复).{0,18}(?:道具|造型|口型|对口型|配音|首帧|镜间衔接|灯光|光线|资产关联|镜头关联|外观提示)|shot checks?|check (?:props|lip sync)/i.test(value)) return "linkage";
  if (/剧本医生|剧情漏洞|剧本体检|跨集检查|(?:检查|诊断|排查|核对|梳理|回顾|整理).{0,22}(?:伏笔|时间线|角色关系|人物关系|全剧|前后矛盾|剧情逻辑|跨集|穿帮|剧情衔接)|(?:全剧|剧本|跨集).{0,16}(?:体检|漏洞|矛盾|一致性|检查)|continuity (?:check|audit)|check.{0,12}(?:plot holes|continuity)/i.test(value)) return "continuity";
  if (/制作计划|安排制作|制作到|做[到至].{0,10}(?:分镜|图片|视频|出图)|批量.{0,8}(?:出图|视频|制作)|性价比|预算|估算.{0,8}费用|推荐.{0,12}模型|(?:produce|make).{0,18}(?:until|through|up to)|compare costs|budget|production plan/i.test(value)) return "production";
  if (selectedShot && /(?:调整|改[下成写动]|修改|优化|增加|加强|换[个成]|重写|设计|rework|adjust|change|improve).{0,16}(?:这一镜|镜头|机位|运镜|表演|动作|音效|声音|压迫感|紧张感|构图|景别|shot|camera|performance|sound)/i.test(value)) return "shot";
}

export function requestedEpisode(text: string) {
  const match = /第\s*([0-9零〇一二三四五六七八九十百千万两]+)\s*集|episode\s*#?(\d+)/i.exec(text);
  return match ? parseEpisodeNumber(match[1] ?? match[2]) : undefined;
}
