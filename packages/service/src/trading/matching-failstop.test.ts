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
// 回放走真实预取、确认与命令队列。模拟盘保留已退订的回调，模拟在途推送。
async function run(source: (typeof sources)[number], mode: (typeof modes)[number], failAt = 0) {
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
  const initial = 1000
  const trade = (time: number, price: number, amount: number): Trade => ({
    id: String(time),
    time,
    price,
    amount,
    side: 'buy',
  })
  const entry = trade(noon - 1000, initial, 100)
  const first = [trade(noon + 100_000, 1020, 100), trade(noon + 100_001, 880, 100)]
  const next = trade(noon + 210_000, 100, 100)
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
    bar(noon + minute, 1020),
    bar(noon + 2 * minute, 880),
    bar(noon + 3 * minute, 100),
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
    if (armed && ++writes === failAt) {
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
    expect(gateway.place({ account, instrument, side: 'buy', type: 'market', qty: '10' }, 'ui')).toMatchObject({
      ok: true,
    })
    now = noon + 15_000
    if (paper) push([entry])
    if (!paper) replays.seen(1, now)
    await flush()
    const placed = gateway.place(
      {
        account,
        instrument,
        side: 'sell',
        type: 'limit',
        price: '1010',
        qty: '10',
        reduceOnly: true,
      },
      'ui',
    )
    if (!placed.ok || !placed.id) throw new Error(JSON.stringify(placed))
    now = noon + (source === 'bar' ? 195_000 : 135_000)
    const before = await store.ledgerPort.load()
    armed = true
    const send = () => (paper ? push(first) : replays.seen(1, now))
    if (failAt) {
      expect(send).toThrow('模拟落盘失败')
      expect(faults).toBe(1)
      expect(writes).toBe(failAt)
      expect(await store.ledgerPort.load()).toEqual(before)
      const message = paper
        ? '存盘失败，模拟撮合已停；重启本机服务后从上次存好的状态继续'
        : '存盘失败，模拟撮合已停；重新打开这次回放后从上次存好的状态继续'
      const rejected = { ok: false, code: 'venue', message: { message } }
      const id = placed.id
      const commands = () => [
        gateway.place({ account, instrument, side: 'buy', type: 'market', qty: '1' }, 'ui'),
        gateway.amend(id, { price: '990' }, 'ui'),
        gateway.cancel(id, 'ui'),
        gateway.reverse(account, instrument, 'ui'),
        gateway.close(account, instrument, 'ui'),
      ]
      now = noon + 4 * minute
      if (paper) push([next])
      else replays.seen(1, now)
      for (const tick of timers) tick()
      await flush()
      expect.soft(writes).toBe(failAt)
      expect.soft(await store.ledgerPort.load()).toEqual(before)
      const results = paper ? commands() : await replays.matching.turn(commands)
      for (const result of results) expect.soft(result).toMatchObject(rejected)
      expect(gateway.venues().find((v) => v.source === (paper ? 'paper' : 'replay'))).toMatchObject({
        state: 'stopped',
        reason: { message },
      })
      expect(await store.ledgerPort.load()).toEqual(before)
      expect(ledger.queryAll({ kind: 'orders' })).toEqual(before.records.orders)
      expect(ledger.queryAll({ kind: 'trades' })).toEqual(before.records.trades)
    } else send()
    armed = false
    const { records } = await store.ledgerPort.load()
    return { balance: ledger.derive().summary(account)!.balance, states: records.orders.map((o) => o.state), writes }
  } finally {
    commit.mockRestore()
    gateway.dispose()
    store.close()
  }
}

describe.each(sources)('%s 写盘失败即停', (source) => {
  describe.each(modes)('%s', (mode) => {
    it.each(source === 'paper' ? ['首笔', '末笔', '提交'] : ['首笔', '中间', '末笔', '提交'])(
      '平仓批次%s失败后不再撮合或强平，命令立即拒绝',
      async (where) => {
        const { balance, states, writes } = await run(source, mode)
        expect(states).toEqual(['filled', 'filled'])
        if (source === 'paper') expect(balance).toBe('1092.98')
        const last = writes - 1
        expect(last).toBeGreaterThanOrEqual(2)
        await run(
          source,
          mode,
          where === '提交' ? writes : where === '首笔' ? 1 : where === '末笔' ? last : Math.ceil(last / 2),
        )
      },
    )
  })
})
