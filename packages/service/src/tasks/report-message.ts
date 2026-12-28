// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 推到群里的正文这一版只有中文（同 alerts/webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 无人值守任务的报告推到通知渠道时的排版（#2774，TSP R06）：报告（Markdown）→ 各渠道的请求体。纯函数，只依赖市场包的交易日历，
// 不碰 Node 与 DOM（以后搬进 Rust 也照这个形状），金样例在 fixtures/report-message/。
// 邮件的 HTML 排版在 alerts/email-message.ts（同样是纯函数）。
// 口径参考 TSP backend/app/services/webhook_adapter.py:176-238（send_feishu_card：interactive 卡片、lark_md 正文）
// 与 :366-421（send_custom：稳定的 JSON 信封），读取提交 ef7a9c9，MIT，按本仓库架构重写。
// 跟 TSP 不同的两处：超长不悄悄截（TSP 的 _truncate_card 截完只补一个「…」），写出原文多少字、这里给了多少、全文去哪看（不变量「不悄悄截断」）；
// 标题写 A 股交易日而不是自然日。
//
// 各渠道的长度上限。今天（2026-12-07）重新打开官方文档没打开（代理要人点放行，人不在），沿用 alerts/webhook.ts 2026-11-09 读到的数：
// - 飞书自定义机器人：请求体不超过 20 KB（https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot）。
//   文档没说 KB 按 1000 还是 1024 算，取小的 20000 字节；卡片自己的上限（TSP 注释写 30 KB）待核对，比 20 KB 宽，先按请求体管。
// - Discord：Execute Webhook 的 content 最多 2000 个字符（https://docs.discord.com/developers/resources/webhook）。
// - Telegram：sendMessage 的 text 1 到 4096 个字符（https://core.telegram.org/bots/api#sendmessage）。
// - 企业微信群机器人（2026-12-20 读 developer.work.weixin.qq.com/document/path/91770）：markdown 的 content 最长 4096 字节（utf8）。
// - 企业微信智能机器人（长连接主动发送，#3104）：markdown 的 content 按 20480 字节管，出处与「待核对」见 alerts/wecom-bot-message.ts。
// - 钉钉自定义机器人：markdown 消息要 title 与 text；请求体 20000 字节是起步值，官方文档里的确切上限和单位没核对到，待核对，先按它管。
// - Slack：text 建议不超过 4000 个字符，超过 40000 才被截（https://docs.slack.dev/reference/methods/chat.postMessage/，2026-12-20 读）。
// 字符数按 JS 的 UTF-16 码元数算：一个码点至少占一个码元，按码元数不超，按字符数一定不超。
// 通用 JSON：收的是用户自己的系统，没有外部上限，不截。

import { isTradingDay, localClock, previousTradingDay } from '@katanaview/market/rules'
import { DEFAULT_UPDOWN, emailHtml, markdownToHtml, type EmailMessage, type UpDown } from '../alerts/email-message.ts'
import { WECOM_BOT_MAX_BYTES } from '../alerts/wecom-bot-message.ts'

export const DISCLAIMER = 'AI 生成，仅供参考，不构成投资建议'
export const FULL_TEXT_AT = '全文见 KATANAview'
/** 通用 JSON 信封的版本：字段改了（删、改意思）才加一。 */
const ENVELOPE_VERSION = 1

export const FEISHU_MAX_BYTES = 20_000
export const DISCORD_MAX_CHARS = 2000
export const TELEGRAM_MAX_CHARS = 4096
export const WECOM_MAX_BYTES = 4096
export const DINGTALK_MAX_BYTES = 20_000
export const SLACK_MAX_CHARS = 4000
/** 来源行最多列几个，多的写「等 N 个」：一份复盘十来个数据集，列多了来源行比正文还长（起步值，按模板提示词的数据集数估，待定）。 */
const MAX_SOURCES_SHOWN = 8

export type ReportSource = { kind: 'dataset'; id: string } | { kind: 'external'; title: string }

