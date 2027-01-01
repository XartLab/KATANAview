// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { dec, type SliceRun } from '@katanaview/ledger'
import { simulation } from './slice.ts'
import { BTC, setupPaper } from './test-paper.ts'

const iceberg = {
  kind: 'smart_iceberg',
  szLimit: '1',
  lmtOrderNumber: '3',
  aggressiveness: 'radical',
} as const
const rsi = {
  triggerStrategy: 'rsi',
  triggerAction: 'start',
  timeframe: '3m',
  timePeriod: '14',
  triggerCond: 'above',
  thold: '70',
} as const

const seconds = 3 * 60

async function run(
  restart: (period: number) => boolean,
  price: (period: number, second: number) => number = (period) => 100 + period,
  saved?: number[],
) {
  let env = await setupPaper()
  if (saved) {
    const commit = env.port.commit
    env.port.commit = (changes) => {
      for (const { slice } of changes.orders ?? []) {
        const rsi = slice?.rsi?.[0]
        if (rsi && !slice?.triggered) saved.push(rsi.bucket)
      }
      return commit(changes)
    }
  }
  const placed = env.gateway.place(
    {
      ...env.request(BTC, 'buy', '3', '150'),
      tif: 'GTC',
      slice: { ...iceberg, triggerParams: [rsi] },
    },
    'ui',
  )
  if (!placed.ok) throw new Error(JSON.stringify(placed))
  const trace = []
  let first: number | undefined
  const close = async () => {
    env.gateway.dispose()
    await env.ledger.flush()
    env.ledger.close()
  }
  try {
    for (let i = 1; i <= 17 * seconds + 1; i++) {
      const period = Math.floor(i / seconds)
      if (i % seconds === 0 && restart(period)) {
        await close()
        env = await setupPaper(undefined, {}, undefined, { kept: env.port, at: env.now() })
      }
      env.print(BTC, price(period, i % seconds))
      const { slice, filledQty } = env.ledger.orderById(placed.id!)!
      if (slice?.piece) first ??= env.now()
      trace.push({ triggered: slice?.triggered ?? false, first, no: slice?.piece?.no ?? 0, filledQty })
    }
    return trace
  } finally {
    await close()
  }
}

it('等 RSI 时同周期每秒变价不写委托，换周期才存，重启保留最后一跳', async () => {
  // 周期开头逐期走低，收盘逐期走高。若重启只恢复开头价，就不会触发。
  const price = (period: number, second: number) => (second === seconds - 1 ? 100 + period : 130 - period - second / 10)
  const saved: number[] = []
  const continuous = await run(() => false, price, saved)
  const resumed = await run(() => true, price)
  expect(continuous[15 * seconds - 1]).toMatchObject({ triggered: true, no: 1 })
  expect(continuous.at(-1)).toMatchObject({ no: 3, filledQty: '3' })
  expect(saved).toHaveLength(15)
  expect(new Set(saved).size).toBe(15)
  expect(resumed).toEqual(continuous)
})

it('模拟盘冰山单在第 15 个周期结束前重启，下一周期 RSI 达标立即出首片', async () => {
  const trace = await run((period) => period === 15)
  expect(trace[15 * seconds - 2]!.triggered).toBe(false)
  expect(trace[15 * seconds - 1]!.triggered).toBe(true)
  expect(trace[15 * seconds - 1]!.no).toBe(1)
})

it('每个周期边界都重启，逐笔触发、首片时间、片号和累计成交与连续运行一致', async () => {
  const continuous = await run(() => false)
  expect(continuous.findIndex((row) => row.triggered)).toBe(15 * seconds - 1)
  expect(continuous.at(-1)).toMatchObject({ no: 3, filledQty: '3' })
  const resumed = await run(() => true)
  for (const [i, row] of continuous.entries()) expect(resumed[i], String(i)).toEqual(row)
})

it.each([
  ['cross_up', -1],
  ['cross_down', 1],
] as const)('无 RSI 字段的旧存档能预热，重启后用各自周期的收盘价判断 %s', (triggerCond, direction) => {
  const run: SliceRun = {
    method: {
      ...iceberg,
      triggerParams: [
        { ...rsi, timeframe: '5m' },
        { ...rsi, triggerCond, thold: '50' },
      ],
    },
    startedAt: 0,
    initialBest: '100',
  }
  const order = {
    id: 'old',
    side: 'buy',
    type: 'limit',
    qty: dec('3'),
    filled: dec('0'),
    limit: dec('150'),
    stop: null,
    triggered: false,
    activeFrom: 0,
    seq: 1,
  } as const
  const restore = (snapshot: SliceRun) => simulation(structuredClone(snapshot), order, false, dec('1'), dec('0.1'))
  const algo = restore(run)
  const period = seconds * 1000
  for (let i = 0; i <= 15; i++) {
    expect(algo.advance(i * period, dec(String(100 + i * direction)), null, null)).toBe('wait')
  }
  const before = algo.snapshot(true)
  const close = dec(String(100 - 30 * direction))
  expect(algo.advance(16 * period - 1, close, null, null)).toBe('wait')
  const after = algo.snapshot(true)
  expect(restore(before).advance(16 * period, close, null, null)).toBe('wait')
  expect(restore(after).advance(16 * period, close, null, null)).toBe('live')
})
