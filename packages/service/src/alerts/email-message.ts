// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 邮件正文这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 推送邮件的排版（#3089，TSP M18）：一条通知 → 主题、纯文本、简单 HTML 三份。纯函数，只依赖市场包的交易日历，不碰 Node 与 DOM。
// 口径参考 TSP backend/app/services/email_adapter.py（tick-stock-panel@2f9c84f，MIT）：那边只发纯文本（EmailMessage.set_content）。
// 我们多一份 HTML，按 RFC 2046 的 multipart/alternative 与纯文本一起发：不认 HTML 的客户端看纯文本。
// HTML 只用内联样式和表格排版：邮件客户端大多剥掉 <style> 与外链样式（Gmail 只认部分 <style>），不能靠 CSS 变量。
// 涨跌色跟用户在「设置 › 外观」里选的涨跌约定（intl 绿涨红跌、cn 红涨绿跌，页面开着时同步给服务，见 monitor/service.ts 的 setUpdown）；
// 颜色取 @katana-ui/tokens 的 paper（浅色）主题里的 --signal-green #1e7d2c、--signal-red #b3281f（tokens.css，2026-12-24 读）：
// 邮件多半在白底上看，暗色主题的亮绿亮红在白底上对比不够。

import { isTradingDay, localClock, previousTradingDay } from '@katanaview/market/rules'

/** 涨跌约定：同前端 styles/appearance.ts 的 UpDown。 */
export type UpDown = 'intl' | 'cn'
export const UPDOWNS: readonly UpDown[] = ['intl', 'cn']
/** 服务还没收到页面同步过来的设置时用的：跟前端的默认一样（DEFAULT_UPDOWN = 'intl'）。 */
export const DEFAULT_UPDOWN: UpDown = 'intl'

export type Tone = 'up' | 'down'

const GREEN = '#1e7d2c'
const RED = '#b3281f'

export const toneColors = (updown: UpDown): Record<Tone, string> =>
  updown === 'cn' ? { up: RED, down: GREEN } : { up: GREEN, down: RED }

export const DISCLAIMER_NOTE = '仅供参考，不构成投资建议'

export type EmailMessage = { subject: string; text: string; html: string }

export const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A 股交易日：这个时刻的上海日期；休市日标上一个交易日（同 tasks/report-message.ts 的 reportTradingDay）。 */
export function aShareTradingDay(at: number): string {
  const { date } = localClock(at, 'Asia/Shanghai')
  return isTradingDay(date, 'cn') ? date : previousTradingDay(date, 'cn')
}

/** 是 A 股的品种吗（沪、深、北交所：市场包的交易所代码 XSHG、XSHE、BJSE）。 */
export const isAShare = (symbol: string) => /\.(XSHG|XSHE|BJSE)$/i.test(symbol)

// 带正负号的百分比上色：「+3.2%」用涨色，「-1.5%」「−1.5%」用跌色。只认带号的，不猜不带号的数是涨是跌。
const SIGNED_PCT = /(^|[^\w.])([+＋][0-9]+(?:\.[0-9]+)?%|[-−－][0-9]+(?:\.[0-9]+)?%)/g

/** 一行文字转 HTML：先转义，再把 **粗体** 与带号的百分比换成带内联样式的标签。 */
export function inlineHtml(text: string, updown: UpDown): string {
  const colors = toneColors(updown)
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(SIGNED_PCT, (_whole, lead: string, value: string) => {
      const tone: Tone = /^[+＋]/.test(value) ? 'up' : 'down'
      return `${lead}<span style="color:${colors[tone]};font-weight:600">${value}</span>`
    })
}

const P = 'margin:0 0 12px;line-height:1.6'
const H = 'margin:16px 0 8px;font-size:15px;line-height:1.4'

/** 简单的 Markdown（标题、列表、段落、粗体）转 HTML；别的语法原样当文字。报告是模型写的 Markdown，只取最常见的几样。 */
export function markdownToHtml(markdown: string, updown: UpDown): string {
  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  let paragraph: string[] = []
  const flushParagraph = () => {
    if (paragraph.length > 0)
      out.push(`<p style="${P}">${paragraph.map((line) => inlineHtml(line, updown)).join('<br>')}</p>`)
    paragraph = []
  }
  const closeList = () => {
    if (list) out.push(`</${list}>`)
    list = null
  }
  for (const raw of markdown.split('\n')) {
    const line = raw.trimEnd()
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line)
    const numbered = /^\s*\d+[.)]\s+(.+)$/.exec(line)
    if (line.trim() === '') {
      flushParagraph()
      closeList()
    } else if (heading) {
      flushParagraph()
      closeList()
      out.push(`<h3 style="${H}">${inlineHtml(heading[1]!, updown)}</h3>`)
    } else if (bullet || numbered) {
      flushParagraph()
      const kind = bullet ? 'ul' : 'ol'
      if (list !== kind) {
        closeList()
        out.push(`<${kind} style="margin:0 0 12px;padding-left:20px;line-height:1.6">`)
        list = kind
      }
      out.push(`<li>${inlineHtml((bullet ?? numbered)![1]!, updown)}</li>`)
    } else {
      closeList()
      paragraph.push(line)
    }
  }
  flushParagraph()
  closeList()
  return out.join('\n')
}