/** 要推的一份报告。 */
export type ReportMessage = {
  taskId: string
  taskName: string
  runId: string
  /** 报告写完的时刻（毫秒）。 */
  finishedAt: number
  /** A 股交易日 'YYYY-MM-DD'（reportTradingDay 算）。 */
  tradingDay: string
  /** 模型写的报告原文（带 [^dataset:…] 脚注）。 */
  markdown: string
  /** 「测试发送」：标题前加【测试】，信封里 test 为 true。 */
  test?: boolean
}

/** 截了多少：原文正文多少字、留了多少字，上限是什么。没截是 null。 */
export type Truncation = { total: number; kept: number; limit: string }

export type FormattedReport = { body: unknown; truncated: Truncation | null }

/**
 * 报告标在哪个 A 股交易日：报告写完时刻的上海日期；那天休市（周末、节假日）就标上一个交易日。
 * 周六手动跑的复盘标周五：周六没有盘面，报告里能写的只有周五那一盘；标「周六」会让人以为有一个周六的交易日。
 * 交易日早上（盘前早报）标当天：早报是给当天那一盘看的。休市日按沪深休市日历（市场包 rules 的 cn 日历）。
 */
export function reportTradingDay(at: number): string {
  const { date } = localClock(at, 'Asia/Shanghai')
  return isTradingDay(date, 'cn') ? date : previousTradingDay(date, 'cn')
}

const FOOTNOTE = /\[\^(dataset|external):([^\]]+)\]/g

/** 报告里引了哪些数据（去重，按出现的先后），和去掉脚注记号后的正文（记号推到群里只是噪音，出处挪到来源行）。 */
export function reportSources(markdown: string): { text: string; sources: ReportSource[] } {
  const seen = new Set<string>()
  const sources: ReportSource[] = []
  for (const match of markdown.matchAll(FOOTNOTE)) {
    const value = match[2]!.trim()
    const key = `${match[1]}:${value}`
    if (seen.has(key)) continue
    seen.add(key)
    sources.push(match[1] === 'dataset' ? { kind: 'dataset', id: value } : { kind: 'external', title: value })
  }
  const text = markdown
    .replace(FOOTNOTE, '')
    .replace(/[ \t]+$/gm, '')
    .trim()
  return { text, sources }
}

function reportTitle(message: ReportMessage): string {
  return `${message.test ? '【测试】' : ''}${message.taskName}｜A 股交易日 ${message.tradingDay}`
}

function sourcesLine(sources: readonly ReportSource[]): string {
  if (sources.length === 0) return '来源：报告没有标出处'
  const names = sources.map((source) => (source.kind === 'dataset' ? source.id : source.title))
  const shown = names.slice(0, MAX_SOURCES_SHOWN).join('、')
  return `来源：${shown}${names.length > MAX_SOURCES_SHOWN ? ` 等 ${names.length} 个` : ''}`
}

/** 截断说明：写出原文多少字、这里给了多少，全文去哪看。 */
const truncationNote = (total: number, kept: number) =>
  `……（正文共 ${total} 字，这里只放了前 ${kept} 字）${FULL_TEXT_AT}`

/** 取前 n 个码元，不把一个代理对切成两半。 */
function head(text: string, n: number): string {
  if (n >= text.length) return text
  const code = text.charCodeAt(n - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n)
}

/** UTF-8 字节数（自己数，不用 TextEncoder：纯函数不依赖运行环境）。 */
export function utf8Bytes(text: string): number {
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0)!
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

/**
 * 正文放得下就全放；放不下就找最长的前缀，使 build(前缀 + 截断说明) 仍在上限内（size 单调：前缀越长越大，二分）。
 * 标题、来源行、合规行不截：它们在 build 里，始终在。
 */
