// SPDX-License-Identifier: AGPL-3.0-only
// 假的企业微信智能机器人长连接服务端（#3104，单测与 e2e 用）：本机一个 WebSocket 端（ws 8.22.1，服务已有的依赖），
// 按官方帧格式应答（帧格式的出处见 alerts/wecom-bot.ts 的文件头：@wecom/aibot-node-sdk 1.0.7）：
// - aibot_subscribe：bot_id 与 secret 对上回 errcode 0，对不上回一个非 0 的 errcode（真服务端的码待核对，这里用 40001 只为造「凭证不对」）。
// - ping：回 errcode 0（ignorePings 打开时不回，造「心跳没回执」）。
// - aibot_send_msg：记下来，回 errcode 0（sendErrcode 设了就回它）。
// 测试能让它：发一条用户消息进来（单聊或群）、发进入会话事件、挤下线（先发 disconnected_event 再断开，同官方）、直接断线。
// 同一个机器人只留一条连接：新连接订阅成功时，旧连接收到 disconnected_event 后被断开（官方「新连接会挤掉旧的」）。不连外网。

import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'

export type SentMessage = { chatid: string; msgtype: string; content: string }

export type FakeWecomBot = {
  url: string
  readonly sent: SentMessage[]
  /** 订阅成功过几次（含重连）。 */
  readonly subscribes: number
  /** 现在有没有一条订阅成功的连接。 */
  online(): boolean
  /** 用户在单聊或群里给机器人发一句话。 */
  say(chat: { type: 'single'; userid: string } | { type: 'group'; chatid: string; userid: string }, text?: string): void
  /** 用户当天第一次进单聊。 */
  enter(userid: string): void
  /** 挤下线：先发 disconnected_event 再断开（同官方）。 */
  kick(): void
  /** 断线（网络断了那样，不发任何帧）。 */
  drop(): void
  /** 主动发送回这个 errcode（0 是正常）。 */
  sendErrcode: number
  /** 拒收时回的 errmsg。 */
  sendErrmsg: string
  /** 主动发送的回执先扣住（测「等回执期间又进来新会话」），release() 补发。 */
  holdSends: boolean
  release(): void
  /** 不回心跳。 */
  ignorePings: boolean
  /** 新连接一连上就断（造「重连中」：服务端或网络一直不通）。 */
  refuse: boolean
  /** 等收到第 n 条主动发送（从 1 数）。 */
  waitFor(count: number, timeoutMs?: number): Promise<SentMessage>
  /** 等到在线或掉线。 */
  waitOnline(online: boolean, timeoutMs?: number): Promise<void>
  close(): Promise<void>
}

const AUTH_FAILED = 40001

