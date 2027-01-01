// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 状态与失败原因这一版只有中文（同 webhook.ts 的说明：服务端还没有界面语言的偏好可读） */
// 推送渠道之企业微信智能机器人（长连接，#3104，TSP M17）：智能机器人开「API 模式 / 长连接」后，本机服务经一条 WebSocket 跟企业微信双向通信，
// 收到用户发给机器人的消息、进入会话事件时记下会话，告警用「主动发送消息」推到用户勾选的会话。
//
// 协议出处（官方文档 developer.work.weixin.qq.com/document/path/101463 本轮没打开：代理要人点放行、人不在，2026-12-24），改读企业微信官方
// 发布的 Node SDK @wecom/aibot-node-sdk 1.0.7（npm，MIT，WecomTeam，2026-12-24 读 dist/types/*.d.ts 与 dist/index.esm.js）：
// - 地址 wss://openws.work.weixin.qq.com（SDK 默认 wsUrl；TSP 注释同，私有部署另有地址，这一版不支持）。
// - 帧一律 { cmd, headers: { req_id }, body }；回执是没有 cmd、带同一个 req_id 与 errcode/errmsg 的帧。
// - 订阅 aibot_subscribe，body { bot_id, secret }，回执 errcode 为 0 算通过。
// - 心跳 ping（只有 headers），回执同上；SDK 默认 30 秒一次，连着 2 次没回执当连接已死（maxMissedPong = 2）。
// - 消息回调 aibot_msg_callback：body.chattype 是 single 或 group，body.chatid 只有群聊有，body.from.userid 是发消息的人。
// - 事件回调 aibot_event_callback：body.event.eventtype 为 enter_chat（用户当天首次进入单聊）、disconnected_event（有新连接建立，服务端通知旧连接后断开）。
// - 主动发送 aibot_send_msg：body { chatid, msgtype: 'markdown', markdown: { content } }，「无需依赖收到的回调帧」；单聊的 chatid 填用户的 userid。
// - 重连：SDK 是 1 秒起翻倍、封顶 30 秒；被挤下线（disconnected_event）不重连。
// 口径参考 TSP backend/app/services/wecom_bot_service.py（tick-stock-panel@2f9c84f，MIT，2026-12-24 读）：只做了连接、订阅、30 秒 ping、
// min(5·2^(n-1), 60) 秒退避，不收不发；状态只在日志里。我们照官方 SDK 的数，加上记会话、主动发送、挤下线不抢回、状态写成人话。
// Node 22 自带全局 WebSocket（undici），不加依赖。Secret 只在内存里用来订阅，不进日志、不进失败原因。

import type { SendResult } from './webhook.ts'
import { WECOM_BOT_MAX_BYTES } from './wecom-bot-message.ts'

/** 官方长连接地址（SDK 默认）；开发与测试由调用方换成本机的假服务端（dev/fake-wecom-bot.ts）。 */
export const WECOM_BOT_URL = 'wss://openws.work.weixin.qq.com'
/** 心跳间隔：SDK 默认 heartbeatInterval 30000；TSP 注释「官方要求 ≤30s，否则服务端断开」。 */
export const HEARTBEAT_MS = 30_000
/** 连着几次心跳没回执算断：SDK 的 maxMissedPong。 */
export const MAX_MISSED_PONGS = 2
/** 订阅等回执多久：SDK 的 requestTimeout 默认 10000（TSP 等 15 秒，取官方 SDK 的）。 */
export const SUBSCRIBE_TIMEOUT_MS = 10_000
/** 重连退避：SDK 的 reconnectInterval 1000 起翻倍、封顶 30 秒；SDK 默认试 10 次就放弃，推送渠道要一直在，我们不设次数（SDK 的 -1）。 */
export const RECONNECT_BASE_MS = 1000
export const RECONNECT_CAP_MS = 30_000
/** 记住多少个会话：起步值，待定，没有实测（设置里一屏勾得过来；多了按最近一次时刻淘汰最旧的）。测量挂在 #1996。 */
export const MAX_CHATS = 50

