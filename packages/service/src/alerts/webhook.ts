// SPDX-License-Identifier: AGPL-3.0-only
import {
  alertContextFromTrigger,
  hasAlertPlaceholders,
  isJsonAlertTemplate,
  renderAlertMessage,
  type TriggerWatch,
} from '@katanaview/alerts'
import { createHmac } from 'node:crypto'
/* oxlint-disable katana-i18n/no-cjk-literal -- 推送正文和失败原因这一版只有中文：服务端还没有界面语言的偏好可读，推到手机上的句子随哪种语言要另做决定（PR 里列为待定），不在这一步 */
// 告警的 Webhook 推送（决策记录 0041、#733 的第 2 到 4 条里「消息体」与「发送」两件事；目的地的存取与界面、触发事件的接线在后面的票）：
// 四种预设各是一个纯函数（触发记录 → 请求体），发送带超时与重试，目的地的 URL 当秘密：返回给调用方、写进日志的原因里不出现 URL。
//
// 出处（2026-11-09 读）：
// - 飞书自定义机器人：POST JSON `{"msg_type":"text","content":{"text":"…"}}`，成功回 `code: 0`；失败也可能回 HTTP 200 带非 0 的 `code`
//   （19024 关键词不匹配、19022 IP 不在白名单、19021 签名不对、9499 请求体不对，11232 限频）；请求体不超过 20 KB
//   （https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot）。签名校验（2026-12-20 读）：请求体多带 timestamp（秒）与 sign，
//   sign = base64(HMAC-SHA256(key = `${timestamp}\n${密钥}`, 消息为空))；时间戳与现在差一小时以上也回 19021。
// - 企业微信群机器人（2026-12-20 读 developer.work.weixin.qq.com/document/path/91770）：POST JSON `{"msgtype":"text","text":{"content":"…"}}`，
//   content 最长 2048 字节；成功回 `errcode: 0`，每个机器人每分钟 20 条，超了回 45009，地址无效回 93000。
// - 钉钉自定义机器人（2026-12-20 读 open.dingtalk.com 自定义机器人接入）：同样的 text 格式，成功回 `errcode: 0`；安全设置三选一或叠加，
//   关键词、IP 白名单、加签，三种没过都回 310000；加签是地址上多带 `timestamp`（毫秒）与 `sign`，sign = urlencode(base64(HMAC-SHA256(key = 密钥,
//   消息 = `${timestamp}\n${密钥}`)))；每个机器人每分钟 20 条，超了回 130101。
// - Slack Incoming Webhook：POST JSON `{"text":"…"}`，成功回 HTTP 200；限流回 429 加 Retry-After。
// - Discord：Execute Webhook 的 `content` 最多 2000 个字符（https://docs.discord.com/developers/resources/webhook）。
// - Telegram：`https://api.telegram.org/bot<token>/sendMessage`，`chat_id` 与 `text`（1 到 4096 个字符）；
//   限流时 `parameters.retry_after` 是要等的秒数（https://core.telegram.org/bots/api#sendmessage）。
// - 超时 5 秒、失败重试 2 次、最终失败不影响别的目的地：#733 的第 4 条（Curry 2026-10-22 定的告警推送方案）。

export type WebhookPreset = 'feishu' | 'wecom' | 'dingtalk' | 'slack' | 'discord' | 'telegram' | 'json'

/** 能设签名密钥的预设（飞书、钉钉的机器人安全设置里的「签名校验」「加签」）。 */
export const SIGNED_PRESETS: readonly WebhookPreset[] = ['feishu', 'dingtalk']

/** 目的地：Telegram 的 url 是带 token 的完整 sendMessage 地址，chatId 必填；别的预设不看 chatId。secret 是飞书、钉钉的签名密钥，和地址一样是秘密。 */
export type WebhookDestination = {
  name: string
  url: string
  preset: WebhookPreset
  chatId?: string
  secret?: string
}

/** 触发记录里推送要用的字段（`@katanaview/alerts` 的 AlertTrigger 满足这个形状）。 */
export type AlertNotice = {
  id: string
  alert: string
  symbol: string
  condition: string
  price: number
  upper: number | null
  last: number
  at: number
  watch?: TriggerWatch
  /** 用户备注或带 {{symbol}}/{{close}} 等占位符的消息模板；空时不改默认句子。 */
  note?: string
}

