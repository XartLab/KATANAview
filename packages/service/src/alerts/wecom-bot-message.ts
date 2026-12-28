// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 推送正文这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 企业微信智能机器人渠道（#3104）的消息排版：通知事件 → markdown（纯函数，不碰 Node 与 DOM）。
// 主动发送支持 markdown（@wecom/aibot-node-sdk 1.0.7 的 sendMessage 注释，2026-12-24 读）；字体颜色这类扩展语法在智能机器人里支不支持没读到（待核对），
// 所以不按涨跌上色，涨跌只写在文字里（「涨 3.2%」），不靠颜色传达。超长截断在发送时做（wecom-bot.ts 的 fitMarkdown）。

import { DISCLAIMER_NOTE, isAShare, mailTime, type EventEmailInput } from './email-message.ts'

/**
 * 主动发送的 markdown 最长多少字节（UTF-8）：待核对。官方被动回复文档（document/path/101031，2026-12-22 读）写流式消息 content
 * 「最长不超过 20480 个字节」，SDK 的类型注释同；主动发送的上限没找到，先按同一个数管。
 */
export const WECOM_BOT_MAX_BYTES = 20_480

const SOURCE_LINE = '来源：KATANAview 本机服务'

// 不做 markdown 转义：智能机器人的 markdown 认不认反斜杠转义没读到（待核对），认不得时正文里会多出一串反斜杠；
// 品种名与详情是我们自己排的（代码、数字、中文），不含成对的 * 或 [ ]，原样放。

/** 通知事件 → markdown：粗体标题、一句话、多条时逐条列出，末尾来源与合规行。 */
export function eventMarkdown(input: EventEmailInput): string {
  const aShare = input.events.length > 0 && input.events.every((event) => isAShare(event.subject))
  const lines = input.events.map((event) => `- **${event.subject}**：${event.detail}（${mailTime(event.at, aShare)}）`)
  return [
    `**${input.title}**`,
    input.text,
    ...(input.events.length > 1 ? [lines.join('\n')] : []),
    `> ${SOURCE_LINE}（事件 ${input.code}）· ${DISCLAIMER_NOTE}`,
  ].join('\n\n')
}

/** 测试发送的那一条。 */
export function testMarkdown(name: string): string {
  return [
    '**[测试] KATANA 通知渠道连通性测试**',
    `收到这条，说明 KATANAview 能经智能机器人「${name}」把告警发到这个会话。`,
    `> ${SOURCE_LINE}（测试发送）· ${DISCLAIMER_NOTE}`,
  ].join('\n\n')
}
