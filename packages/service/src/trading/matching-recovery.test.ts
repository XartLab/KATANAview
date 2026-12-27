// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from 'node:sqlite'
import { createGateway } from '@katanaview/execution'
import { createJudgePrices } from '@katanaview/execution/judge-price'
import { createLedger } from '@katanaview/ledger'
import { createReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import type { Bar, Trade } from '@katanaview/market/wire/datafeed'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { describe, expect, it, vi } from 'vite-plus/test'
import { createPaper } from './paper.ts'
import { openTradingStore } from './store.ts'
import { createReplayPort, type ReplayScope } from './venues.ts'

const instrument = 'BTCUSDT-PERP.OKX'
const noon = Date.UTC(2026, 11, 27, 12)
const minute = 60_000
const sources = ['paper', 'tick', 'bar'] as const
const modes = ['cross', 'isolated'] as const
type Scenario = {
  source: (typeof sources)[number]
  mode: (typeof modes)[number]
  close: boolean
  qty: number
  limit: number
  prices: number[]
  volume: number
}

// 回放走真实的预取、确认与命令队列。模拟盘由实时来源推送，不靠测试重新建网关。
async function run({ source, mode, close, qty, limit, prices, volume }: Scenario, failAt = 0, failures = 1) {
  const store = openTradingStore({ path: ':memory:' })
  const paper = source === 'paper'
  let now = noon - minute
  const timers = new Set<() => void>()
  const clock: ServiceClock = {
    now: () => (paper ? now : noon + 86_400_000),
    every: (_, tick) => {
      timers.add(tick)
      return () => void timers.delete(tick)
    },
  }
  const replays = createReplayRegistry(clock)
  const initial = close ? 1000 : 100
  const trade = (time: number, price: number, amount: number): Trade => ({
    id: String(time),
    time,
    price,
    amount,
    side: 'buy',
  })
  const entry = trade(noon - 1000, initial, 100)
  const first = prices.map((price, i) => trade(noon + 100_000 + i, price, volume))
  const next = trade(noon + 140_000, close ? 1000 : 80, 10)
  const bar = (time: number, price: number): Bar => ({
    time,
    open: price,
    high: price,
    low: price,
    close: price,
    volume: 100,
  })
  const bars = [
    bar(noon - 2 * minute, initial),
    bar(noon - minute, initial),
    bar(noon, initial),
    ...(close
      ? prices.map((p, i) => bar(noon + (1 + i) * minute, p))
      : [prices[0]!, 80].map((low, i) => ({
          ...bar(noon + (1 + i) * minute, 100),
          high: 110,
          low,
          volume: i ? 10 : volume,
        }))),
  ]
  let push: (batch: Trade[]) => void = () => {
    throw new Error('未订阅')
  }
  const feed: ServedFeed = {
    getBars: async ({ start = 0, end = Infinity }) => bars.filter((b) => b.time >= start && b.time <= end),
    getTrades: async ({ start = 0, end = Infinity }) =>
      [entry, ...first, next].filter((t) => t.time >= start && t.time <= end),
    subscribeBars: () => () => {},
    subscribeTrades: (_, listener) => {
      push = listener
      return () => {}
    },
  }
  const scope: ReplayScope = {
    clock,
    replays,
    sources: {
      list: () => [
        {
          id: 'okx',
          venues: ['OKX'],
          replayHistory: [
            { product: 'perp', finest: 'M1', tradesWindowMs: source === 'bar' ? 1000 : null, text: '没有逐笔' },
          ],
        } as unknown as SourceInfo,
      ],
    },
    resolve: () => ({ feed, history: feed, liquidationPrice: 'last' }),
  }
  replays.set({ session: 1, time: now, playing: false, speed: 1, step: 1000, wall: clock.now(), rev: 1 })
  let writes = 0
  let armed = false
  let faults = 0
  let id = 0
  function writing() {
    if (armed && ++writes === failAt && faults < failures) {
      faults++
      throw new Error('模拟落盘失败')
    }
  }
  const ledger = createLedger({
    open: async () => ({
      ...store.ledgerPort,
      commitSync(changes) {
        writing()
        return store.ledgerPort.commitSync!(changes)
      },
    }),
    now: () => now,
    newId: () => `l${++id}`,
  })
  await ledger.ready
  const live = createPaper(
    scope,
    ['okx'],
    () => true,
    undefined,
    createJudgePrices(() => now, 0),
  )
  const gateway = createGateway({
    ledger,
    storage: store.kv,
    transaction: store.transaction,
    riskPollMs: 0,
    wallNow: () => now,
    newId: () => `g${++id}`,
    specFor: () => ({
      ref: instrument,
      kind: 'linear',
      base: 'BTC',
      quote: 'USDT',
      tickSize: '1',
      contractSize: '1',
      qtyStep: '0',
    }),
    replay: createReplayPort(scope, ['okx'], () => ({ kind: 'linear' })),
    paper: live,
  })
  const flush = async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve()
  }
  // 模拟盘单笔成交只有 trade.add 和 order.update 两次台账写，另覆盖最外层 SQLite 提交。
  const exec = DatabaseSync.prototype.exec
  const commit = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
    if (sql === 'COMMIT') writing()
    return exec.call(this, sql)
  })
  try {
    const common = { name: source, currency: 'USDT', initialCash: '1000' }
    const opened = paper
      ? gateway.openPaperAccount({ ...common, market: 'crypto', slippageBps: '0' })
      : gateway.openReplayAccount({ ...common, instrument })
    if (!opened.ok || !opened.id) throw new Error(JSON.stringify(opened))
    const account = opened.id
    await flush()
    if (mode === 'isolated') expect(gateway.setMarginMode(account, instrument, mode, 'ui')).toMatchObject({ ok: true })
    if (!close && mode === 'isolated')
      expect(gateway.setLeverage(account, instrument, 5, 'ui')).toMatchObject({ ok: true })
    if (close)
      expect(gateway.place({ account, instrument, side: 'buy', type: 'market', qty: String(qty) }, 'ui')).toMatchObject(
        { ok: true },
      )
    now = noon + 15_000
    if (paper && close) push([entry])
    if (!paper) replays.seen(1, now)
    await flush()
    expect(
      gateway.place(
        {
          account,
          instrument,
          side: close ? 'sell' : 'buy',
          type: 'limit',
          price: String(limit),
          qty: String(qty),
          reduceOnly: close,
        },
        'ui',
      ),
    ).toMatchObject({ ok: true })
    now = noon + (close && source === 'bar' ? 195_000 : 135_000)
    armed = true
    const send = () => (paper ? push(first) : replays.seen(1, now))
    if (failAt) {
      for (let attempt = 1; attempt <= failures; attempt++) {
        writes = 0
        expect(send).toThrow(/模拟落盘失败/)
        await flush()
        for (const tick of timers) tick()
        await flush()
        expect(faults).toBe(attempt)
        expect(writes).toBe(failAt)
      }
    } else send()
    armed = false
    if (paper && close && failAt && failures === 1) push(first)
    if (failAt && failures === 2) {
      if (paper) live.flush()
      else expect(await replays.matching.turn((ready) => ready)).toBe(true)
      await flush()
    }
    now = noon + 4 * minute
    if (paper) {
      push([next])
    } else {
      replays.seen(1, now)
      await flush()
      expect(replays.matching.current()?.time).toBe(now)
      expect(replays.matching.settled()).toBe(true)
      expect(await replays.matching.turn((ready) => ready)).toBe(true)
    }
    const { records } = await store.ledgerPort.load()
    const result = {
      balance: ledger.derive().summary(account)!.balance,
      positions: ledger
        .derive()
        .positions(account)
        .map(({ lots, ...row }) => ({ ...row, lots: lots.map(({ id: _, ...lot }) => lot) })),
      trades: records.trades.map(({ side, qty, price, time, fees, liquidity, pricing, execId, orderId }) => ({
        side,
        qty,
        price,
        time,
        fees,
        liquidity,
        pricing,
        order: records.orders.findIndex((order) => order.id === orderId),
        fill: execId?.slice(orderId?.length),
      })),
      orders: records.orders.map(({ state, side, qty, price, filledQty, avgPrice, endedAt, liquidation }) => ({
        state,
        side,
        qty,
        price,
        filledQty,
        avgPrice,
        endedAt,
        liquidation,
      })),
      matched: records.accounts[0]!.replay?.matchedTo,
    }
    return { result, writes }
  } finally {
    commit.mockRestore()
    gateway.dispose()
    store.close()
  }
}