/** 套上邮件的外框：标题、正文、注脚（来源与「仅供参考」）。lang 跟正文的语言（中文）。 */
export function emailHtml(title: string, body: string, footer: readonly string[]): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(title)}</title></head>`,
    '<body style="margin:0;padding:0;background:#f4f5f7">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7"><tr><td align="center" style="padding:24px 12px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border:1px solid #e3e5e8;border-radius:8px">',
    `<tr><td style="padding:20px 24px 4px;font-family:-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#1d2129">`,
    `<h2 style="margin:0 0 12px;font-size:17px;line-height:1.4">${escapeHtml(title)}</h2>`,
    body,
    '</td></tr>',
    `<tr><td style="padding:12px 24px 20px;border-top:1px solid #e3e5e8;font-family:-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;font-size:12px;line-height:1.6;color:#6b7280">`,
    footer.map((line) => escapeHtml(line)).join('<br>'),
    '</td></tr></table></td></tr></table></body></html>',
  ].join('\n')
}

/** 一条通知事件（路由合并后的一组）要进邮件的字段：路由的 data（router.ts 的 deliver）就是这个形状。 */
export type EventEmailInput = {
  /** 路由排好的一句话（eventText）：纯文本正文的第一段。 */
  text: string
  /** 标题：事件名（如「价格告警」），升级时带「升级」。 */
  title: string
  code: string
  escalated: boolean
  count: number
  events: readonly { subject: string; detail: string; at: number; tone?: Tone }[]
}

const SOURCE_LINE = '来源：KATANAview 本机服务'

/** 邮件里的时刻：A 股品种写北京时间（盘面按它看），别的写 UTC（服务端不知道用户的显示时区，同 webhook.ts 用 UTC）。精确到分。 */
export function mailTime(at: number, aShare: boolean): string {
  if (aShare) {
    const { date, clock } = localClock(at, 'Asia/Shanghai')
    return `${date} ${clock} 北京时间`
  }
  const iso = new Date(at).toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

/** 通知事件 → 邮件。主题写事件标题；事件都是 A 股品种时带上 A 股交易日（按第一条事件的时刻算）。 */
export function eventEmail(input: EventEmailInput, updown: UpDown): EmailMessage {
  const first = input.events[0]
  const aShare = input.events.length > 0 && input.events.every((event) => isAShare(event.subject))
  const day = first && aShare ? `｜A 股交易日 ${aShareTradingDay(first.at)}` : ''
  const subjects = [...new Set(input.events.map((event) => event.subject))]
  const who =
    subjects.length === 1 ? `：${subjects[0]}` : subjects.length > 1 ? `：${subjects[0]} 等 ${subjects.length} 个` : ''
  const subject = `[KATANA] ${input.title}${who}${day}`
  const footer = [`${SOURCE_LINE}（事件 ${input.code}）`, DISCLAIMER_NOTE]
  const lines = input.events.map((event) => `- ${event.subject}：${event.detail}（${mailTime(event.at, aShare)}）`)
  const text = [input.text, ...(input.events.length > 1 ? ['', ...lines] : []), '', '—', ...footer].join('\n')
  const colors = toneColors(updown)
  const rows = input.events
    .map((event) => {
      const color = event.tone ? `color:${colors[event.tone]};` : ''
      return [
        '<tr>',
        `<td style="padding:6px 8px 6px 0;vertical-align:top;white-space:nowrap;font-weight:600;${color}">${escapeHtml(event.subject)}</td>`,
        `<td style="padding:6px 0;vertical-align:top;word-break:break-word">${inlineHtml(event.detail, updown)}`,
        `<div style="font-size:12px;color:#6b7280">${escapeHtml(mailTime(event.at, aShare))}</div></td>`,
        '</tr>',
      ].join('')
    })
    .join('\n')
  const body = [
    `<p style="${P}">${inlineHtml(input.text, updown)}</p>`,
    rows
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;border-collapse:collapse;margin:0 0 12px">${rows}</table>`
      : '',
  ].join('\n')
  return { subject, text, html: emailHtml(subject, body, footer) }
}
