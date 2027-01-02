// SPDX-License-Identifier: AGPL-3.0-only
import { setImmediate } from 'node:timers/promises'
import type { Order, Trade } from '@katanaview/ledger'
import type {
  LedgerWatchItem,
  PaperInstance,
  PaperStrategy,
  TradingRequestOp,
  TradingResult,
  TradingWatchItem,
} from '@katanaview/market/wire/trading'
import type { PineBar } from '@katanaview/pine-wasm'
import { createManualClock } from '../packages/service/src/dev/manual-clock.ts'
import { simAdapter } from '../packages/service/src/dev/sim-source.ts'
import { createScope } from '../packages/service/src/sources.ts'
import { createTrading } from '../packages/service/src/trading/ops.ts'
import { SIM1, T0 } from '../packages/service/src/trading/test-support.ts'

export { T0 }
export const step = 60_000

export function flat(n: number, price: (i: number) => number = () => 60000): PineBar[] {
  return Array.from({ length: n }, (_, i): PineBar => {
    const open = price(i)
    const close = price(i + 1)
    return [T0 + i * step, open, Math.max(open, close) + 5, Math.min(open, close) - 5, close, 100]
  })
}

function toBar([time, open, high, low, close, volume]: PineBar) {
  return { time, open, high, low, close, volume }
}