function fit(
  body: string,
  build: (body: string) => unknown,
  size: (built: unknown) => number,
  max: number,
  limit: string,
): FormattedReport {
  const whole = build(body)
  if (size(whole) <= max) return { body: whole, truncated: null }
  const total = body.length
  // 截在行尾：最后 80 个码元里有换行就退到换行，不留半行（80 约是一行中文复盘的长度，按金样例的段落估）。
  const shown = (n: number) => {
    const cut = head(body, n)
    const line = cut.lastIndexOf('\n')
    return (n < total && line >= 0 && cut.length - line <= 80 ? cut.slice(0, line) : cut).trimEnd()
  }
  const withNote = (n: number) => `${shown(n)}\n\n${truncationNote(total, shown(n).length)}`
  let low = 0
  let high = total
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (size(build(withNote(mid))) <= max) low = mid
    else high = mid - 1
  }
  return { body: build(withNote(low)), truncated: { total, kept: shown(low).length, limit } }
}

/** 飞书卡片的 lark_md 不认 # 标题：标题行改成粗体（其余 Markdown 原样）。 */
const larkMarkdown = (text: string) => text.replace(/^#{1,6}\s+(.+)$/gm, '**$1**')

/** Telegram 不带 parse_mode 发纯文本：去掉标题的 # 与粗体的 **，免得满屏符号。 */
const plain = (text: string) => text.replace(/^#{1,6}\s+/gm, '').replace(/\*\*(.+?)\*\*/g, '$1')

/** Slack 的 mrkdwn：粗体是单星号，没有 # 标题：标题行与 **粗体** 都改成 *粗体*。 */
const slackMarkdown = (text: string) => text.replace(/^#{1,6}\s+(.+)$/gm, '*$1*').replace(/\*\*(.+?)\*\*/g, '*$1*')

function feishu(message: ReportMessage): FormattedReport {
  const { text, sources } = reportSources(message.markdown)
  const build = (body: string) => ({
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { title: { tag: 'plain_text', content: reportTitle(message) }, template: 'blue' },
      elements: [
        { tag: 'div', text: { tag: 'lark_md', content: body } },
        { tag: 'hr' },
        {
          tag: 'note',
          elements: [
            { tag: 'plain_text', content: sourcesLine(sources) },
            { tag: 'plain_text', content: DISCLAIMER },
          ],
        },
      ],
    },
  })
  return fit(larkMarkdown(text), build, (built) => utf8Bytes(JSON.stringify(built)), FEISHU_MAX_BYTES, '20000 字节')
}

/** 纯文本的一条：标题、正文、来源行、合规行；超长只截正文。 */
function textOf(message: ReportMessage, max: number, shape: (text: string) => string) {
  const { text, sources } = reportSources(message.markdown)
  const compose = (body: string) => [reportTitle(message), body, `${sourcesLine(sources)}\n${DISCLAIMER}`].join('\n\n')
  return fit(shape(text), compose, (built) => (built as string).length, max, `${max} 字`)
}

/** Markdown 的一条（企业微信、钉钉）：标题行、正文、来源与合规行；size 量整条请求体或 content，超长只截正文。 */
function markdownOf(
  message: ReportMessage,
  wrap: (markdown: string) => unknown,
  size: (built: unknown) => number,
  max: number,
  limit: string,
) {
  const { text, sources } = reportSources(message.markdown)
  const compose = (body: string) =>
    wrap([`### ${reportTitle(message)}`, body, `${sourcesLine(sources)}\n${DISCLAIMER}`].join('\n\n'))
  return fit(text, compose, size, max, limit)
}

/** 纯文本（不截）：通用 JSON 的 text 字段、还没有专门排版的渠道用它。 */
export function reportText(message: ReportMessage): string {
  const { text, sources } = reportSources(message.markdown)
  return [reportTitle(message), text, `${sourcesLine(sources)}\n${DISCLAIMER}`].join('\n\n')
}

/**
 * 邮件（#3089）：主题是报告标题（带 A 股交易日），正文纯文本与 HTML 各一份，不截（邮件没有群机器人那样的长度上限）。
 * HTML 把 Markdown 的标题、列表、粗体排出来，带正负号的百分比按用户的涨跌配色上色（alerts/email-message.ts）；注脚写来源与合规行。
 */
export function reportEmail(message: ReportMessage, updown: UpDown = DEFAULT_UPDOWN): EmailMessage {
  const { text, sources } = reportSources(message.markdown)
  const title = reportTitle(message)
  const footer = [sourcesLine(sources), DISCLAIMER]
  return {
    subject: title,
    text: reportText(message),
    html: emailHtml(title, markdownToHtml(text, updown), footer),
  }
}

/** 通用 JSON 的信封：字段稳定，加字段不改版本号，删或改意思才加。 */
export function reportEnvelope(message: ReportMessage) {
  const { sources } = reportSources(message.markdown)
  return {
    version: ENVELOPE_VERSION,
    event: 'task.report',
    test: message.test === true,
    task: { id: message.taskId, name: message.taskName },
    run: { id: message.runId, finishedAt: message.finishedAt },
    tradingDay: message.tradingDay,
    title: reportTitle(message),
    markdown: message.markdown,
    sources,
    disclaimer: DISCLAIMER,
    text: reportText(message),
  }
}

/**
 * 按渠道排版。preset 不认识（以后新加的预设，如邮件）回 null：调用方退回到那个预设的通用一句话（alerts/webhook.ts 的 buildTextBody），
 * 新预设合进来就自动能选，有了专门的排版再在这里加一支。Telegram 没有 chatId 抛错（保存渠道时就该被挡下）。
 */
export function formatReport(
  target: { preset: string; chatId?: string },
  message: ReportMessage,
  updown: UpDown = DEFAULT_UPDOWN,
): FormattedReport | null {
  switch (target.preset) {
    case 'email':
      return { body: reportEmail(message, updown), truncated: null }
    case 'feishu':
      return feishu(message)
    case 'discord': {
      const out = textOf(message, DISCORD_MAX_CHARS, (text) => text)
      return { body: { content: out.body }, truncated: out.truncated }
    }
    case 'telegram': {
      if (!target.chatId) throw new Error('Telegram 渠道要填 chatId')
      const out = textOf(message, TELEGRAM_MAX_CHARS, plain)
      return { body: { chat_id: target.chatId, text: out.body }, truncated: out.truncated }
    }
    case 'wecom':
      return markdownOf(
        message,
        (content) => ({ msgtype: 'markdown', markdown: { content } }),
        (built) => utf8Bytes((built as { markdown: { content: string } }).markdown.content),
        WECOM_MAX_BYTES,
        '4096 字节',
      )
    case 'wecom-bot':
      // 发到哪个会话由长连接按渠道勾的会话填（chatid），这里只排 markdown。
      return markdownOf(
        message,
        (content) => ({ msgtype: 'markdown', markdown: { content } }),
        (built) => utf8Bytes((built as { markdown: { content: string } }).markdown.content),
        WECOM_BOT_MAX_BYTES,
        '20480 字节',
      )
    case 'dingtalk':
      return markdownOf(
        message,
        (text) => ({ msgtype: 'markdown', markdown: { title: reportTitle(message), text } }),
        (built) => utf8Bytes(JSON.stringify(built)),
        DINGTALK_MAX_BYTES,
        '20000 字节',
      )
    case 'slack': {
      const { text, sources } = reportSources(message.markdown)
      const compose = (body: string) =>
        [`*${reportTitle(message)}*`, body, `${sourcesLine(sources)}\n_${DISCLAIMER}_`].join('\n\n')
      const out = fit(slackMarkdown(text), compose, (built) => (built as string).length, SLACK_MAX_CHARS, '4000 字')
      return { body: { text: out.body }, truncated: out.truncated }
    }
    case 'json':
      return { body: reportEnvelope(message), truncated: null }
    default:
      return null
  }
}
