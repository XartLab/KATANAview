// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeLake } from '@katanaview/data-engine'
import { expect, it, afterEach } from 'vite-plus/test'
import { dailyRows } from './daily-bars.ts'
import { buildMatrix, limitStates, limitStatsAt, regimeDayAt } from './day-bars-calc.ts'
import { createDayBarsStore, lakeDirOf, wantedDays, type DayRow } from './day-bars.ts'
import { ashareAdapter } from './index.ts'

const ref = '600001.XSHG'
const date = '2026-06-02'
const row = (symbol: string, name: string, close: number, prev = 10, high = close): DayRow => [
  symbol,
  name,
  prev,
  high,
  Math.min(prev, close),
  close,
  prev,
  1e6,
  1e8,
]

it('除息日按官方昨收算日涨幅并保留原价', () => {
  const bar = (day: string, close: number, prevClose: number) => ({
    time: Date.parse(day),
    open: close,
    high: close,
    low: close,
    close,
    prevClose,
    volume: 1,
  })
  expect(dailyRows(ref, [bar('2026-06-01', 10, 10), bar(date, 9.69, 9.5)], date, 1)[0]).toMatchObject({
    close: 9.69,
    changePercent: 2,
  })
})

it('天地板同时计入炸板和跌停，情绪和市场环境一致', () => {
  const matrix = buildMatrix([date], [{ date, rows: [row(ref, '甲', 9, 10, 11), row('600002.XSHG', '乙', 11)] }])
  const states = limitStates(
    matrix,
    () => ({ up: 11, down: 9 }),
    () => 0,
  )
  const counts = { limitUp: 1, broken: 1, limitDown: 1, sealRate: 50 }
  expect.soft(limitStatsAt(matrix, states, 0)).toMatchObject(counts)
  const regime = regimeDayAt(matrix, states, 0, null)!
  expect({
    ...regime.metrics,
    broken: regime.broken,
    limitDown: regime.limitDown,
    sealRate: regime.metrics.sealRate! * 100,
  }).toMatchObject(counts)
})

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    closeLake(lakeDirOf(dir))
    await rm(dir, { recursive: true, force: true })
  }
})
const now = () => Date.parse('2026-06-04T20:00:00+08:00')
const signal = new AbortController().signal
async function snapshot(name: string, future?: string) {
  const store = createDayBarsStore({})
  const days = wantedDays(date).slice(0, 25).reverse()
  for (const day of days) {
    const last = day === date
    const before = day === '2026-06-01'
    await store.write({
      date: day,
      rows: [row(ref, name, last ? 11.03 : before ? 10.5 : 10, last ? 10.5 : 10), row('600002.XSHG', '乙', 10)],
    })
  }
  if (future)
    await store.write({ date: '2026-06-03', rows: [row(ref, future, 11, 11.03), row('600002.XSHG', '乙', 10)] })
  const source = ashareAdapter({ dayStore: store, now }).open({ now, every: () => () => {} })
  const read = async (dataset: string, day: string) => (await source.query!(dataset, { date: day }, signal)).rows
  const history = (await source.query!('cn.sentimentHistory', { days: 2, date }, signal)).rows.map(
    ({ limitUp, maxStreak }) => [limitUp, maxStreak],
  )
  const yesterday = (await read('cn.auctionBase', '2026-06-03')).find((r) => r.symbol === ref)?.prevStreak
  const hits = await read('cn.formulaHits', date)
  const formulas = await read('cn.formulaCounts', date)
  const counts = formulas.map(({ history, scanned }) => [history, scanned])
  if (future) {
    const next = await read('cn.formulaCounts', '2026-06-03')
    expect(next.map(({ formula, prevHits }) => [formula, prevHits])).toEqual(
      formulas.map(({ formula, hits }) => [formula, hits]),
    )
  }
  return { history, yesterday, hits, counts }
}
it.each([
  ['ST甲', '甲', 2],
  ['甲', 'ST甲', 0],
] as const)('追加未来改名 %s → %s 不改涨停、连板、竞价与选股', async (name, future, streak) => {
  const original = await snapshot(name)
  expect(original.yesterday).toBe(streak)
  expect(original.hits.some((hit) => hit.symbol === ref)).toBe(name === '甲')
  const next = await snapshot(name, future)
  expect.soft(next.history).toEqual(original.history)
  expect.soft(next.yesterday).toEqual(streak)
  expect.soft(next.counts).toEqual(original.counts)
  expect(next.hits).toEqual(original.hits)
})

it('日线与分钟线出口只取同品种同交易日的存档或快照昨收', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'board-truth-'))
  dirs.push(dataDir)
  const store = createDayBarsStore({ dataDir })
  await store.write({ date, rows: [row(ref, '甲', 9.69, 9.5), row('600002.XSHG', '乙', 17, 16)] })
  const qt = Array<string>(31).fill('')
  qt[4] = '9.69'
  qt[30] = '20260603150000'
  const dates = ['2026-06-01', date, '2026-06-03']
  const rows = dates.map((d, i) => [d, 10, [10, 9.69, 9.8][i], 10, 9, 1])
  const data = {
    sh600001: {
      day: rows,
      m1: rows.map(([d, ...rest]) => [String(d).replaceAll('-', '') + '0931', ...rest]),
      qt: { sh600001: qt },
    },
  }
  const fetch = (async () => Response.json({ code: 0, data })) as typeof globalThis.fetch
  const source = ashareAdapter({ dataDir, now, fetch }).open({ now, every: () => () => {} })
  for (const interval of ['D', 'M1']) {
    const bars = await source.feed!.getBars({ symbol: ref, interval, limit: 3, signal })
    expect.soft(bars.map((b) => b.close)).toEqual([10, 9.69, 9.8])
    expect.soft(bars.map((b) => b.prevClose)).toEqual([undefined, 9.5, 9.69])
  }
  const result = await source.query!('cn.dailyBars', { symbol: ref, start: date, end: date }, signal)
  expect(result.rows[0]).toMatchObject({ changePercent: 2 })
})