const CONDITION_LABELS: Record<string, string> = {
  cross: '穿越',
  above: '上穿',
  below: '下穿',
  greater: '高于',
  less: '低于',
  enter: '进入通道',
  exit: '离开通道',
  inside: '在通道内',
  outside: '在通道外',
  up: '上涨',
  down: '下跌',
  upPct: '上涨百分比',
  downPct: '下跌百分比',
  signal: '出现',
  atLeast: '不低于',
  atMost: '不高于',
}

const DISCORD_MAX = 2000
const TELEGRAM_MAX = 4096
const WECOM_MAX_BYTES = 2048

/** 按字节截断（企业微信按 UTF-8 字节数限长），不在一个字符中间断开。 */
function cutBytes(text: string, max: number): string {
  let bytes = 0
  let out = ''
  for (const char of text) {
    bytes += Buffer.byteLength(char)
    if (bytes > max) break
    out += char
  }
  return out
}

/** 飞书的签名：把「时间戳\n密钥」当 HMAC 的密钥，对空消息算 SHA-256，再 base64。 */
export const feishuSign = (secret: string, seconds: number): string =>
  createHmac('sha256', `${seconds}\n${secret}`).update('').digest('base64')

/** 钉钉的加签：密钥签「时间戳\n密钥」，base64 后再 urlencode，随时间戳（毫秒）接在地址上。 */
export const dingtalkSign = (secret: string, millis: number): string =>
  encodeURIComponent(createHmac('sha256', secret).update(`${millis}\n${secret}`).digest('base64'))

/** 指标、画线、信号的提醒写的是「哪条线怎么了」，数写到 6 位有效数字（指标值没有最小价位）。 */
const short = (value: number) => String(Number(value.toPrecision(6)))
const iso = (time: number) => new Date(time).toISOString()

function ruleText(notice: AlertNotice, watch: TriggerWatch): string {
  const label = CONDITION_LABELS[notice.condition] ?? notice.condition
  const bound = watch.against ?? (notice.upper === null ? `${notice.price}` : `${notice.price} 到 ${notice.upper}`)
  const rule = notice.condition === 'signal' ? `${watch.label} ${label}` : `${watch.label} ${label} ${bound}`
  return `${rule}（${watch.interval}，${watch.timing === 'close' ? '收盘后' : '实时'}）`
}

function watchText(notice: AlertNotice, watch: TriggerWatch): string {
  const rule = `${notice.symbol} ${ruleText(notice, watch)}`
  const { missed } = watch
  if (missed)
    return missed.count === 1
      ? `${rule} 在服务没看着的时候发生过，K 线开盘 ${iso(missed.to)}`
      : `${rule} 在服务没看着的时候发生过 ${missed.count} 次，第一次的 K 线开盘 ${iso(missed.from)}，最近一次 ${iso(missed.to)}`
  const value = watch.value === null ? '' : `${watch.label} ${short(watch.value)}，`
  return `${rule} 提醒触发：${value}最新价 ${notice.last}，K 线开盘 ${iso(watch.bar)}`
}

/** 好几条提醒都错过了：合成一句，免得一串全响出来。 */
export function missedText(notices: readonly AlertNotice[]): string {
  if (notices.length === 1) return noticeText(notices[0]!)
  const count = notices.reduce((sum, notice) => sum + (notice.watch?.missed?.count ?? 1), 0)
  const shown = notices.slice(0, 5).map((notice) => `${notice.symbol} ${ruleText(notice, notice.watch!)}`)
  const rest = notices.length > 5 ? ` 等 ${notices.length} 条` : ''
  return `服务没看着的时候，${notices.length} 条提醒一共发生过 ${count} 次：${shown.join('；')}${rest}`
}

function defaultNoticeText(notice: AlertNotice): string {
  if (notice.watch) return watchText(notice, notice.watch)
  // 持仓提醒的到期（#3067）：price 是提醒的时刻，不是价位。
  if (notice.condition === 'date')
    return `${notice.symbol} 持仓到期提醒：最新价 ${notice.last}，${new Date(notice.at).toISOString()}`
  const label = CONDITION_LABELS[notice.condition] ?? notice.condition
  const level = notice.upper === null ? `${notice.price}` : `${notice.price} 到 ${notice.upper}`
  return `${notice.symbol} 价格告警触发：最新价 ${notice.last}（${label} ${level}），${new Date(notice.at).toISOString()}`
}

