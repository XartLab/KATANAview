// SPDX-License-Identifier: AGPL-3.0-only
// 假的 QMT 桥（测试与 dev:all 用）：本机一个真的 WebSocket，说 bridges/qmt 的桥协议（exchanges/qmt/protocol.ts），
// 云端所有 QMT 相关的测试都用它；真 QMT 要用户在 Windows 上验收（docs/user/qmt-bridge.md）。
// 它会验下单令牌（与桥的 auth.py 同一套规则：签名、过期、重复用、改字段），所以能证明服务真的按逐笔授权在发；
// 会推送、回全量、接单、成交、拒单、放外部单（没有我们的委托备注、策略名是别的）、断线。
// 撮合是最小的：限价单价格到了最新价就按最新价成交，没到就挂着；买入成交增加持仓但不增加可用（T+1）。
// 涨跌停取前收盘 ±10%（可设）。

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import type { BridgeAsset, BridgeOrder, BridgePosition, BridgeTrade } from '../exchanges/qmt/protocol.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 假桥的回话文字是测试夹具，不进界面 */
type Frame = Record<string, unknown>
const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

export type FakeQmtBridge = {
  url: string
  token: string
  readonly account: string
  /** 收到的下单与撤单命令（含被拒的），按到达次序；测试据此证明「一个命令也没发出」。 */
  readonly commands: Frame[]
  /** 通过了令牌校验、真正交给「QMT」的单。 */
  readonly accepted: Frame[]
  xtConnected: boolean
  /** 设最新价（也是前收盘，涨跌停按它 ±10% 算）；挂着的单价格到了就成交。 */
  setPrice(code: string, price: string, preClose?: string): void
  /** 放一张外部单（QMT 客户端或 QMT 内策略下的）：没有我们的委托备注。fill 为真就按价格直接成交。 */
  placeExternal(order: {
    code: string
    side: 'buy' | 'sell'
    qty: number
    price: string
    strategy: string
    fill?: boolean
  }): void
  /** 下一张被接受的单随后被 QMT 废掉（ack 成功，随后推废单）。 */
  rejectNext(message: string): void
  /** 给一个持仓（可用数量单独给）。 */
  seedPosition(position: { code: string; volume: number; can_use: number; avg_price: string }): void
  /** 下一张单：lost 是没到桥；held 是桥收下了、QMT 还没做完，到 release 才生成委托。两种都没有回话。 */
  nextOrder: 'lost' | 'held' | null
  release(): void
  /** 不让连：断开以后一直连不上，直到改回 false。 */
  refusing: boolean
  /** 断开所有连接（服务会重连）。 */
  drop(): void
  /** 模拟 QMT 客户端掉线 / 恢复：推 xt 事件，掉线期间下单回 xt_down。 */
  setXt(connected: boolean): void
  /** 下一次 snapshot 之前，让「漏掉的」这些成交先发生（断线期间成交了：重连后的全量要补上）。 */
  fillSilently(orderId: string): void
  close(): Promise<void>
}

const SKEW_MS = 5000
const MAX_TTL_MS = 60_000