function writeIndex(where: string, writes: number) {
  expect(writes).toBeGreaterThanOrEqual(3)
  if (where === '提交') return writes
  if (where === '首笔') return 1
  if (where === '末笔') return writes - 1
  return Math.ceil(writes / 2)
}

describe.each(sources)('%s 写盘失败后恢复', (source) => {
  describe.each(modes)('%s', (mode) => {
    it.each(['首笔', '中间', '末笔', '提交'])('1020 → 880 先按 1010 减仓，%s失败', async (where) => {
      const plan = { source, mode, close: true, qty: 10, limit: 1010, prices: [1020, 880], volume: 100 }
      const { result, writes } = await run(plan)
      expect(result.orders.map((o) => o.state)).toEqual(['filled', 'filled'])
      if (source === 'paper') expect(result.balance).toBe('1092.98')
      expect((await run(plan, writeIndex(where, writes))).result).toEqual(result)
    })
    it.each(['首笔', '中间', '末笔', '提交'])('部分成交后继续推进，%s失败', async (where) => {
      const plan = { source, mode, close: false, qty: 25, limit: 90, prices: [80], volume: 10 }
      const { result, writes } = await run(plan)
      expect(result.positions[0]?.qty).toBe(source === 'bar' ? '10' : '20')
      expect((await run(plan, writeIndex(where, writes))).result).toEqual(result)
    })
  })
})

it.each([3260, 1020, 880, 120215, 120400])(
  '随机行情、下单、落盘故障与连续运行一致，种子 %i',
  async (seed) => {
    let state = seed
    const random = (n: number) => Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n)
    for (let i = 0; i < 100; i++) {
      const close = random(2) === 1
      const plan = {
        source: sources[random(3)]!,
        mode: modes[random(2)]!,
        close,
        qty: close ? 1 + random(16) : 10 + random(35),
        limit: close ? 1001 + random(18) : 86 + random(10),
        prices: close ? [1020 + random(50), 850 + random(200)] : [77 + random(8)],
        volume: 2 + random(20),
      }
      const { result, writes } = await run(plan)
      expect(writes).toBeGreaterThan(0)
      expect((await run(plan, 1 + random(writes), 1 + random(2))).result, JSON.stringify({ seed, i, plan })).toEqual(
        result,
      )
    }
  },
  120_000,
)
