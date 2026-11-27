// SPDX-License-Identifier: AGPL-3.0-only AND MIT
/* oxlint-disable katana-i18n/no-cjk-literal -- 推送正文和失败原因这一版只有中文：服务端还没有界面语言的偏好可读，推到手机上的句子随哪种语言要另做决定（PR 里列为待定），不在这一步 */
// 告警的 Webhook 推送（决策记录 0041、#733 的第 2 到 4 条里「消息体」与「发送」两件事；目的地的存取与界面、触发事件的接线在后面的票）：
// 四种预设各是一个纯函数（触发记录 → 请求体），发送带超时与重试，目的地的 URL 当秘密：返回给调用方、写进日志的原因里不出现 URL。
//
// 出处（2026-11-09 读）：
// - 飞书自定义机器人：POST JSON `{"msg_type":"text","content":{"text":"…"}}`，成功回 `code: 0`；失败也可能回 HTTP 200 带非 0 的 `code`
//   （19024 关键词不匹配、19022 IP 不在白名单、19021 签名不对、9499 请求体不对，11232 限频）；请求体不超过 20 KB
//   （https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot）。签名校验（sign、timestamp）这一版不做。
// - Discord：Execute Webhook 的 `content` 最多 2000 个字符（https://docs.discord.com/developers/resources/webhook）。
// - Telegram：`https://api.telegram.org/bot<token>/sendMessage`，`chat_id` 与 `text`（1 到 4096 个字符）；
//   限流时 `parameters.retry_after` 是要等的秒数（https://core.telegram.org/bots/api#sendmessage）。
// - 企业微信群机器人（#2169，移植自 TSP backend/app/services/webhook_adapter.py 的 send_wecom，shy3130/tick-stock-panel，MIT，commit e9dd27d，2026-11-27 读）：
//   地址 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…（也认只填 key，补全地址）；POST JSON `{"msgtype":"text","text":{"content":"…"}}`，
//   成功回 HTTP 200 且 `errcode: 0`（45009 是频率限制，不重试：每个机器人每分钟最多 20 条，靠规则的冷却期与路由的合并压住）；TSP 把正文截到 500 字。
//   MIT 全文见 packages/alerts/src/ashare-rules.ts 的文件头。
// - 超时 5 秒、失败重试 2 次、最终失败不影响别的目的地：#733 的第 4 条（Curry 2026-10-22 定的告警推送方案）。

export type WebhookPreset = 'feishu' | 'discord' | 'telegram' | 'wecom' | 'json'

/** 目的地：Telegram 的 url 是带 token 的完整 sendMessage 地址，chatId 必填；别的预设不看 chatId。 */
export type WebhookDestination = { name: string; url: string; preset: WebhookPreset; chatId?: string }

/** 触发记录里推送要用的字段（`@katanaview/alerts` 的 AlertTrigger 满足这个形状；这里不依赖那个包，等服务接上告警时再说）。 */
export type AlertNotice = {
  id: string
  alert: string
  symbol: string
  condition: string
  price: number
  upper: number | null
  last: number
  at: number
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
}

const DISCORD_MAX = 2000
const TELEGRAM_MAX = 4096
/** 企业微信的正文长度：照 TSP 的 _MAX_LEN（500 字，换成字节最多 1500，在企业微信文本消息 2048 字节的上限之内，上限的数字待核对官方文档）。 */
const WECOM_MAX = 500

