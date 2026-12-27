// SPDX-License-Identifier: AGPL-3.0-only
import {
  createLedger,
  createMemoryPort,
  dec,
  emptyRecords,
  LEDGER_FORMAT,
  LIVE_ORDER_STATES,
  type Account,
  type InstrumentSpec,
  type Intent,
  type Ledger,
  type MarginMode,
  type Order,
  type Trade,
} from '@katanaview/ledger'
import type { MarketNow, PaperFeed, RawPrint, ReplayPort } from './types.ts'

// 下单前预估用的账户副本（gateway.ts 的 marginEstimate）：一本内存台账，只装算得出「下了这张单会怎样」要的东西——
// 余额（一笔入金）、每一批没平的仓位（期初成交，均价和先平哪一批都跟真账户一样）、还挂着的单和它们的意图、品种规格、账户设置；
// 历史成交不抄，所以账户做过几万笔也一样快。行情由副本自己喂：先告诉场所各品种现在的价，再走让新单成交的那几笔（RawPrint.only：别的挂单原样冻结，
// 只有新单成交以后网关自己带走的——护着旧仓位的止损、放出来的冻结——才跟着变）。

const EVERY = 1e15

export async function copyAccount(from: {
  ledger: Ledger
  account: Account
  setting: { instrument: string; mode: MarginMode; leverage: number }
  time: number
  priceOf: (instrument: string) => Omit<MarketNow, 'live'> | null
}) {
  const batchId = 'copy'
  const { ledger: real, setting, priceOf } = from
  const { id, currency } = from.account
  let time = Math.max(from.time, from.account.replay?.lastTime ?? 0)
  const meta = { rev: 1, createdAt: time, updatedAt: time, deletedAt: null }
  const origin = 'ui' as const
  const account: Account = structuredClone(from.account)
  account.margin = [...(account.margin ?? []).filter((item) => item.instrument !== setting.instrument), setting]
  // 只走一笔行情，都按逐笔撮合（按 K 线估算的账户也一样：当作下一根从现在的价开盘）
  const bars = account.replay?.fidelity === 'bar'
  if (account.replay) delete account.replay.fidelity
  const records = emptyRecords()
  records.accounts = [account]
  records.instruments = structuredClone(real.queryAll({ kind: 'instruments' }) as InstrumentSpec[])
  records.trades = real
    .derive()
    .positions(id)
    .flatMap((row) =>
      row.lots.map((lot): Omit<Trade, 'seq'> => ({
        ...meta,
        id: `copy:${lot.id}`,
        accountId: id,
        instrument: row.instrument,
        kind: 'opening',
        side: lot.direction === 'long' ? 'buy' : 'sell',
        qty: lot.qty,
        price: lot.price,
        time: lot.time,
        execId: null,
        orderId: null,
        fees: [],
        liquidity: null,
        positionSide: null,
        effectHint: null,
        note: '',
        playbookId: null,
        batchId,
        origin,
        dedupeKey: null,
      })),
    )
    .map((trade, index) => ({ ...trade, seq: index + 1 }))
  const orders = real.queryAll({ kind: 'orders', account: id }) as Order[]
  const live = orders.filter((order) => LIVE_ORDER_STATES.includes(order.state))
  // 随单的腿要看入场单成交了多少，入场单结束了也抄上
  const parents = new Set(live.map((order) => order.exchangeOrderId?.split(':')[1]))
  records.orders = orders
    .filter((order) => live.includes(order) || parents.has(order.id))
    .map((order) => ({ ...structuredClone(order), batchId }))
  const intents = new Set(records.orders.map((order) => order.intentId))
  records.intents = (real.queryAll({ kind: 'intents', account: id }) as Intent[])
    .filter((intent) => intents.has(intent.id))
    .map((intent) => ({ ...structuredClone(intent), batchId }))
  const balance = real.derive().summary(id)?.balance ?? '0'
  if (!dec(balance).isZero())
    records.cashflows = [
      {
        ...meta,
        id: 'copy:cash',
        accountId: id,
        time: 0,
        kind: 'deposit',
        currency,
        amount: balance,
        instrument: null,
        note: '',
        batchId,
        origin,
      },
    ]
  // 真账户那边的导入批次不抄：副本里的记录都算一批，已经生效
  records.batches = [
    {
      ...meta,
      id: batchId,
      time,
      origin,
      actionType: 'copy',
      accountId: id,
      state: 'applied',
      added: 0,
      skipped: 0,
      file: null,
      ids: {
        trades: [],
        orders: [],
        cashflows: [],
        intents: [],
        strategyVersions: [],
        accountSnapshots: [],
        reconcileRuns: [],
      },
    },
  ]

  const ledger = createLedger({
    open: () =>
      Promise.resolve({
        ...createMemoryPort({ format: LEDGER_FORMAT }),
        load: () => Promise.resolve({ format: LEDGER_FORMAT, records, rev: 1 }),
      }),
    now: () => time,
  })
  await ledger.ready

  const tapes = new Map<string, (prints: RawPrint[]) => void>()
  let count = 0
  const printOf = (price: string, book: Omit<MarketNow, 'last' | 'live'>): RawPrint => ({
    id: `copy:${(count += 1)}`,
    time,
    price: Number(price),
    amount: EVERY,
    side: 'unknown',
    ...(book.bid === null ? {} : { bid: Number(book.bid) }),
    ...(book.ask === null ? {} : { ask: Number(book.ask) }),
    ...(book.mark === null ? {} : { mark: Number(book.mark) }),
    ...(book.oldMark ? { oldMark: Number(book.oldMark) } : {}),
  })
  const tape = (instrument: string, onPrints: (prints: RawPrint[]) => void, onState?: (up: boolean) => void) => {
    tapes.set(instrument, onPrints)
    const now = priceOf(instrument)
    if (now) onPrints([{ ...printOf(now.last, now), reference: true, ...(now.oldTrades ? { oldTrades: true } : {}) }])
    if (now?.stoppedAt != null) onState?.(false)
    return () => void tapes.delete(instrument)
  }
  const feed: PaperFeed = { now: () => time, tape }
  const replay: ReplayPort = {
    current: () => (account.source === 'replay' ? { session: 1, time } : null),
    subscribe: () => () => {},
    fidelity: () => 'tick',
    ...(bars ? { barCopy: true as const } : {}),
    tape: (_session, instrument, onPrints, onState) => {
      const stop = tape(instrument, onPrints)
      onState(null)
      return stop
    },
    bars: () => () => {},
  }

  const orderOf = (orderId: string) =>
    (ledger.queryAll({ kind: 'orders', account: id }) as Order[]).find((o) => o.id === orderId)
  /** 走让这张单成交的行情，返回它的成交：市价、越过对手价的限价先按现在的价和盘口；挂着的走到它的限价；止损先走到触发价。 */
  function fill(orderId: string, instrument: string): Trade[] {
    const now = priceOf(instrument)
    const order = orderOf(orderId)
    const step = (raw: RawPrint) => {
      if (!LIVE_ORDER_STATES.includes(orderOf(orderId)?.state ?? 'canceled')) return
      time += 1
      tapes.get(instrument)?.([{ ...raw, time, only: orderId }])
    }
    // 走到别的价时盘口是什么样不知道，不编；有标记价的当它一起走到
    const reach = (price: string) =>
      step(printOf(price, { bid: null, ask: null, mark: now?.mark ? price : null, oldMark: now?.oldMark ?? null }))
    if (order?.stopPrice) reach(order.stopPrice)
    else if (now && order?.type === 'market') step(printOf(now.last, now))
    else if (now && order?.crossing) {
      // 吃单还是挂着，副本的场所按这份盘口定过了（roleOf）。最新价已经超出限价时，吃的是对手的报价
      const beyond = order.side === 'buy' ? dec(now.last).gt(order.price!) : dec(now.last).lt(order.price!)
      const quote = order.side === 'buy' ? now.ask : now.bid
      step(printOf(beyond && quote !== null ? quote : now.last, now))
    }
    if (order?.price) reach(order.price)
    return (ledger.queryAll({ kind: 'trades', account: id }) as Trade[]).filter((trade) => trade.orderId === orderId)
  }
  return { account, ledger, feed, replay, now: () => time, fill }
}