export type BotChat = { id: string; type: 'single' | 'group'; at: number }

/**
 * 连接状态，界面写成人话：
 * connecting 连接中；online 已连上；auth 凭证不对（不重连，等人改）；kicked 被别处的连接挤下线（不自动抢回，免得两台机器互踢）；
 * retrying 重连中（第几次、什么时候再试）；stopped 关了（渠道停用、删了）。
 */
export type BotState =
  | { kind: 'connecting'; since: number }
  | { kind: 'online'; since: number }
  | { kind: 'auth'; since: number; code: number | null }
  | { kind: 'kicked'; since: number }
  | { kind: 'retrying'; since: number; attempt: number; next: number }
  | { kind: 'stopped'; since: number }

export type BotTiming = {
  heartbeatMs: number
  subscribeTimeoutMs: number
  reconnectBaseMs: number
  reconnectCapMs: number
}

export type BotSendOutcome = { ok: true } | { ok: false; reason: string; retry: boolean }

export type WecomBotLink = {
  readonly botId: string
  state(): BotState
  chats(): BotChat[]
  /** 主动发一条 markdown 到一个会话；等官方回执，超时或 errcode 非 0 算失败。 */
  send(chatId: string, content: string, timeoutMs: number): Promise<BotSendOutcome>
  /** 人点的「重新连接」：被挤下线、凭证不对、停了之后重新连。 */
  reconnect(): void
  /** 换掉会话表与状态的回调（草稿连接转成渠道的连接时用，连接本身不动）。 */
  watch(handlers: {
    onChats?: (chats: BotChat[]) => void
    onState?: (state: BotState) => void
    keep?: () => readonly string[]
  }): void
  close(): void
}

