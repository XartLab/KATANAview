// SPDX-License-Identifier: AGPL-3.0-only
// 下单检查台的真交易所那一半（#3585、#3522）：真的网关、台账、OKX 与币安场所，只有交易所那头是假的，会丢回执、迟到、断线，不开端口。
// 模拟盘撮合那一半在 order-lab.ts：它是同步的，没有网络，这些输入进不去。
// 收单时限写在这里，照官方文档，不引用代码里申报的数：申报短了，检查就红。
import type { DirectExchange, Order } from '@katanaview/ledger'
import type { ReportedOrder } from '@katanaview/execution'
import type { Venue, VenueLookup } from '@katanaview/execution/venues'
import type { LedgerWatchItem, TradingWatchItem } from '@katanaview/market/wire/trading'
import { createAsyncVenue } from '../packages/service/src/exchanges/async-venue.ts'
import { createClientIds } from '../packages/service/src/exchanges/binance/account/client-ids.ts'
import { BINANCE_RULES } from '../packages/service/src/exchanges/binance/rules.ts'
import { createBinanceTrade } from '../packages/service/src/exchanges/binance/account/trade.ts'
import type { TradeOutcome } from '../packages/service/src/exchanges/direct.ts'
import type { OkxTradeRest } from '../packages/service/src/exchanges/okx/trade/rest.ts'
import { createOkxVenue } from '../packages/service/src/exchanges/okx/trade/venue.ts'
import { createScope, systemClock } from '../packages/service/src/sources.ts'
import { createTrading } from '../packages/service/src/trading/ops.ts'

export type Fate = {
  /** 发出多久以后交易所收下；null 是在路上丢了。超过时限的交易所不收。 */
  lands: number | null
  /** 回话隔多久到；null 是回话丢了。 */
  reply: number | null
  /** 没有回话时隔多久才知道：连接被掐断是马上，没动静要等到请求超时。 */
  givesUp: number
  /** 推送迟到多久。 */
  push: number
  /** 同一条推送推几遍。 */
  pushes: number
}

type Kind = 'order' | 'algo'
type Held = {
  id: number
  clientId: string
  kind: Kind
  type: string
  qty: number
  price: string | null
  state: 'working' | 'filled' | 'canceled'
  at: number
  push: number
  pushes: number
}
type Sent = { clientId: string; kind: Kind; type: string; qty: number; price?: string | null }

/** 两家的请求超时都不超过这么久。 */
export const TIMEOUT_MS = 15_000
const QTY = 0.01
const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const lostReply: TradeOutcome<never> = { kind: 'unknown', message: 'timeout' }

/** 交易所那头：手上有哪些单、每个客户端号收到过几次下单请求。 */
function createBook(
  windowMs: number,
  fate: () => Fate,
  changed: (order: Held) => void,
  reached: (what: string) => void,
) {
  const orders: Held[] = []
  const sent = new Map<string, number>()
  /** 没给回话的，和什么时候没给的。 */
  const lost = new Map<string, number>()
  /** 问过它、当时还没有的。 */
  const missed = new Set<string>()
  const net = { up: true }
  const find = (match: (order: Held) => boolean) => orders.find(match) ?? null
  /** 一来一回：断着就没有回话。 */
  async function ask<T>(run: () => T): Promise<TradeOutcome<T>> {
    await after(20)
    if (!net.up) return lostReply
    const data = run()
    await after(20)
    return net.up ? { kind: 'ok', data } : lostReply
  }
  return {
    orders,
    sent,
    lost,
    net,
    ask,
    find,
    /** 按客户端号或委托号查。 */
    look(kind: Kind, id: string | undefined) {
      const held = find((item) => item.kind === kind && (item.clientId === id || String(item.id) === id))
      if (!held && id) missed.add(id)
      return held
    },
    async submit(order: Sent): Promise<TradeOutcome<Held>> {
      const { lands, reply, givesUp, push, pushes } = fate()
      sent.set(order.clientId, (sent.get(order.clientId) ?? 0) + 1)
      const lose = async (ms: number) => {
        await after(ms)
        lost.set(order.clientId, Date.now())
        return lostReply
      }
      const land = () => {
        if (missed.has(order.clientId)) reached('查过没有、随后才收下')
        const held: Held = {
          ...order,
          price: order.price ?? null,
          id: orders.length + 1,
          state: order.kind === 'order' && order.type === 'market' ? 'filled' : 'working',
          at: Date.now(),
          push,
          pushes,
        }
        orders.push(held)
        changed(held)
        return held
      }
      const accepted = lands !== null && lands < windowMs ? after(lands).then(land) : null
      if (accepted === null || reply === null || !net.up) {
        reached(accepted === null ? '丢回执、没收下' : '丢回执、收下了')
        return lose(givesUp)
      }
      const held = await accepted
      await after(reply)
      return net.up ? { kind: 'ok', data: held } : lose(0)
    },
    end(order: Held, state: 'filled' | 'canceled') {
      if (order.state !== 'working') return false
      order.state = state
      changed(order)
      return true
    },
  }
}
type Book = ReturnType<typeof createBook>

