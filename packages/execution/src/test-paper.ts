// SPDX-License-Identifier: AGPL-3.0-only
import {
  createLedger,
  createMemoryPort,
  type Account,
  type InstrumentInput,
  type Order,
  type Trade,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { createFreshGate, type FreshGate } from './fresh-price.ts'
import { createGateway } from './gateway.ts'
import type { MaintenanceBracket } from './margin-rules.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { PaperFeed, RawPrint, VenueFactory } from './types.ts'

// 测试用的加密模拟盘账户：真网关、真台账（在内存里），行情由测试一笔一笔喂。

export const BTC = 'BTCUSDT.P'
export const ETH = 'ETHUSDT.P'
export const SPOT = 'BTCUSDT.X'
const TICK: Record<string, string> = { [BTC]: '0.1', [ETH]: '0.01', [SPOT]: '0.1' }
const specOf = (ref: string): InstrumentInput | null =>
  TICK[ref]
    ? {
        ref,
        kind: ref === SPOT ? 'spot' : 'linear',
        base: ref.slice(0, 3),
        quote: 'USDT',
        tickSize: TICK[ref],
        contractSize: '1',
        qtyStep: '0.001',
      }
    : null

export async function setupPaper(
  cash = '1000000',
  input: Record<string, unknown> = {},
  brackets?: readonly MaintenanceBracket[],
  /** kept：接着用这份存储（服务重启），at 是重启的时刻；venues：再装几个场所。 */
  extra: { kept?: ReturnType<typeof createMemoryPort>; at?: number; venues?: VenueFactory[] } = {},
) {
  let now = extra.at ?? Date.UTC(2026, 11, 27)
  let id = extra.kept ? 100_000 : 0
  const tapes = new Map<string, Set<(prints: RawPrint[]) => void>>()
  const states = new Map<string, Set<(up: boolean) => void>>()
  /** 跟服务里的接线一样：价是不是新的由它定。 */
  const gates = new Map<string, FreshGate>()
  /** 每个品种这次连上的时刻。 */
  const starts = new Map<string, number>()
  const feed: PaperFeed = {
    now: () => now,
    tape: (instrument, onPrints, onState) => {
      const set = tapes.get(instrument) ?? new Set()
      tapes.set(instrument, set.add(onPrints))
      if (!gates.has(instrument)) {
        starts.set(instrument, now)
        const start = () => starts.get(instrument)!
        gates.set(instrument, createFreshGate({ local: () => now, offset: () => 0, start }))
      }
      const heard = states.get(instrument) ?? new Set()
      if (onState) states.set(instrument, heard.add(onState))
      return () => {
        set.delete(onPrints)
        if (onState) heard.delete(onState)
      }
    },
  }
  const port = extra.kept ?? createMemoryPort()
  const ledger = createLedger({
    open: () => Promise.resolve(port),
    now: () => now,
    newId: () => `l${++id}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const replay = createFakeReplayPort()
  const gateway = createGateway({
    ledger,
    ...(extra.venues ? { venues: extra.venues } : {}),
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: replay.port,
    paper: {
      feed,
      rules: {
        market: () => 'crypto',
        ashare: () => {
          throw new Error('没有 A 股')
        },
        sealed: () => null,
      },
    },
    specFor: specOf,
    newId: () => `g${++id}`,
    wallNow: () => now,
    riskPollMs: 0,
    ...(brackets
      ? { marginRulesFor: () => ({ maxLeverage: 125, defaultLeverage: 20, defaultMode: 'cross' as const, brackets }) }
      : {}),
  })
  const old = extra.kept && (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.source === 'paper')
  const opened = old
    ? { ok: true as const, id: old.id }
    : gateway.openPaperAccount({
        name: '模拟',
        market: 'crypto',
        initialCash: cash,
        slippageBps: '0',
        ...input,
      })
  if (!opened.ok) throw new Error(why(opened))
  const account = opened.id!
  const print = (
    instrument: string,
    price: number,
    book: { bid?: number; ask?: number; mark?: number } | null = {},
    /** 这一笔的量；reference 是没有新成交、只有标记价变了。 */
    more: {
      amount?: number
      mark?: number
      oldMark?: number
      reference?: true
      oldTrades?: true
      markStopped?: true
      /** 这个价自己的时间；不给就是现在。 */
      at?: number
    } = {},
  ) => {
    now += 1000
    const at = more.at ?? now
    const mark = more.mark ?? book?.mark
    const stopped = mark === undefined ? more.oldTrades : more.markStopped
    const fresh = !stopped && gates.get(instrument)?.take(at)
    const raw: RawPrint = {
      id: `p${now}`,
      time: at,
      ...(fresh ? { judge: { price: mark ?? price, source: mark === undefined ? 'last' : 'mark', at } } : {}),
      price,
      amount: more.amount ?? 1e12,
      side: 'unknown',
      // null：数据源没有买一卖一（OKX 的逐笔就是这样）
      ...(book ? { bid: book.bid ?? price, ask: book.ask ?? price } : {}),
      ...(mark === undefined ? {} : { mark }),
      ...(more.oldMark === undefined ? {} : { oldMark: more.oldMark }),
      ...(more.reference ? { reference: true } : {}),
      ...(more.oldTrades ? { oldTrades: true } : {}),
      ...(more.markStopped ? { markStopped: true } : {}),
    }
    for (const listener of tapes.get(instrument) ?? []) listener([raw])
  }
  const request = (instrument: string, side: 'buy' | 'sell', qty: string, price?: string) => ({
    account,
    instrument,
    side,
    type: price ? ('limit' as const) : ('market' as const),
    qty,
    ...(price ? { price } : {}),
  })
  const place = (...args: Parameters<typeof request>) => {
    const result = gateway.place(request(...args), 'ui')
    if (!result.ok) throw new Error(why(result))
  }
  const snapshot = () => gateway.margin.account(account)!
  const margin = (instrument: string) => snapshot().positions.find((item) => item.ref === instrument)!
  const estimate = async (...args: Parameters<typeof request>) => {
    const result = await gateway.margin.estimate(request(...args))
    if ('ok' in result) throw new Error(why(result))
    const after = result.after!
    return { ...result, after, row: after.positions.find((item) => item.ref === args[0]) }
  }
  const trades = () => ledger.queryAll({ kind: 'trades' }) as Trade[]
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  /** 这个品种的行情断开（false）或恢复（true）；返回现在的时刻。 */
  const feedUp = (instrument: string, up: boolean) => {
    starts.set(instrument, now)
    for (const listener of states.get(instrument) ?? []) listener(up)
    return now
  }
  return {
    gateway,
    ledger,
    port,
    replay,
    account,
    print,
    feedUp,
    request,
    place,
    snapshot,
    margin,
    estimate,
    trades,
    orders,
    now: () => now,
  }
}