type Frame = {
  cmd?: string
  headers?: { req_id?: string }
  body?: Record<string, unknown>
  errcode?: number
  errmsg?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** req_id 照 SDK 的 generateReqId：命令名_时刻_随机串（回执按前缀认是哪一类）。 */
const reqId = (cmd: string) => `${cmd}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`

/** 第 n 次重连前等多久（n 从 1 数）：min(base·2^(n-1), cap)。 */
export const backoffMs = (attempt: number, timing: Pick<BotTiming, 'reconnectBaseMs' | 'reconnectCapMs'>) =>
  Math.min(timing.reconnectBaseMs * 2 ** Math.max(0, attempt - 1), timing.reconnectCapMs)

/** 回调帧里的会话：群聊是 chatid，单聊是发消息的人的 userid（主动发送时单聊填 userid，SDK 的 sendMessage 注释）。 */
function chatOf(body: Record<string, unknown>, at: number): BotChat | null {
  const from = isRecord(body.from) && typeof body.from.userid === 'string' ? body.from.userid : ''
  if (body.chattype === 'group' && typeof body.chatid === 'string' && body.chatid !== '')
    return { id: body.chatid, type: 'group', at }
  if ((body.chattype === 'single' || body.chattype === undefined) && from !== '')
    return { id: from, type: 'single', at }
  return null
}

/**
 * 记下一个会话：同一个只更新时刻；表满了丢最久没动静、又没勾的那个。勾着的（keep）一个都不丢：丢了它照样收提醒，
 * 列表里却看不到、取消不了勾（#3113 评审）。表满且全是勾着的，新会话不记（界面写明「会话表满了」）。返回新表（按最近在前）。
 */
export function rememberChat(
  list: readonly BotChat[],
  chat: BotChat,
  max = MAX_CHATS,
  keep: ReadonlySet<string> = new Set(),
): BotChat[] {
  const byRecent = (items: BotChat[]) => items.sort((a, b) => b.at - a.at)
  if (list.some((item) => item.id === chat.id)) return byRecent(list.map((item) => (item.id === chat.id ? chat : item)))
  const next = byRecent([chat, ...list])
  while (next.length > max) {
    const drop = next.findLastIndex((item) => item.id !== chat.id && !keep.has(item.id))
    // 没有能丢的（全是勾着的）：新会话不记。
    if (drop < 0) return byRecent([...list])
    next.splice(drop, 1)
  }
  return next
}

export function createWecomBotLink(options: {
  botId: string
  secret: string
  url?: string
  now?: () => number
  timing?: Partial<BotTiming>
  /** 之前记下的会话（落盘的那份）。 */
  chats?: readonly BotChat[]
  /** 会话表变了（新会话进来或时刻更新）：调用方落盘。 */
  onChats?: (chats: BotChat[]) => void
  /** 勾着的会话（表满了也不丢）。 */
  keep?: () => readonly string[]
  /** 会话表上限；默认 MAX_CHATS（测试里调小）。 */
  maxChats?: number
  /** 状态变了。 */
  onState?: (state: BotState) => void
  /** 建好就连；false 时要等 reconnect()。 */
  start?: boolean
}): WecomBotLink {
  const now = options.now ?? Date.now
  const url = options.url ?? WECOM_BOT_URL
  const timing: BotTiming = {
    heartbeatMs: HEARTBEAT_MS,
    subscribeTimeoutMs: SUBSCRIBE_TIMEOUT_MS,
    reconnectBaseMs: RECONNECT_BASE_MS,
    reconnectCapMs: RECONNECT_CAP_MS,
    ...options.timing,
  }
  let state: BotState = { kind: 'stopped', since: now() }
  let chats: BotChat[] = [...(options.chats ?? [])]
  let socket: WebSocket | null = null
  /** 这一条连接为什么结束（决定 close 之后重不重连）。 */
  let ending: 'auth' | 'kicked' | 'manual' | null = null
  let authCode: number | null = null
  let attempt = 0
  let missed = 0
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let subscribeTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const pending = new Map<string, (frame: Frame) => void>()
  let handlers: {
    onChats?: (chats: BotChat[]) => void
    onState?: (state: BotState) => void
    keep?: () => readonly string[]
  } = {
    ...(options.onChats ? { onChats: options.onChats } : {}),
    ...(options.keep ? { keep: options.keep } : {}),
    ...(options.onState ? { onState: options.onState } : {}),
  }

  const setState = (next: BotState) => {
    state = next
    handlers.onState?.(next)
  }
  const clearTimers = () => {
    clearInterval(heartbeat)
    clearTimeout(subscribeTimer)
    heartbeat = undefined
    subscribeTimer = undefined
  }
  const failPending = () => {
    for (const [id, resolve] of pending) {
      pending.delete(id)
      resolve({ errcode: -1, errmsg: 'closed' })
    }
  }
  const write = (frame: Frame) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(frame))
  }

  const scheduleRetry = () => {
    attempt += 1
    const wait = backoffMs(attempt, timing)
    const since = now()
    setState({ kind: 'retrying', since, attempt, next: since + wait })
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      open()
    }, wait)
  }

  const onFrame = (frame: Frame) => {
    const id = frame.headers?.req_id ?? ''
    if (frame.cmd === undefined || frame.cmd === '') {
      if (id.startsWith('aibot_subscribe')) {
        clearTimeout(subscribeTimer)
        if (frame.errcode !== 0) {
          // 订阅不过：多半是 BotID 或 Secret 不对。重连没用，停下等人改（TSP 是 30 秒后再试，会一直刷失败）。
          ending = 'auth'
          authCode = typeof frame.errcode === 'number' ? frame.errcode : null
          socket?.close()
          return
        }
        attempt = 0
        missed = 0
        setState({ kind: 'online', since: now() })
        heartbeat = setInterval(() => {
          if (missed >= MAX_MISSED_PONGS) {
            // 连着两次心跳没回执：当连接已死，关掉走重连（SDK 同）。
            socket?.close()
            return
          }
          missed += 1
          write({ cmd: 'ping', headers: { req_id: reqId('ping') } })
        }, timing.heartbeatMs)
        return
      }
      if (id.startsWith('ping')) {
        if (frame.errcode === 0) missed = 0
        return
      }
      const resolve = pending.get(id)
      if (resolve) {
        pending.delete(id)
        resolve(frame)
      }
      return
    }
    const body = isRecord(frame.body) ? frame.body : {}
    if (frame.cmd === 'aibot_event_callback') {
      const event = isRecord(body.event) ? body.event.eventtype : undefined
      if (event === 'disconnected_event') {
        // 同一个机器人在别处连上了：服务端先发这条再断开旧连接。不抢回（两台机器会互踢），等人点「重新连接」。
        ending = 'kicked'
        return
      }
    }
    if (frame.cmd === 'aibot_msg_callback' || frame.cmd === 'aibot_event_callback') {
      const chat = chatOf(body, now())
      if (chat) {
        chats = rememberChat(chats, chat, options.maxChats ?? MAX_CHATS, new Set(handlers.keep?.() ?? []))
        handlers.onChats?.(chats)
      }
    }
  }

  function open() {
    clearTimers()
    ending = null
    missed = 0
    if (attempt === 0) setState({ kind: 'connecting', since: now() })
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch {
      scheduleRetry()
      return
    }
    socket = ws
    ws.addEventListener('open', () => {
      write({
        cmd: 'aibot_subscribe',
        headers: { req_id: reqId('aibot_subscribe') },
        body: { bot_id: options.botId, secret: options.secret },
      })
      subscribeTimer = setTimeout(() => ws.close(), timing.subscribeTimeoutMs)
    })
    ws.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return
      let parsed: unknown
      try {
        parsed = JSON.parse(event.data)
      } catch {
        return
      }
      if (isRecord(parsed)) onFrame(parsed as Frame)
    })
    ws.addEventListener('close', () => {
      if (socket !== ws) return
      socket = null
      clearTimers()
      failPending()
      if (ending === 'manual') return
      if (ending === 'auth') return setState({ kind: 'auth', since: now(), code: authCode })
      if (ending === 'kicked') return setState({ kind: 'kicked', since: now() })
      scheduleRetry()
    })
    // error 之后总会有 close，处理放在 close 里。
    ws.addEventListener('error', () => {})
  }

  const stop = () => {
    clearTimeout(retryTimer)
    retryTimer = undefined
    clearTimers()
    if (socket) {
      ending = 'manual'
      const ws = socket
      socket = null
      ws.close()
    }
    failPending()
  }

  if (options.start !== false) open()

  return {
    botId: options.botId,
    state: () => state,
    chats: () => [...chats],
    send(chatId, content, timeoutMs) {
      if (state.kind !== 'online' || !socket)
        return Promise.resolve({
          ok: false,
          reason: `机器人没连上（${stateText(state, now())}）`,
          retry: state.kind === 'retrying' || state.kind === 'connecting',
        })
      const id = reqId('aibot_send_msg')
      return new Promise<BotSendOutcome>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          resolve({ ok: false, reason: `企业微信 ${Math.round(timeoutMs / 1000)} 秒内没有回执（超时）`, retry: true })
        }, timeoutMs)
        pending.set(id, (frame) => {
          clearTimeout(timer)
          if (frame.errcode === 0) resolve({ ok: true })
          else if (frame.errcode === -1 && frame.errmsg === 'closed')
            resolve({ ok: false, reason: '发送途中连接断了', retry: true })
          else
            resolve({
              ok: false,
              // errcode 的含义官方文档没读到（待核对）：照实写码，不猜原因。errmsg 是服务端给的短语，先抹掉 Secret 再截断——
              // 这条原因会进投递记录、事件流和日志。
              reason: `企业微信拒收（errcode ${String(frame.errcode)}${frame.errmsg ? `，${frame.errmsg.replaceAll(options.secret, '***').slice(0, 80)}` : ''}）`,
              retry: false,
            })
        })
        write({
          cmd: 'aibot_send_msg',
          headers: { req_id: id },
          body: { chatid: chatId, msgtype: 'markdown', markdown: { content } },
        })
      })
    },
    watch(next) {
      handlers = { ...next }
    },
    reconnect() {
      stop()
      attempt = 0
      open()
    },
    close() {
      stop()
      setState({ kind: 'stopped', since: now() })
    },
  }
}