type Side = {
  instrument: string
  /**
   * 官方文档写的收单时限，毫秒。
   * 币安（rest-api.md「Timing security」）：不传 recvWindow 是 5000，时间戳最多能比它的钟快 1000。
   * OKX（docs-v5「REST Authentication」）：时间戳跟它的钟差 30 秒以内都收；我们的钟快 30 秒时，发出后 60 秒内都收。
   */
  windowMs: number
  venue(book: Book, lookup: VenueLookup, session: { up: () => boolean; watch: (on: () => void) => () => void }): Venue
}

const rejected = (code: string): TradeOutcome<never> => ({ kind: 'rejected', code, message: 'no such order' })

const binance: Side = {
  instrument: 'BTCUSDT-PERP.BINANCE',
  windowMs: 6_000,
  venue(book, lookup, session) {
    const orderRaw = (held: Held) => ({
      symbol: 'BTCUSDT',
      orderId: held.id,
      clientOrderId: held.clientId,
      avgPrice: held.state === 'filled' ? '60000' : '0',
      executedQty: held.state === 'filled' ? String(held.qty) : '0',
      status: { working: 'NEW', filled: 'FILLED', canceled: 'CANCELED' }[held.state],
      updateTime: held.at,
    })
    const algoRaw = (held: Held) => ({
      algoId: held.id,
      clientAlgoId: held.clientId,
      algoStatus: held.state === 'canceled' ? 'CANCELED' : 'NEW',
      updateTime: held.at,
    })
    const trade = async (method: string, path: string, params: Record<string, unknown> = {}) => {
      const algo = path.includes('algo')
      const clientId = String(
        params.clientAlgoId ?? (method === 'POST' ? params.newClientOrderId : params.origClientOrderId),
      )
      if (method === 'POST') {
        const outcome = await book.submit({
          clientId,
          kind: algo ? 'algo' : 'order',
          type: String(params.type).toLowerCase(),
          qty: Number(params.quantity),
          price: (params.price as string | undefined) ?? null,
        })
        return outcome.kind === 'ok'
          ? { ...outcome, data: algo ? algoRaw(outcome.data) : orderRaw(outcome.data) }
          : outcome
      }
      const outcome = await book.ask(() => {
        const held = book.look(algo ? 'algo' : 'order', typeof params.orderId === 'string' ? params.orderId : clientId)
        if (held && method === 'DELETE') book.end(held, 'canceled')
        return held && (algo ? algoRaw(held) : orderRaw(held))
      })
      return outcome.kind === 'ok' && outcome.data === null ? rejected(method === 'GET' ? '-2013' : '-2011') : outcome
    }
    const rest = { trade, call: () => Promise.reject(new Error('不读账户')) } as never
    const port = createBinanceTrade({ spot: rest, perp: rest, ids: createClientIds(), reread() {}, log() {} })
    return createAsyncVenue({
      provider: 'binance',
      label: 'Binance',
      noteName: 'Binance',
      landsMs: BINANCE_RULES.demo.landsMs,
      lookup,
      session: () =>
        session.up() ? ({ uid: '1', env: 'demo', permissions: ['read', 'trade'], trade: port } as never) : null,
      watch: session.watch,
      rules: () => ({ kind: 'perp', qtyStep: '0.001', minQty: '0.001' }),
      mark: { watch() {}, price: () => ({ price: '60000', time: Date.now() }) },
      tifs: ['GTC'],
      triggerPxTypes: ['last', 'mark'],
    })
  },
}