const CUT_MARK = '…（已截断）'
/** 超长的正文截到上限以内，末尾标明被截断了（不悄悄截断）。 */
export const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - CUT_MARK.length)}${CUT_MARK}`

export const WECOM_HOOK_PREFIX = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send'

/** 企业微信的地址只填 key 的补全成完整地址（TSP normalize_wecom_url）；不像 key 的原样返回，由 checkDestination 报错。 */
export function normalizeWebhookUrl(preset: WebhookPreset, url: string): string {
  const trimmed = url.trim()
  if (preset !== 'wecom' || trimmed === '' || trimmed.startsWith(WECOM_HOOK_PREFIX)) return trimmed
  if (/[\s/?]/.test(trimmed) || trimmed.length < 20) return trimmed
  return `${WECOM_HOOK_PREFIX}?key=${encodeURIComponent(trimmed)}`
}

/** 通用的一句话；时间用 UTC 的 ISO 格式（显示时区的偏好在界面里，服务端不知道）。 */
export function noticeText(notice: AlertNotice): string {
  const label = CONDITION_LABELS[notice.condition] ?? notice.condition
  const level = notice.upper === null ? `${notice.price}` : `${notice.price} 到 ${notice.upper}`
  return `${notice.symbol} 价格告警触发：最新价 ${notice.last}（${label} ${level}），${new Date(notice.at).toISOString()}`
}

/** 预设的请求体（通用的一句话加附带的字段）。Telegram 没有 chatId 时抛错（保存目的地时就该被 checkDestination 拦下）。 */
export function buildTextBody(
  destination: WebhookDestination,
  text: string,
  data: Record<string, unknown> = {},
): unknown {
  switch (destination.preset) {
    case 'feishu':
      return { msg_type: 'text', content: { text } }
    case 'discord':
      return { content: cut(text, DISCORD_MAX) }
    case 'telegram':
      if (!destination.chatId) throw new Error('Telegram 目的地要填 chatId')
      return { chat_id: destination.chatId, text: cut(text, TELEGRAM_MAX) }
    case 'wecom':
      return { msgtype: 'text', text: { content: cut(text, WECOM_MAX) } }
    case 'json':
      return { ...data, text }
  }
}

/** 价格告警的请求体：一句话是 noticeText，通用 JSON 预设带上整条触发记录。 */
export function buildBody(destination: WebhookDestination, notice: AlertNotice): unknown {
  return buildTextBody(destination, noticeText(notice), notice)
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
  if (destination.preset === 'wecom' && !destination.url.startsWith(WECOM_HOOK_PREFIX))
    return '企业微信的地址要以 https://qyapi.weixin.qq.com/cgi-bin/webhook/send 开头，或只填机器人的 key（至少 20 位）'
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

async function attempt(
  destination: WebhookDestination,
  payload: string,
  doFetch: typeof fetch,
  timeoutMs: number,
): Promise<Attempt> {
  try {
    // 超时信号管到响应体读完为止：头回来了、体迟迟不来，也算超时，走下面的重试。
    const response = await doFetch(destination.url, {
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
          reason: `飞书返回 code ${Number.isFinite(code) ? code : '缺失'}`,
          retry: code === FEISHU_RATE_LIMITED,
        }
      }
    }
    if (destination.preset === 'wecom') {
      const body = await parseJson(response)
      const code = Number(body?.errcode)
      // 回的不是 JSON 的当成功（TSP：ValueError 返回 True）；是 JSON 而 errcode 不是 0 才算失败。
      if (body !== null && code !== 0)
        return { ok: false, reason: `企业微信返回 errcode ${Number.isFinite(code) ? code : '缺失'}`, retry: false }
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
  return sendWebhookText(destination, noticeText(notice), notice, options)
}

/** 推一句话（加通用 JSON 预设里附带的字段）：监控事件、合并通知走这个。失败语义同 sendWebhook。 */
export async function sendWebhookText(
  destination: WebhookDestination,
  text: string,
  data: Record<string, unknown>,
  options: SendOptions = {},
): Promise<SendResult> {
  const {
    fetch: doFetch = globalThis.fetch,
    timeoutMs = 5000,
    retries = 2,
    retryDelayMs = 1000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options
  const problem = checkDestination(destination)
  if (problem) return { ok: false, attempts: 0, reason: `${destination.name}：${problem}` }
  const payload = JSON.stringify(buildTextBody(destination, text, data))
  let last = ''
  for (let attempts = 1; attempts <= retries + 1; attempts++) {
    const result = await attempt(destination, payload, doFetch, timeoutMs)
    if (result.ok) return { ok: true, attempts }
    last = `${destination.name}：${result.reason}`
    if (!result.retry || attempts > retries) return { ok: false, attempts, reason: last }
    // 对方让等得比单次超时还久，就不等了，直接记失败（告警的推送不值得堵着）。
    if (result.waitMs !== undefined && result.waitMs > timeoutMs) return { ok: false, attempts, reason: last }
    await sleep(result.waitMs ?? retryDelayMs)
  }
  return { ok: false, attempts: retries + 1, reason: last }
}