/** 状态的人话（失败原因、日志里用；界面另有自己的、可翻译的一份）。 */
export function stateText(state: BotState, at: number): string {
  switch (state.kind) {
    case 'connecting':
      return '连接中'
    case 'online':
      return '已连上'
    case 'auth':
      return `凭证不对：BotID 或 Secret 有误${state.code === null ? '' : `（errcode ${state.code}）`}`
    case 'kicked':
      return '被别处的连接挤下线了：同一个机器人只能连一处'
    case 'retrying':
      return `重连中（第 ${state.attempt} 次，${Math.max(0, Math.ceil((state.next - at) / 1000))} 秒后）`
    case 'stopped':
      return '已停用'
  }
}

/** 按 UTF-8 字节截到上限内，不在一个字符中间断开；截了就在末尾写「全文见 KATANAview」。 */
export function fitMarkdown(content: string, max = WECOM_BOT_MAX_BYTES): string {
  const size = (text: string) => Buffer.byteLength(text, 'utf8')
  if (size(content) <= max) return content
  const tail = '\n\n……（太长，截断了）全文见 KATANAview'
  const room = max - size(tail)
  let bytes = 0
  let out = ''
  for (const char of content) {
    bytes += size(char)
    if (bytes > room) break
    out += char
  }
  return `${out}${tail}`
}