const okx: Side = {
  instrument: 'BTCUSDT-PERP.OKX',
  windowMs: 60_000,
  venue(book, lookup, session) {
    const raw = (held: Held) =>
      ({
        ordId: String(held.id),
        clOrdId: held.clientId,
        state: { working: 'live', filled: 'filled', canceled: 'canceled' }[held.state],
        accFillSz: held.state === 'filled' ? '1' : '0',
        avgPx: held.state === 'filled' ? '60000' : '',
        uTime: String(held.at),
      }) as never
    const algoRaw = (held: Held) =>
      ({
        algoId: String(held.id),
        algoClOrdId: held.clientId,
        state: held.state === 'canceled' ? 'canceled' : 'live',
      }) as never
    const cancel = async (kind: Kind, id: string | undefined) => {
      const outcome = await book.ask(() => {
        const held = book.look(kind, id)
        return held !== null && book.end(held, 'canceled')
      })
      return outcome.kind === 'ok' && !outcome.data ? rejected('51400') : (outcome as never)
    }
    const rest = {
      submit: async (params) => {
        const { clOrdId, ordType, px } = params
        const outcome = await book.submit({ clientId: clOrdId!, kind: 'order', type: ordType, qty: QTY, price: px })
        return outcome.kind === 'ok'
          ? { kind: 'ok', data: { ordId: String(outcome.data.id), clOrdId: clOrdId! } }
          : outcome
      },
      submitAlgo: async ({ algoClOrdId }) => {
        const outcome = await book.submit({ clientId: algoClOrdId!, kind: 'algo', type: 'stop', qty: QTY })
        return outcome.kind === 'ok'
          ? { kind: 'ok', data: { algoId: String(outcome.data.id), algoClOrdId: algoClOrdId! } }
          : outcome
      },
      order: (params) =>
        book.ask(() => {
          const held = book.look('order', 'clOrdId' in params ? params.clOrdId : params.ordId)
          return held && raw(held)
        }),
      algoOrder: (params) =>
        book.ask(() => {
          const held = book.look('algo', 'algoClOrdId' in params ? params.algoClOrdId : params.algoId)
          return held && algoRaw(held)
        }),
      cancel: (params) => cancel('order', 'clOrdId' in params ? params.clOrdId : params.ordId),
      cancelAlgo: ({ algoClOrdId, algoId }) => cancel('algo', algoClOrdId ?? algoId),
    } as Partial<OkxTradeRest> as OkxTradeRest
    const meta = { instId: 'BTC-USDT-SWAP', ref: okx.instrument, product: 'perp' as const, base: 'BTC', quote: 'USDT' }
    const prices = {
      mark: { watch() {}, price: () => '60000', at: () => Date.now(), onPrice: () => () => {} },
      quotes: { watch() {}, get: () => null, onPrice: () => () => {} },
    }
    return createOkxVenue({
      lookup,
      session: () => (session.up() ? { uid: '1', env: 'demo', permissions: ['read_only', 'trade'], rest } : null),
      watch: session.watch,
      metas: () => new Map([[okx.instrument, { ...meta, ctVal: 0.01, inverse: false, lotSz: 1, minSz: 1 }]]),
      prices: { demo: prices, live: prices },
    })
  },
}

/** 每家直连的交易所都要有一份：加一家没写，类型就不过。 */
export const SIDES: Record<DirectExchange, Side> = { okx, binance }

