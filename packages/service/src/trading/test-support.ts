// SPDX-License-Identifier: AGPL-3.0-only
// 交易协议测试共用的工具（算测试文件，文件名 test-support.ts 见依赖规则 no-test-in-product）：
// - 最薄的一层交易客户端：真 WebSocket 上按线路约定发 open 帧、收 data / done / error 帧。前端的链路核心（createLinkCore）只认市场包的 op，
//   交易这一族 op 的前端接线是 PR3，这里先只为测试；
// - 起服务（测试车道，每条车道一个交易模块）、造车道、开好回放账户的交易员。

import type { EngineHost } from '@katanaview/market/wire/engine'
import { createVenueSpy } from '@katanaview/execution/testing'
import { WebSocket } from 'ws'
import { generateToken } from '../access.ts'
import { createLanes } from '../dev/lanes.ts'
import { simAdapter } from '../dev/sim-source.ts'
import { createService, type Service } from '../server.ts'
import { createScope, systemClock } from '../sources.ts'
import { getTicket, send } from '../test-support.ts'

export type WireFault = { code: string; message: string }

export type Watch = {
  /** 收到的元素（每个 data 帧的数组摊平）。 */
  items: unknown[]
  /** 结束它的 error 帧；还没结束是 null。 */
  error: WireFault | null
  until(found: () => boolean, timeoutMs?: number): Promise<void>
  close(): void
}

export type TradingClient = {
  ws: WebSocket
  /** 请求型 op：返回那一条 data 帧的 body；出错抛 WireFault。 */
  request(op: string, params: Record<string, unknown>): Promise<unknown>
  /** 订阅型 op。 */
  watch(op: string, params?: Record<string, unknown>): Watch
  close(): void
}

export async function connectTrading(port: number, origin: string, token: string): Promise<TradingClient> {
  const ticket = await getTicket(port, origin, token)
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, ['katana.v6', `ticket.${ticket}`], {
    headers: { Origin: origin },
  })
  type Channel = {
    bodies: unknown[]
    done: boolean
    error: WireFault | null
    wake: (() => void)[]
  }
  const channels = new Map<string, Channel>()
  let counter = 0
  ws.on('message', (data) => {
    const frame = JSON.parse((data as Buffer).toString('utf8')) as {
      type: string
      id?: string
      body?: unknown
      code?: string
      message?: string
    }
    const channel = frame.id === undefined ? undefined : channels.get(frame.id)
    if (!channel) return
    if (frame.type === 'data') channel.bodies.push(frame.body)
    if (frame.type === 'done') channel.done = true
    if (frame.type === 'error') channel.error = { code: frame.code ?? 'internal', message: frame.message ?? '' }
    for (const wake of channel.wake.splice(0)) wake()
  })
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })

  const open = (op: string, params: Record<string, unknown>) => {
    counter += 1
    const id = String(counter)
    const channel: Channel = { bodies: [], done: false, error: null, wake: [] }
    channels.set(id, channel)
    ws.send(JSON.stringify({ type: 'open', id, op, params }))
    const until = async (found: () => boolean, timeoutMs = 20_000) => {
      const deadline = Date.now() + timeoutMs
      while (!found()) {
        if (Date.now() > deadline) throw new Error(`等不到 ${op}：${JSON.stringify(channel.bodies).slice(0, 400)}`)
        await new Promise<void>((resolve) => {
          channel.wake.push(resolve)
          setTimeout(resolve, 20)
        })
      }
    }
    return { id, channel, until }
  }

  return {
    ws,
    async request(op, params) {
      const { channel, until } = open(op, params)
      await until(() => channel.done || channel.error !== null)
      if (channel.error) throw channel.error
      return channel.bodies[0]
    },
    watch(op, params = {}) {
      const { id, channel, until } = open(op, params)
      const watch: Watch = {
        get items() {
          return channel.bodies.flatMap((body) => (Array.isArray(body) ? body : [body]))
        },
        get error() {
          return channel.error
        },
        until,
        close: () => ws.send(JSON.stringify({ type: 'close', id })),
      }
      return watch
    },
    close: () => ws.close(),
  }
}
export const ORIGIN = 'katana://app'
export const SIM1 = 'SIM1USDT-PERP.SIM'
export const T0 = Date.UTC(2026, 9, 6, 12, 0, 0)
const TOKEN = generateToken()
const ADMIN = generateToken()

/** 场所间谍：所有车道的场所都包着它，记下每一次发往场所的 submit。 */
export const spy = createVenueSpy()
const running: Service[] = []
const clients: TradingClient[] = []

export async function start(
  options: { dataDir?: string; engine?: EngineHost; venueHooks?: Parameters<typeof createVenueSpy>[0] } = {},
) {
  const adapters = [simAdapter()]
  const lanes = createLanes({
    adapters,
    main: createScope(adapters, systemClock),
    adminToken: ADMIN,
    engine: options.engine,
    trading: {
      replayVenues: ['sim'],
      decorateVenue: options.venueHooks ? createVenueSpy(options.venueHooks).decorate : spy.decorate,
      dataDir: options.dataDir,
    },
  })
  const service = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: '1.0.0', hub: lanes, dev: lanes })
  running.push(service)
  return { port: await service.listen(), service }
}