export async function startFakeQmtBridge(
  options: {
    account?: string
    token?: string
    port?: number
    env?: 'sim' | 'live'
  } = {},
): Promise<FakeQmtBridge> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: options.port ?? 0 })
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const clients = new Set<WebSocket>()
  const startedAt = Date.now()
  const used = new Map<string, number>()
  let seq = 0
  let nextOrder = 1000
  let nextTrade = 1
  let rejectMessage: string | null = null
  const prices = new Map<string, { price: number; preClose: number }>()
  const orders: BridgeOrder[] = []
  const trades: BridgeTrade[] = []
  const positions = new Map<string, BridgePosition>()
  let cash = 1_000_000
  /** 桥收下了、QMT 还没做完的单。 */
  const placing = new Map<string, () => void>()
  const key = (secret: string) => createHash('sha256').update(`katana-qmt-order-v1${secret}`).digest()

  const send = (client: WebSocket, frame: Frame) => client.send(JSON.stringify(frame))
  const push = (kind: string, data: unknown) => {
    seq += 1
    for (const client of clients) send(client, { type: 'event', seq, kind, data })
  }
  const asset = (): BridgeAsset => {
    const value = [...positions.values()].reduce((sum, item) => sum + item.volume * Number(item.avg_price), 0)
    return {
      cash: cash.toFixed(2),
      frozen: '0',
      market_value: value.toFixed(2),
      total: (cash + value).toFixed(2),
    }
  }
  const fmt = (value: number) => String(Number(value.toFixed(4)))

  function fill(order: BridgeOrder, price: number) {
    const qty = order.qty - order.traded
    if (qty <= 0) return
    order.traded = order.qty
    order.avg_price = fmt(price)
    order.status = 'filled'
    order.status_code = 56
    const trade: BridgeTrade = {
      trade_id: `T${nextTrade++}`,
      order_id: order.order_id,
      sysid: order.sysid,
      code: order.code,
      side: order.side,
      qty,
      price: fmt(price),
      amount: (qty * price).toFixed(2),
      remark: order.remark,
      strategy_name: order.strategy_name,
      time: Date.now(),
    }
    trades.push(trade)
    const held = positions.get(order.code) ?? {
      code: order.code,
      volume: 0,
      can_use: 0,
      avg_price: '0',
      market_value: '0',
    }
    if (order.side === 'buy') {
      const volume = held.volume + qty
      held.avg_price = fmt((held.volume * Number(held.avg_price) + qty * price) / volume)
      held.volume = volume
      cash -= qty * price
    } else {
      held.volume -= qty
      held.can_use -= qty
      cash += qty * price
    }
    if (held.volume === 0) positions.delete(order.code)
    else positions.set(order.code, held)
    push('order', order)
    push('trade', trade)
    if (held.volume > 0) push('position', held)
    push('asset', asset())
  }

  const crossing = (order: BridgeOrder): number | null => {
    const last = prices.get(order.code)?.price
    if (last === undefined) return null
    const limit = Number(order.price)
    return (order.side === 'buy' ? limit >= last : limit <= last) ? last : null
  }

  function verify(op: 'order' | 'cancel', frame: Frame): string | null {
    const token = frame.auth
    if (typeof token !== 'string') return 'missing_auth'
    const parts = token.split('.')
    if (parts.length !== 5 || parts[0] !== 'v1') return 'bad_auth'
    const [, nonce, iatText, expText, mac] = parts as [string, string, string, string, string]
    const iat = Number(iatText)
    const exp = Number(expText)
    const fields =
      op === 'order'
        ? ['order', frame.code, frame.side, frame.qty, frame.price, frame.remark].map(text).join('|')
        : ['cancel', text(frame.order_id)].join('|')
    const expected = createHmac('sha256', key(fake.token)).update(`${fields}|${nonce}|${iat}|${exp}`).digest('hex')
    if (mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return 'bad_auth'
    const now = Date.now()
    if (exp - iat > MAX_TTL_MS || iat > now + SKEW_MS) return 'bad_auth'
    if (now > exp + SKEW_MS || iat < startedAt - SKEW_MS) return 'expired'
    for (const [used_nonce, until] of used) if (now > until + SKEW_MS) used.delete(used_nonce)
    if (used.has(nonce)) return 'replayed'
    used.set(nonce, exp)
    return null
  }

  function onCommand(client: WebSocket, frame: Frame) {
    const id = frame.id
    const ack = (ok: boolean, extra: Frame = {}) => send(client, { type: 'ack', id, ok, ...extra })
    switch (frame.op) {
      case 'ping':
        return send(client, { type: 'pong', id, time: Date.now() })
      case 'snapshot':
        return send(client, {
          type: 'snapshot',
          id,
          time: Date.now(),
          asset: asset(),
          positions: [...positions.values()],
          orders,
          trades,
          placing: [...placing.keys()],
        })
      case 'limits': {
        const code = String(frame.code)
        const known = prices.get(code)
        return send(client, {
          type: 'limits',
          id,
          code,
          limits: known
            ? {
                up: fmt(Math.round(known.preClose * 110) / 100),
                down: fmt(Math.round(known.preClose * 90) / 100),
                pre_close: fmt(known.preClose),
              }
            : null,
        })
      }
      case 'order':
      case 'cancel': {
        if (frame.op === 'order' && fake.nextOrder === 'lost') return void (fake.nextOrder = null)
        fake.commands.push(frame)
        const problem = verify(frame.op, frame)
        if (problem) return ack(false, { code: problem, message: problem })
        if (!fake.xtConnected) return ack(false, { code: 'xt_down', message: 'QMT 客户端没连上' })
        fake.accepted.push(frame)
        if (frame.op === 'cancel') {
          const order = orders.find((item) => item.order_id === frame.order_id)
          if (!order || (order.status !== 'working' && order.status !== 'partial'))
            return ack(false, { code: 'xt_error', message: '没有这张可撤的单' })
          order.status = order.traded > 0 ? 'canceled' : 'canceled'
          order.status_code = order.traded > 0 ? 53 : 54
          ack(true)
          return push('order', order)
        }
        if (fake.nextOrder === 'held') {
          fake.nextOrder = null
          const remark = String(frame.remark)
          return void placing.set(remark, () => {
            placing.delete(remark)
            create(frame, () => {})
          })
        }
        return create(frame, ack)
      }
      default:
        return ack(false, { code: 'invalid', message: 'unknown op' })
    }
  }

  function create(frame: Frame, ack: (ok: boolean, extra?: Frame) => void) {
    const order: BridgeOrder = {
      order_id: String(nextOrder++),
      sysid: `S${nextOrder}`,
      code: String(frame.code),
      side: frame.side as 'buy' | 'sell',
      qty: Number(frame.qty),
      price: String(frame.price),
      traded: 0,
      avg_price: '0',
      status: 'working',
      status_code: 50,
      status_msg: '',
      remark: String(frame.remark),
      strategy_name: 'katana',
      time: Date.now(),
    }
    orders.push(order)
    ack(true, { order_id: order.order_id })
    if (rejectMessage !== null) {
      order.status = 'rejected'
      order.status_code = 57
      order.status_msg = rejectMessage
      rejectMessage = null
      return push('order', order)
    }
    push('order', order)
    const price = crossing(order)
    if (price !== null) fill(order, price)
  }

  server.on('connection', (client) => {
    if (fake.refusing) return client.terminate()
    let authed = false
    client.on('message', (raw: Buffer) => {
      let frame: Frame
      try {
        frame = JSON.parse(raw.toString()) as Frame
      } catch {
        return
      }
      if (!authed) {
        if (frame.op === 'auth' && frame.token === fake.token) {
          authed = true
          clients.add(client)
          return send(client, {
            type: 'hello',
            v: 2,
            account: fake.account,
            env: options.env ?? 'sim',
            xt: fake.xtConnected ? 'connected' : 'disconnected',
            time: Date.now(),
          })
        }
        send(client, { type: 'error', code: 'unauthorized', message: 'token 不对' })
        return client.close()
      }
      onCommand(client, frame)
    })
    client.on('close', () => clients.delete(client))
  })

  const fake: FakeQmtBridge = {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    token: options.token ?? 'fake-qmt-token-0123456789',
    account: options.account ?? '8800123456',
    commands: [],
    accepted: [],
    xtConnected: true,
    nextOrder: null,
    refusing: false,
    release() {
      for (const finish of placing.values()) finish()
    },
    setPrice(code, price, preClose) {
      prices.set(code, { price: Number(price), preClose: Number(preClose ?? prices.get(code)?.preClose ?? price) })
      for (const order of orders.filter((item) => item.status === 'working')) {
        const hit = crossing(order)
        if (hit !== null) fill(order, hit)
      }
    },
    placeExternal({ code, side, qty, price, strategy, fill: filled }) {
      const order: BridgeOrder = {
        order_id: String(nextOrder++),
        sysid: `S${nextOrder}`,
        code,
        side,
        qty,
        price,
        traded: 0,
        avg_price: '0',
        status: 'working',
        status_code: 50,
        status_msg: '',
        remark: '',
        strategy_name: strategy,
        time: Date.now(),
      }
      orders.push(order)
      push('order', order)
      if (filled) fill(order, Number(price))
    },
    rejectNext(message) {
      rejectMessage = message
    },
    seedPosition(position) {
      positions.set(position.code, { ...position, market_value: String(position.volume * Number(position.avg_price)) })
    },
    drop() {
      for (const client of clients) client.terminate()
      clients.clear()
    },
    setXt(connected) {
      fake.xtConnected = connected
      push('xt', { state: connected ? 'connected' : 'disconnected' })
    },
    fillSilently(orderId) {
      const order = orders.find((item) => item.order_id === orderId)
      const price = order ? (crossing(order) ?? Number(order.price)) : null
      if (!order || price === null) return
      const saved = new Set(clients)
      clients.clear()
      fill(order, price)
      for (const client of saved) clients.add(client)
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of server.clients) client.terminate()
        server.close(() => resolve())
      }),
  }
  return fake
}