export async function exchangeLab(provider: DirectExchange, fate: () => Fate, reached: (what: string) => void) {
  const side = SIDES[provider]
  const identity = { provider, ref: `${provider}:1:demo`, env: 'demo' as const, name: provider, currency: 'USDT' }
  const watchers = new Set<() => void>()
  const report = (held: Held): ReportedOrder => ({
    exchangeOrderId: String(held.id),
    clientId: held.clientId,
    instrument: side.instrument,
    side: 'buy',
    type: held.type === 'market' ? 'market' : 'limit',
    tif: null,
    state: held.state,
    qty: String(held.qty),
    price: held.price,
    filledQty: held.state === 'filled' ? String(held.qty) : '0',
    avgPrice: held.state === 'filled' ? '60000' : null,
    createdAt: held.at,
    updatedAt: held.at,
    external: false,
  })
  const fillOf = (held: Held) => ({
    execId: `x${held.id}`,
    exchangeOrderId: String(held.id),
    clientId: held.clientId,
    instrument: side.instrument,
    side: 'buy' as const,
    qty: String(held.qty),
    price: '60000',
    time: held.at,
    fee: null,
    liquidity: null,
  })
  const plain = () => book.orders.filter((item) => item.kind === 'order')
  const filled = () => plain().filter((item) => item.state === 'filled')
  const positions = () =>
    filled().length === 0
      ? []
      : [{ instrument: side.instrument, qty: (filled().length * QTY).toFixed(2), avgPrice: '60000' }]
  /** 推过或该推的，按发生先后：断线后补发用。 */
  const history: {
    held: Held
    seq: number
    update: { orders: ReportedOrder[]; fills: ReturnType<typeof fillOf>[] }
  }[] = []
  const newest = new Map<number, number>()
  const deliver = ({ held, seq, update }: (typeof history)[number]) => {
    const last = newest.get(held.id) ?? -1
    if (seq === last) reached('重复推送')
    else if (seq < last) reached('乱序推送')
    newest.set(held.id, Math.max(seq, last))
    trading.reports.update(identity, { ...update, hedge: false })
  }
  const book = createBook(
    side.windowMs,
    fate,
    (held) => {
      // 条件单的推送不带普通委托，靠核实
      if (held.kind === 'algo') return
      const update = { orders: [report(held)], fills: held.state === 'filled' ? [fillOf(held)] : [] }
      const entry = { held, seq: history.length, update }
      history.push(entry)
      for (let n = 0; n < held.pushes; n += 1)
        setTimeout(
          () => {
            if (book.net.up) deliver(entry)
          },
          held.push * (n + 1),
        )
    },
    reached,
  )
  const trading = createTrading({
    scope: createScope([], systemClock),
    path: ':memory:',
    replayVenues: [],
    venues: [
      (lookup) =>
        side.venue(book, lookup, {
          up: () => book.net.up,
          watch: (on) => {
            watchers.add(on)
            return () => watchers.delete(on)
          },
        }),
    ],
  })
  trading.addSpecs([
    {
      ref: side.instrument,
      kind: 'linear',
      base: 'BTC',
      quote: 'USDT',
      tickSize: '0.1',
      contractSize: '1',
      qtyStep: '0.001',
      minQty: '0.001',
    },
  ])
  await trading.ready

  const abort = new AbortController()
  const call = { role: 'ui' as const, signal: abort.signal, fail: () => {} }
  const orders = new Map<string, Order>()
  let account = ''
  trading.host.stream('ledger.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type !== 'record') continue
        if (item.kind === 'orders') orders.set((item.record as Order).id, item.record as Order)
        if (item.kind === 'accounts') account = (item.record as { id: string }).id
      }
    },
  } as never)
  let unverified: readonly { orderId: string }[] = []
  trading.host.stream('trading.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as TradingWatchItem[]) if (item.kind === 'state') ({ unverified } = item.state)
    },
  } as never)

  /** resend：连上以后把以前的推送又补发一遍，旧的排在新的后面。 */
  const online = (resend = false) => {
    if (resend && !book.net.up && history.length > 0) reached('断线后补发')
    book.net.up = true
    trading.reports.link(identity, 'connected', false)
    trading.reports.snapshot(identity, {
      orders: plain().map(report),
      fills: filled().map(fillOf),
      positions: positions(),
      balances: null,
      hedge: false,
      at: Date.now(),
    })
    for (const on of watchers) on()
    if (resend) for (const entry of history.toReversed()) deliver(entry)
  }
  online()

  let n = 0
  const send = (op: string, params: Record<string, unknown>) =>
    trading.host.request(op as never, { cid: `cid-${(n += 1)}`, ...params }, call) as Promise<{
      ok: boolean
      id?: string
      message?: unknown
    }>
  return {
    side,
    book,
    orders,
    unverified: () => unverified,
    /** exits 是随单带的止盈止损。 */
    place: (type: 'limit' | 'market' | 'stop', exits = false) =>
      send('order.place', {
        request: {
          account,
          instrument: side.instrument,
          side: 'buy',
          type,
          qty: String(QTY),
          ...(exits ? { takeProfit: '80000', stopLoss: '40000' } : {}),
          ...(type === 'limit' ? { price: '50000' } : type === 'stop' ? { stopPrice: '70000' } : {}),
        },
      }),
    cancel: (order: string) => send('order.cancel', { order }),
    offline() {
      book.net.up = false
      trading.reports.link(identity, 'disconnected', false)
      for (const on of watchers) on()
    },
    online,
    close() {
      abort.abort()
      trading.close()
    },
  }
}