/** 关掉起过的服务和连接（afterEach 用）。 */
export async function cleanup() {
  for (const client of clients.splice(0)) client.close()
  await Promise.all(running.splice(0).map((service) => service.close()))
  spy.calls.submit.length = 0
}

/** 关掉某一个服务（测试里「关掉再起」用）；它的连接一起收。 */
export async function stop(service: Service) {
  running.splice(running.indexOf(service), 1)
  for (const client of clients.splice(0)) client.close()
  await service.close()
}

const control = (port: number, method: string, path: string, body?: unknown) =>
  send({
    port,
    method,
    path,
    headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

export async function lane(port: number, now = T0) {
  const reply = await control(port, 'POST', '/__test/lanes', { now })
  const made = JSON.parse(reply.body) as { lane: string; token: string; agentToken: string }
  const ui = await connectTrading(port, ORIGIN, made.token)
  const agent = await connectTrading(port, ORIGIN, made.agentToken)
  clients.push(ui, agent)
  return {
    ...made,
    ui,
    agent,
    setTime: (time: number) => control(port, 'POST', `/__test/lanes/${made.lane}/clock`, { now: time }),
  }
}

let counter = 0
export const cid = () => `cid-${(counter += 1)}-${Math.random().toString(36).slice(2)}`

export type Row = Record<string, unknown>
export type Snapshot = Record<string, Row[]>

/** 台账现在的全部记录（ledger.watch 首推的全量），按种类分。 */
export async function snapshot(client: TradingClient): Promise<Snapshot> {
  const watch = client.watch('ledger.watch')
  await watch.until(() => watch.items.some((item) => (item as { type: string }).type === 'synced'))
  watch.close()
  const out: Snapshot = {}
  for (const item of watch.items as { type: string; kind?: string; record?: Row }[])
    if (item.type === 'record' && item.kind && item.record) (out[item.kind] ??= []).push(item.record)
  return out
}
export const total = (snap: Snapshot) => Object.values(snap).reduce((sum, rows) => sum + rows.length, 0)

export type TradingState = {
  locked: { locked: boolean; at: number | null; by: string | null }
  pending: { id: string; state: string }[]
  unverified: { orderId: string }[]
  storage: { state: string; reasons: string[] }
  venues: unknown[]
}

/** trading.watch 现在的状态（订阅、拿第一条状态、退订）。 */
export async function tradingState(client: TradingClient): Promise<TradingState> {
  const watch = client.watch('trading.watch')
  await watch.until(() => watch.items.length > 0)
  watch.close()
  return (watch.items[0] as { state: TradingState }).state
}

/** 一条车道上的交易员：ui 与 agent 两个连接，回放账户开好（或接上次的），回放时刻由 advance 往前拨。 */
export async function trader(port: number, options: { now?: number; account?: string; at?: number } = {}) {
  const l = await lane(port, options.now)
  let rev = 1
  let at = options.at ?? T0 - 3_600_000
  const advance = async (ms = 5_000) => {
    at += ms
    await l.ui.request('replay.set', {
      session: 1,
      rev: rev++,
      step: 1000,
      speed: 1,
      playing: false,
      wall: T0 + 3_600_000 * 24,
      time: at,
    })
  }
  await advance(0)
  let account = options.account ?? ''
  if (account === '') {
    const opened = (await l.ui.request('account.replay.open', {
      cid: cid(),
      input: { name: '测试', currency: 'USDT', instrument: SIM1, initialCash: '100000' },
    })) as { ok: true; id: string }
    if (!opened.ok) throw new Error(`开回放账户失败：${JSON.stringify(opened)}`)
    account = opened.id
  } else {
    // 服务重启以后：场所里的挂单没了，账户落成「暂停、可继续」，续上才把挂单接回场所
    const resumed = await l.ui.request('account.replay.resume', { cid: cid(), account })
    if (!(resumed as { ok: boolean }).ok) throw new Error(`续回放账户失败：${JSON.stringify(resumed)}`)
  }
  await advance()
  const quote = l.ui.watch('account.quote.watch', { account, instruments: [SIM1] })
  await quote.until(() => quote.items.length > 0)
  const last = () => Number((quote.items.at(-1) as [string, string])[1])
  const order = (side: 'buy' | 'sell', qty: string, extra: Record<string, unknown> = {}) => ({
    account,
    instrument: SIM1,
    side,
    type: 'market',
    qty,
    ...extra,
  })
  const place = (request: Record<string, unknown>) => l.ui.request('order.place', { cid: cid(), request })
  const cmd = (op: string, params: Record<string, unknown> = {}) => l.ui.request(op, { cid: cid(), ...params })
  const net = async () => {
    const trades = (await snapshot(l.ui)).trades ?? []
    return trades.reduce((sum, trade) => sum + (trade.side === 'buy' ? 1 : -1) * Number(trade.qty), 0)
  }
  const working = async () => ((await snapshot(l.ui)).orders ?? []).filter((row) => row.state === 'working')
  /** 市价单要等下一批逐笔才成交：下单后拨一下回放时刻。 */
  const fill = async (side: 'buy' | 'sell', qty: string) => {
    const placed = await place(order(side, qty))
    await advance()
    return placed
  }
  const lock = (locked: boolean) => cmd('lock.set', { locked })
  const limitBelow = () => String(Math.round(last() * 0.9))
  return { ...l, account, advance, last, order, place, cmd, net, working, fill, lock, quote, limitBelow, at: () => at }
}