export async function startFakeWecomBot(
  options: { botId?: string; secret?: string; port?: number } = {},
): Promise<FakeWecomBot> {
  const botId = options.botId ?? 'bot-test'
  const secret = options.secret ?? 'right-secret'
  const sent: SentMessage[] = []
  const counters = { subscribes: 0 }
  const flags = { sendErrcode: 0, sendErrmsg: 'invalid', holdSends: false, ignorePings: false, refuse: false }
  const held: (() => void)[] = []
  let current: WebSocket | null = null
  const wakes: (() => void)[] = []
  const wake = () => {
    for (const item of wakes.splice(0)) item()
  }
  const server = new WebSocketServer({ host: '127.0.0.1', port: options.port ?? 0 })
  server.on('error', () => {})
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const port = (server.address() as AddressInfo).port
  const frame = (cmd: string, body: Record<string, unknown>) =>
    JSON.stringify({
      cmd,
      headers: { req_id: `${cmd}_${Date.now()}_${Math.random().toString(16).slice(2, 10)}` },
      body,
    })
  const ack = (socket: WebSocket, reqId: string, errcode: number) =>
    socket.send(
      JSON.stringify({ headers: { req_id: reqId }, errcode, errmsg: errcode === 0 ? 'ok' : flags.sendErrmsg }),
    )

  server.on('connection', (socket) => {
    socket.on('error', () => {})
    if (flags.refuse) {
      socket.terminate()
      return
    }
    socket.on('close', () => {
      if (current === socket) current = null
      wake()
    })
    socket.on('message', (data) => {
      let parsed: { cmd?: string; headers?: { req_id?: string }; body?: Record<string, unknown> }
      try {
        parsed = JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : '') as typeof parsed
      } catch {
        return
      }
      const reqId = parsed.headers?.req_id ?? ''
      if (parsed.cmd === 'aibot_subscribe') {
        const ok = parsed.body?.bot_id === botId && parsed.body?.secret === secret
        ack(socket, reqId, ok ? 0 : AUTH_FAILED)
        if (!ok) return
        // 新连接挤掉旧连接：旧的先收到 disconnected_event，再被断开。
        const old = current
        current = socket
        counters.subscribes += 1
        if (old && old !== socket) {
          old.send(frame('aibot_event_callback', { msgtype: 'event', event: { eventtype: 'disconnected_event' } }))
          old.close()
        }
        wake()
        return
      }
      if (parsed.cmd === 'ping') {
        if (!flags.ignorePings) ack(socket, reqId, 0)
        return
      }
      if (parsed.cmd === 'aibot_send_msg') {
        const body = parsed.body ?? {}
        const markdown = (body.markdown ?? {}) as { content?: unknown }
        if (flags.sendErrcode === 0)
          sent.push({
            chatid: typeof body.chatid === 'string' ? body.chatid : '',
            msgtype: typeof body.msgtype === 'string' ? body.msgtype : '',
            content: typeof markdown.content === 'string' ? markdown.content : '',
          })
        const errcode = flags.sendErrcode
        const reply = () => ack(socket, reqId, errcode)
        if (flags.holdSends) held.push(reply)
        else reply()
        wake()
      }
    })
  })

  const push = (cmd: string, body: Record<string, unknown>) => current?.send(frame(cmd, body))
  const until = async (done: () => boolean, timeoutMs: number, what: string) => {
    const deadline = Date.now() + timeoutMs
    while (!done()) {
      if (Date.now() > deadline) throw new Error(`fake wecom bot: timed out waiting for ${what}`)
      await new Promise<void>((resolve) => {
        wakes.push(resolve)
        setTimeout(resolve, 50)
      })
    }
  }

  return {
    url: `ws://127.0.0.1:${port}`,
    sent,
    get subscribes() {
      return counters.subscribes
    },
    get sendErrcode() {
      return flags.sendErrcode
    },
    set sendErrcode(value) {
      flags.sendErrcode = value
    },
    get refuse() {
      return flags.refuse
    },
    set refuse(value) {
      flags.refuse = value
    },
    get ignorePings() {
      return flags.ignorePings
    },
    set ignorePings(value) {
      flags.ignorePings = value
    },
    get sendErrmsg() {
      return flags.sendErrmsg
    },
    set sendErrmsg(value) {
      flags.sendErrmsg = value
    },
    get holdSends() {
      return flags.holdSends
    },
    set holdSends(value) {
      flags.holdSends = value
    },
    release() {
      for (const reply of held.splice(0)) reply()
    },
    online: () => current !== null,
    say(chat, text = 'hello') {
      push('aibot_msg_callback', {
        msgid: crypto.randomUUID(),
        aibotid: botId,
        chattype: chat.type,
        ...(chat.type === 'group' ? { chatid: chat.chatid } : {}),
        from: { userid: chat.userid },
        msgtype: 'text',
        text: { content: text },
      })
    },
    enter(userid) {
      push('aibot_event_callback', {
        msgid: crypto.randomUUID(),
        aibotid: botId,
        chattype: 'single',
        from: { userid },
        msgtype: 'event',
        event: { eventtype: 'enter_chat' },
      })
    },
    kick() {
      const socket = current
      if (!socket) return
      socket.send(frame('aibot_event_callback', { msgtype: 'event', event: { eventtype: 'disconnected_event' } }))
      socket.close()
    },
    drop() {
      current?.terminate()
    },
    waitFor: async (count, timeoutMs = 5000) => {
      await until(() => sent.length >= count, timeoutMs, `message #${count}`)
      return sent[count - 1]!
    },
    waitOnline: (online, timeoutMs = 5000) =>
      until(() => (current !== null) === online, timeoutMs, online ? 'online' : 'offline'),
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of server.clients) client.terminate()
        server.close(() => resolve())
      }),
  }
}