export type WecomBotDestination = {
  name: string
  preset: 'wecom-bot'
  botId: string
  secret: string
  /** 用户勾了收提醒的会话编号。 */
  picked: readonly string[]
  /** 存档里记下的会话（长连接接着往上记）。 */
  chats: readonly BotChat[]
}

export type BotSendOptions = {
  /** 单次等回执多久：5000 毫秒，同 webhook.ts（#733 第 4 条）。 */
  timeoutMs?: number
  /** 失败后再试几次：2，同 webhook.ts（#733）。只重试超时、连接断了、正在重连这类。 */
  retries?: number
  /** 两次之间等多久：1000 毫秒，同 webhook.ts（没有依据的默认值，依据由 #1724 定）。 */
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
}

/**
 * 发给渠道勾的每个会话：一个会话一个会话地发、各自重试（一起重试会让已收到的会话收两遍）。
 * 全部到了算成功；有没到的算失败，原因写几个没到、第一个的原因。没勾会话直接失败，不悄悄当成功。
 */
export async function sendWecomBot(
  link: WecomBotLink | undefined,
  destination: Pick<WecomBotDestination, 'name' | 'picked'>,
  content: string,
  options: BotSendOptions = {},
): Promise<SendResult> {
  const {
    timeoutMs = 5000,
    retries = 2,
    retryDelayMs = 1000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options
  if (!link) return { ok: false, attempts: 0, reason: `${destination.name}：机器人没连上（渠道已停用）` }
  if (destination.picked.length === 0)
    return { ok: false, attempts: 0, reason: `${destination.name}：还没勾收提醒的会话` }
  const text = fitMarkdown(content)
  let most = 0
  const failed: string[] = []
  for (const chat of destination.picked) {
    let attempts = 0
    for (;;) {
      attempts += 1
      const result = await link.send(chat, text, timeoutMs)
      if (result.ok) break
      if (!result.retry || attempts > retries) {
        failed.push(result.reason)
        break
      }
      await sleep(retryDelayMs)
    }
    most = Math.max(most, attempts)
  }
  if (failed.length === 0) return { ok: true, attempts: most }
  const sent = destination.picked.length - failed.length
  return {
    ok: false,
    attempts: most,
    reason: `${destination.name}：${failed.length} 个会话没发到${sent > 0 ? `（${sent} 个已发到）` : ''}：${failed[0]}`,
  }
}