export async function rig(
  bars: PineBar[],
  path = ':memory:',
  time = bars[0]![0],
  opts: {
    ashare?: boolean
    onGetBars?: () => void
    reject?: (type: string, reduce: boolean) => boolean
    onOrder?: (order: Order) => void
  } = {},
) {
  const clock = createManualClock(time)
  const set = clock.set
  clock.set = (next) => {
    if (next < clock.now()) throw new Error(`手动时钟倒退 ${clock.now()} → ${next}`)
    set(next)
  }
  const scope = createScope([simAdapter()], clock, (s) =>
    createTrading({
      scope: s,
      path,
      replayVenues: ['sim'],
      testing: true,
      decorateVenue: (venue) => ({
        ...venue,
        submit(order, account) {
          if (opts.reject?.(order.type, order.reduceOnly === true))
            return { ok: false, code: 'venue', message: { id: 'test.reject', message: '模拟拒单' } }
          return venue.submit(order, account)
        },
      }),
    }),
  )
  const source = scope.resolve('sim', clock)!
  const feed = source.feed!
  const instrument = opts.ashare ? '600001.XSHG' : SIM1
  // SIM1 默认优先用订单簿。改用逐笔输入，仍由模拟场所撮合、网关记账。
  delete feed.paperBook
  const prints = new Set<(price: number, amount: number) => void>()
  if (opts.ashare) {
    source.subscribeQuotes = (_, listener, status) => {
      const send = (last: number) =>
        listener(
          new Map([
            [
              instrument,
              { last, prevClose: 1000, quoteTime: clock.now(), quoteVolume: 100, changePercent: (last - 1000) / 10 },
            ],
          ]),
        )
      prints.add(send)
      status?.(true)
      return () => prints.delete(send)
    }
  }
  feed.subscribeTrades = (_, listener, onStatus) => {
    const send = (price: number, amount: number) =>
      listener([{ id: String(clock.now()), time: clock.now(), price, amount, side: 'buy' }])
    prints.add(send)
    onStatus?.(true)
    return () => prints.delete(send)
  }
  feed.getBars = async ({ start, end, limit }) => {
    opts.onGetBars?.()
    const last = Math.min(end ?? Infinity, clock.now() - step)
    const history = bars.filter(([at]) => at >= (start ?? 0) && at <= last)
    return history.slice(-limit).map(toBar)
  }
  type Push = (bar: PineBar, backfill?: boolean, confirmed?: boolean) => void
  const subscriptions = new Set<{ push: Push; status: (up: boolean) => void }>()
  feed.subscribeBars = (_, onBar, onStatus) => {
    const subscription = {
      push(bar: PineBar, backfill = false, confirmed?: boolean) {
        const value = toBar(bar)
        onBar(confirmed === undefined ? value : { ...value, confirmed }, backfill)
      },
      status: (up: boolean) => onStatus?.(up),
    }
    subscriptions.add(subscription)
    return () => subscriptions.delete(subscription)
  }
  const push: Push = (bar, backfill, confirmed) => {
    for (const sub of subscriptions) sub.push(bar, backfill, confirmed)
  }
  const status = (up: boolean) => {
    for (const sub of subscriptions) sub.status(up)
  }

  const trading = scope.trading!
  await trading.ready
  const call = { role: 'ui' as const, signal: new AbortController().signal }
  const send = async (op: TradingRequestOp, params: Record<string, unknown> = {}) =>
    (await trading.host.request(op, { cid: crypto.randomUUID(), ...params }, call)) as TradingResult
  const orders = new Map<string, Order>()
  const trades = new Map<string, Trade>()
  let rows: PaperInstance[] = []
  const fail = (error: unknown) => {
    throw error
  }
  const stopState = trading.host.stream(
    'trading.watch',
    {},
    {
      ...call,
      fail,
      data(body) {
        for (const item of body as TradingWatchItem[]) if (item.kind === 'state') rows = item.state.paperInstances ?? []
      },
    },
  )
  const stopLedger = trading.host.stream(
    'ledger.watch',
    {},
    {
      ...call,
      fail,
      data(body) {
        for (const item of body as LedgerWatchItem[]) {
          if (item.type !== 'record') continue
          if (item.kind === 'orders') {
            const order = item.record as Order
            orders.set(order.id, order)
            opts.onOrder?.(order)
          } else if (item.kind === 'trades') {
            const trade = item.record as Trade
            trades.set(trade.id, trade)
          }
        }
      },
    },
  )
  const settle = () => setImmediate()
  await settle()
  let account = rows[0]?.account ?? ''
  async function start(source: string, loss = 1_000_000, extra: Partial<PaperStrategy> = {}) {
    if (!account) {
      const paper = await send('account.paper.open', {
        input: { name: '测试', market: opts.ashare ? 'ashare' : 'crypto', initialCash: '1000000' },
      })
      if (!paper.ok || !paper.id) throw new Error(JSON.stringify(paper))
      account = paper.id
    }
    const input: PaperStrategy = {
      account,
      instrument,
      interval: 'M1',
      intervalMs: step,
      tick: opts.ashare ? 0.01 : 0.1,
      adjust: 'none',
      feed: 'sim',
      from: bars[0]![0],
      quantity: 0.1,
      dailyLoss: loss,
      name: '测试',
      source,
      inputs: {},
      ...extra,
    }
    const reply = await send('strategy.paper.start', { input })
    if (!reply.ok || !reply.id) throw new Error(JSON.stringify(reply))
    clock.set(clock.now() + 1)
    await settle()
    return { id: reply.id, input }
  }
  async function print(price: number, dt = 100, amount = 100) {
    clock.set(clock.now() + dt)
    for (const listener of prints) listener(price, amount)
    await settle()
    // 成交后让策略读一次新仓位和盈亏，不在同一笔行情里撮合后续委托。
    clock.set(clock.now() + 1)
    await settle()
  }
  async function closeBar(i: number, price?: number) {
    const bar = bars[i]!
    clock.set(bar[0] + step)
    push(bar, false, true)
    await settle()
    await print(price ?? bars[i + 1]?.[1] ?? bar[4])
  }
  function net() {
    let qty = 0
    for (const trade of trades.values()) qty += (trade.side === 'buy' ? 1 : -1) * Number(trade.qty)
    return qty
  }
  function close() {
    stopState()
    stopLedger()
    trading.close()
  }
  return {
    start,
    send,
    clock,
    closeBar,
    print,
    settle,
    orders,
    trades,
    row: () => rows[0],
    rows: () => rows,
    net,
    push,
    status,
    acct: () => account,
    close,
  }
}