/** 通用的一句话；时间用 UTC 的 ISO 格式（显示时区的偏好在界面里，服务端不知道）。带已知占位符的备注按模板渲染（JSON 模板自动转义）。 */
export function noticeText(notice: AlertNotice, nowMs?: number): string {
  const trimmed = notice.note?.trim()
  if (trimmed && !notice.watch?.missed) {
    if (hasAlertPlaceholders(trimmed))
      return renderAlertMessage(
        trimmed,
        alertContextFromTrigger(notice, nowMs === undefined ? undefined : { now: nowMs }),
        isJsonAlertTemplate(trimmed) ? { json: true } : undefined,
      )
    return `${defaultNoticeText(notice)} · ${trimmed}`
  }
  return defaultNoticeText(notice)
}

/** 飞书设了签名密钥时，请求体多带 timestamp 与 sign；别的预设（钉钉的签名在地址上）原样。 */
export function signBody(destination: WebhookDestination, body: object, nowMs: number = Date.now()): object {
  if (destination.preset !== 'feishu' || !destination.secret) return body
  const seconds = Math.floor(nowMs / 1000)
  return { timestamp: String(seconds), sign: feishuSign(destination.secret, seconds), ...body }
}

/** 预设的请求体（通用的一句话加附带的字段）。Telegram 没有 chatId 时抛错（保存目的地时就该被 checkDestination 拦住）。飞书设了签名密钥时带上 timestamp 与 sign。 */
export function buildTextBody(
  destination: WebhookDestination,
  text: string,
  data: Record<string, unknown> = {},
  nowMs: number = Date.now(),
): unknown {
  switch (destination.preset) {
    case 'feishu':
      return signBody(destination, { msg_type: 'text', content: { text } }, nowMs)
    case 'wecom':
      return { msgtype: 'text', text: { content: cutBytes(text, WECOM_MAX_BYTES) } }
    case 'dingtalk':
      return { msgtype: 'text', text: { content: text } }
    case 'slack':
      return { text }
    case 'discord':
      return { content: text.slice(0, DISCORD_MAX) }
    case 'telegram':
      if (!destination.chatId) throw new Error('Telegram 目的地要填 chatId')
      return { chat_id: destination.chatId, text: text.slice(0, TELEGRAM_MAX) }
    case 'json':
      return { ...data, text }
  }
}

/** 发出去的地址：钉钉加签时多带 timestamp 与 sign，别的预设就是原地址。 */
export function requestUrl(destination: WebhookDestination, nowMs: number = Date.now()): string {
  if (destination.preset !== 'dingtalk' || !destination.secret) return destination.url
  const url = new URL(destination.url)
  url.searchParams.set('timestamp', String(nowMs))
  return `${url.toString()}&sign=${dingtalkSign(destination.secret, nowMs)}`
}

/** 价格告警的请求体：一句话是 noticeText，通用 JSON 预设带上整条触发记录（不回显未渲染模板源码）。 */
export function buildBody(destination: WebhookDestination, notice: AlertNotice, nowMs?: number): unknown {
  const text = noticeText(notice, nowMs)
  const { note: _note, ...wire } = notice
  return buildTextBody(destination, text, wire, nowMs)
}

/** 保存目的地之前的检查：返回第一条问题（中文），没有问题返回 null。不回显 URL。 */
export function checkDestination(destination: WebhookDestination): string | null {
  if (!destination.name.trim()) return '目的地要有名字'
  let protocol: string
  try {
    protocol = new URL(destination.url).protocol
  } catch {
    return '地址不是合法的 URL'
  }
  if (protocol !== 'https:' && protocol !== 'http:') return '地址要以 http:// 或 https:// 开头'
  if (destination.preset === 'telegram' && !destination.chatId) return 'Telegram 目的地要填 chatId'
  if (destination.secret) {
    if (!SIGNED_PRESETS.includes(destination.preset)) return '这个渠道没有签名密钥这一项'
    if (destination.secret.length > 200) return '签名密钥太长'
  }
  return null
}

export type SendOptions = {
  fetch?: typeof fetch
  /** 单次请求的超时；默认 5000 毫秒（#733）。 */
  timeoutMs?: number
  /** 失败后再试几次；默认 2（#733）。 */
  retries?: number
  /** 没有对方给的等待时间时，两次之间等多久。#733 没定这个数，1000 毫秒是没有依据的默认值，依据由 #1724 定（并入统一退避或单独测量）。 */
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
  /** 现在的时刻（毫秒）；签名带时间戳，测试要钉住它。 */
  now?: () => number
}

export type SendResult = { ok: true; attempts: number } | { ok: false; attempts: number; reason: string }

type Attempt = { ok: true } | { ok: false; reason: string; retry: boolean; waitMs?: number }

const FEISHU_RATE_LIMITED = 11232

const parseJson = async (response: Response): Promise<Record<string, unknown> | null> => {
  try {
    const value: unknown = await response.json()
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch (error) {
    // 只吞「内容不是 JSON」；读响应体时超时或断开要往上抛，由 attempt 当网络错误重试。
    if (error instanceof SyntaxError) return null
    throw error
  }
}

/** Retry-After 头有两种写法（RFC 9110 第 10.2.3 节）：秒数，或 HTTP 日期（等到那个时刻）。 */
const retryAfterMs = (header: string | null): number | undefined => {
  if (header === null || header.trim() === '') return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return seconds > 0 ? seconds * 1000 : undefined
  const at = Date.parse(header)
  if (Number.isNaN(at)) return undefined
  const wait = at - Date.now()
  return wait > 0 ? wait : undefined
}

/** 对方要我们等多久：先看标准的 Retry-After 头，再看 Telegram 的 parameters.retry_after。 */
const waitHint = (response: Response, body: Record<string, unknown> | null): number | undefined => {
  const header = retryAfterMs(response.headers.get('retry-after'))
  if (header !== undefined) return header
  const parameters = body?.parameters
  if (parameters !== null && typeof parameters === 'object') {
    const seconds = Number((parameters as Record<string, unknown>).retry_after)
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000
  }
  return undefined
}

/** 各家回 HTTP 200 却在正文里写失败时的原因（只写文档里确认过的码；没见过的码只写码）。 */
const FEISHU_HINTS: Record<number, string> = {
  19021: '签名不对，或这台电脑的时间和标准时间差了一小时以上',
  19022: '这台电脑的出口 IP 不在机器人的 IP 白名单里',
  19024: '消息里没有机器人设置的关键词',
}
const WECOM_HINTS: Record<number, string> = {
  93000: '机器人地址无效，或机器人已被停用',
  45009: '发得太快：企业微信每个机器人每分钟最多 20 条',
}
// 300005 是 2026-12-20 用假 token 直接调 oapi.dingtalk.com 实测的返回（errmsg「token is not exist」）；310000、130101 出自钉钉文档。
const DINGTALK_HINTS: Record<number, string> = {
  310000: '签名、关键词或 IP 白名单没通过：钉钉三种安全设置没过都回这个码',
  130101: '发得太快：钉钉每个机器人每分钟最多 20 条',
  300005: '地址里的 access_token 不存在：回钉钉机器人页重新复制地址',
}

const withHint = (head: string, hints: Record<number, string>, code: number) =>
  hints[code] ? `${head}（${hints[code]}）` : head

async function attempt(
  destination: WebhookDestination,
  payload: string,
  doFetch: typeof fetch,
  timeoutMs: number,
  nowMs: number,
): Promise<Attempt> {
  try {
    // 超时信号管到响应体读完为止：头回来了、体迟迟不来，也算超时，走下面的重试。
    const response = await doFetch(requestUrl(destination, nowMs), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.status === 429) {
      const body = await parseJson(response)
      return { ok: false, reason: 'HTTP 429（被限流）', retry: true, waitMs: waitHint(response, body) }
    }
    if (response.status >= 500) return { ok: false, reason: `HTTP ${response.status}`, retry: true }
    if (!response.ok) return { ok: false, reason: `HTTP ${response.status}`, retry: false }
    if (destination.preset === 'feishu') {
      const body = await parseJson(response)
      const code = Number(body?.code)
      if (code !== 0) {
        return {
          ok: false,
          reason: withHint(`飞书返回 code ${Number.isFinite(code) ? code : '缺失'}`, FEISHU_HINTS, code),
          retry: code === FEISHU_RATE_LIMITED,
        }
      }
    }
    if (destination.preset === 'wecom' || destination.preset === 'dingtalk') {
      const body = await parseJson(response)
      const code = Number(body?.errcode)
      if (code !== 0) {
        const wecom = destination.preset === 'wecom'
        return {
          ok: false,
          reason: withHint(
            `${wecom ? '企业微信' : '钉钉'}返回 errcode ${Number.isFinite(code) ? code : '缺失'}`,
            wecom ? WECOM_HINTS : DINGTALK_HINTS,
            code,
          ),
          // 每分钟 20 条的限额，隔一两秒再发还是超：不重试，直接记失败。
          retry: false,
        }
      }
    }
    return { ok: true }
  } catch (error) {
    // 网络错误的 message 里可能带 URL，只留错误名。
    return { ok: false, reason: `请求失败（${error instanceof Error ? error.name : '未知错误'}）`, retry: true }
  }
}

/** 推一条价格告警；最终失败只返回原因，不抛错：一个目的地失败不能影响别的目的地，也不能影响告警本身。 */
export function sendWebhook(
  destination: WebhookDestination,
  notice: AlertNotice,
  options: SendOptions = {},
): Promise<SendResult> {
  // 首次尝试时冻结正文（含 {{timenow}}），重试时保持正文幂等、只重算签名时间戳。
  let renderedText: string | null = null
  const { note: _note, ...wire } = notice
  return sendWebhookWith(
    destination,
    (at) => {
      renderedText ??= noticeText(notice, at)
      return buildTextBody(destination, renderedText, wire, at)
    },
    options,
  )
}

/** 推一句话（加通用 JSON 预设里附带的字段）：监控事件、合并通知走这个。失败语义同 sendWebhook。 */
export function sendWebhookText(
  destination: WebhookDestination,
  text: string,
  data: Record<string, unknown>,
  options: SendOptions = {},
): Promise<SendResult> {
  return sendWebhookWith(destination, (at) => buildTextBody(destination, text, data, at), options)
}

/** 推一个排好的请求体（任务报告的飞书卡片等，#2774）：签名照预设补上，超时、重试、失败语义同 sendWebhookText。 */
export function sendWebhookBody(
  destination: WebhookDestination,
  body: object,
  options: SendOptions = {},
): Promise<SendResult> {
  return sendWebhookWith(destination, (at) => signBody(destination, body, at), options)
}

async function sendWebhookWith(
  destination: WebhookDestination,
  makeBody: (nowMs: number) => unknown,
  options: SendOptions,
): Promise<SendResult> {
  const {
    fetch: doFetch = globalThis.fetch,
    timeoutMs = 5000,
    retries = 2,
    retryDelayMs = 1000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
  } = options
  const problem = checkDestination(destination)
  if (problem) return { ok: false, attempts: 0, reason: `${destination.name}：${problem}` }
  let last = ''
  for (let attempts = 1; attempts <= retries + 1; attempts++) {
    // 签名带时间戳，每次重试都按现在的时刻重算。
    const at = now()
    const payload = JSON.stringify(makeBody(at))
    const result = await attempt(destination, payload, doFetch, timeoutMs, at)
    if (result.ok) return { ok: true, attempts }
    last = `${destination.name}：${result.reason}`
    if (!result.retry || attempts > retries) return { ok: false, attempts, reason: last }
    // 对方让等得比单次超时还久，就不等了，直接记失败（告警的推送不值得堵着）。
    if (result.waitMs !== undefined && result.waitMs > timeoutMs) return { ok: false, attempts, reason: last }
    await sleep(result.waitMs ?? retryDelayMs)
  }
  return { ok: false, attempts: retries + 1, reason: last }
}

/** 还没存下的渠道测试没发出去：界面就在它的表单里说，去掉发送原因里的「渠道名：」前缀。 */
export const testFailed = (result: { reason: string }, name: string) => ({
  failed: result.reason.slice(name.length + 1),
})
