// SPDX-License-Identifier: AGPL-3.0-only
// 每日复盘的三张存档算出来的表（#2423）：市场环境 cn.regime、赚钱效应 cn.earnings、短线情绪 cn.shortTerm。存档用内存里的，不连外网。
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import { createArchive } from './archive.ts'
import { buildMatrix } from './day-bars-calc.ts'
import { createSeriesStore } from './day-series.ts'
import { createEarnings } from './earnings.ts'
import { createRegime } from './regime.ts'
import { createShortTerm } from './short-term.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-11-27（周五）北京时间 16:00：收盘后，那天算定了。 */
const NOW = utc('2026-11-27T08:00:00')
// 往回的几个交易日：11-23、11-24、11-25、11-26、11-27（周一到周五）。
const DAYS = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']

const table = (dataset: string, rows: DatasetRow[], date: string): DatasetTable => ({
  dataset,
  asOf: utc(`${date}T07:00:00`),
  availableAt: utc(`${date}T07:05:00`),
  source: { provider: 'test', fallback: false },
  rows,
})
const stock = (symbol: string, streak: number | null, changePercent = 10): DatasetRow => ({
  symbol,
  name: symbol,
  streak,
  changePercent,
})
const yesterday = (symbol: string, prevStreak: number, changePercent: number): DatasetRow => ({
  symbol,
  name: symbol,
  prevStreak,
  changePercent,
})

/** 一天的四池：limitUp 里每只是 [代码, 连板数]，prev 里每只是 [代码, 昨天连板数, 今天涨跌幅]。 */
async function store(
  archive: ReturnType<typeof createArchive>,
  date: string,
  limitUp: [string, number | null][],
  prev: [string, number, number][],
  broken = 1,
) {
  await archive.write(
    date,
    'cn.limitUp',
    table(
      'cn.limitUp',
      limitUp.map(([symbol, streak]) => stock(symbol, streak)),
      date,
    ),
  )
  await archive.write(
    date,
    'cn.broken',
    table(
      'cn.broken',
      Array.from({ length: broken }, (_, i) => stock(`b${i}`, 0)),
      date,
    ),
  )
  await archive.write(date, 'cn.limitDown', table('cn.limitDown', [stock('d0', 0, -10)], date))
  await archive.write(
    date,
    'cn.prevLimitUp',
    table(
      'cn.prevLimitUp',
      prev.map(([symbol, streak, change]) => yesterday(symbol, streak, change)),
      date,
    ),
  )
}

describe('市场环境 cn.regime', () => {
  it('连板数缺失的那天：高度、家数、晋级与阶段是 null 并写原因，不当 0', async () => {
    const archive = createArchive({ now: () => NOW })
    await store(archive, '2026-11-26', [['a', 1]], [])
    await store(archive, '2026-11-27', [['a', null]], [['a', 1, 10]])
    const result = await createRegime({ archive, now: () => NOW }).query(2)
    const last = result.rows.at(-1)!
    expect(last).toMatchObject({ height: null, firstBoard: null, ge2: null, promoRate: null, phase: null, limitUp: 1 })
    expect(String(last.missing)).toContain('缺连板数')
  })

  it('梯队五项指标、历史分位、阶段读涨停四池存档；情绪总分只有存过的日子有，存档以前的是 null 并写原因，缺四池的日子行照样在', async () => {
    const archive = createArchive({ now: () => NOW })
    const series = createSeriesStore({})
    const pool12 = Array.from({ length: 10 }, (_, i) => [`p${i}`, 1, 3] as [string, number, number])
    await store(
      archive,
      '2026-11-23',
      [
        ['a', 1],
        ['b', 2],
        ['c', 3],
      ],
      [],
    )
    await store(
      archive,
      '2026-11-24',
      [
        ['a', 1],
        ['b', 2],
        ['c', 3],
        ['d', 4],
      ],
      pool12,
    )
    // 11-25 一个池子都没存。
    await store(archive, '2026-11-26', [['a', 1]], pool12)
    await store(
      archive,
      '2026-11-27',
      [
        ['a', 1],
        ['b', 2],
      ],
      pool12,
    )
    await series.put('2026-11-27', 'cn.sentiment', {
      fetchedAt: NOW,
      table: table(
        'cn.sentiment',
        [{ date: '2026-11-27', emotionScore: 62, emotionLabel: 'warm', indexScore: 70, strongUp: 150, strongDown: 80 }],
        '2026-11-27',
      ),
    })
    const result = await createRegime({ archive, series, now: () => NOW }).query(5)
    expect(result.rows.map((row) => row.date)).toEqual(DAYS)
    const by = Object.fromEntries(result.rows.map((row) => [row.date, row]))
    expect(by['2026-11-24']).toMatchObject({ height: 4, firstBoard: 1, ge2: 3, ge3: 2, completeness: 100 })
    expect(by['2026-11-23']).toMatchObject({ promoRate: null, promoPool: 0 })
    expect(by['2026-11-27']).toMatchObject({
      emotionScore: 62,
      emotionLabel: 'warm',
      indexScore: 70,
      strongUp: 150,
      strongDown: 80,
    })
    expect(by['2026-11-27']!.missing).toBeNull()
    // 存档开始以前（没存下情绪分）的日子：总分是 null，原因写明。
    expect(by['2026-11-24']).toMatchObject({ emotionScore: null, strongUp: null })
    expect(String(by['2026-11-24']!.missing)).toContain('没有那天收盘后存下的情绪分')
    // 缺四池的那天：整行指标 null、阶段 null，横轴不少那一天。
    expect(by['2026-11-25']).toMatchObject({ height: null, phase: null, heightPercentile: null })
    expect(String(by['2026-11-25']!.missing)).toContain('没有涨停四池的存档')
    // 有四池的日子都有阶段与分位。
    for (const date of ['2026-11-23', '2026-11-24', '2026-11-26', '2026-11-27'])
      expect(typeof by[date]!.phase).toBe('string')
    expect(by['2026-11-24']!.heightPercentile).toBe(100)
  })
})

describe('赚钱效应 cn.earnings', () => {
  it('涨停对比与昨日涨停读四池存档，增幅比前一个有存档的日子；市值分档、强弱分读快照、涨跌分布、分时的存档；没存的块是 null 并写原因', async () => {
    const archive = createArchive({ now: () => NOW })
    const series = createSeriesStore({})
    await store(
      archive,
      '2026-11-25',
      [
        ['a', 1],
        ['b', 1],
      ],
      [],
    )
    await store(
      archive,
      '2026-11-26',
      [
        ['a', 1],
        ['b', 1],
        ['c', 2],
        ['d', 1],
      ],
      [
        ['a', 1, 4],
        ['b', 1, -2],
      ],
    )
    const put = (date: string, key: string, dataset: string, rows: DatasetRow[]) =>
      series.put(date, key, { fetchedAt: NOW, table: table(dataset, rows, date) })
    await put('2026-11-26', 'cn.breadth', 'cn.breadth', [{ rising: 3000, unchanged: 200, falling: 1800 }])
    await put('2026-11-26', 'cn.snapshot', 'cn.snapshot', [
      { marketCap: 30e8, changePercent: 2, volume: 10 },
      { marketCap: 9000e8, changePercent: -1, volume: 10 },
    ])
    await put('2026-11-26', 'cn.intraday', 'cn.intraday', [
      { symbol: '000001.XSHG', changePercent: 0.4 },
      { symbol: '000001.XSHG', changePercent: 1.5 },
      { symbol: '399001.XSHE', changePercent: -9 },
    ])
    const result = await createEarnings({ archive, series, now: () => NOW }).query(3)
    expect(result.rows.map((row) => row.date)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27'])
    const [d25, d26, d27] = result.rows
    // 11-25 是窗口里最早的一天，增幅比它前一天（11-24，没存四池）：没有基准。
    expect(d25).toMatchObject({ limitUp: 2, limitUpGrowth: null })
    expect(d26).toMatchObject({
      limitUp: 4,
      limitUpGrowth: 100,
      prevLimitUpCount: 2,
      prevLimitUpChange: 1,
      upShare: 60,
      indexChange: 1.5,
      techScore: 6.4,
      moneyScore: 7.8,
      strengthScore: 7.1,
      capBand1: 2,
      capBand6: -1,
      capBand2: null,
      missing: null,
    })
    expect(String(d25!.missing)).toContain('没有涨跌分布的存档')
    expect(d27).toMatchObject({ limitUp: null, techScore: null })
    expect(String(d27!.missing)).toContain('没有涨停四池的存档')
  })
})

describe('短线情绪 cn.shortTerm', () => {
  const run = async <T>(job: () => T) => job()
  // 三天日线：每只票 [代码, 各天 [开, 高, 低, 收, 昨收]]。
  const rows = (date: string, spec: Record<string, [number, number, number, number, number]>) => ({
    date,
    rows: Object.entries(spec).map(
      ([ref, [open, high, low, close, prev]]) => [ref, ref, open, high, low, close, prev, 1000, 1e8] as const,
    ),
  })
  const matrix = buildMatrix(DAYS, [
    // 11-25：A 涨 10%（昨天大涨的样本），B 涨 1%。
    rows('2026-11-25', { '600001.XSHG': [10, 11, 10, 11, 10], '600002.XSHG': [10, 10.2, 10, 10.1, 10] }),
    // 11-26：A 今天 −3%，B +1%；C 创业板大肉：涨 16% 且收盘比最低高 16%。
    rows('2026-11-26', {
      '600001.XSHG': [11, 11, 10.6, 10.67, 11],
      '600002.XSHG': [10.1, 10.3, 10.1, 10.2, 10.1],
      '300001.XSHE': [10, 11.6, 10, 11.6, 10],
    }),
  ])

  it('昨天大涨股今天的平均涨跌幅与档、大肉、压力高度；日线存档没有的日子是 null 并写原因', async () => {
    const archive = createArchive({ now: () => NOW })
    await store(archive, '2026-11-24', [['a', 5]], [])
    await store(archive, '2026-11-25', [['a', 1]], [['a', 5, -3]]) // 5 板断了：压力高度 5
    await store(archive, '2026-11-26', [['a', 1]], [])
    const result = await createShortTerm({ archive, matrix: async () => matrix, run, now: () => NOW }).query(3)
    expect(result.rows.map((row) => row.date)).toEqual(['2026-11-25', '2026-11-26', '2026-11-27'])
    const [, d26, d27] = result.rows
    expect(d26).toMatchObject({
      bigRiseCount: 1,
      bigRiseAvg: -3,
      bigRiseAvgMain: -3,
      mood: 'low',
      bigMeat: 1,
      bigFace: 0,
      pressureHeight: 5,
      pressureDate: '2026-11-25',
      missing: null,
    })
    expect(d27).toMatchObject({ bigRiseAvg: null, mood: null, bigMeat: null })
    expect(String(d27!.missing)).toContain('全市场日线存档里没有这一天或前一天')
  })

  it('读日线按所选窗口要，含窗口第一天的前一个交易日：存着的历史日不报缺档', async () => {
    const asked: (readonly string[] | undefined)[] = []
    const result = await createShortTerm({
      run,
      archive: createArchive({ now: () => NOW }),
      // 不说要哪几天时只给得出最近两天（线上是最近 260 个交易日的矩阵）。
      matrix: async (days) => {
        asked.push(days)
        return buildMatrix(days ?? DAYS.slice(-2), [
          rows('2026-11-23', { '600001.XSHG': [10, 10, 10, 10, 10] }),
          rows('2026-11-24', { '600001.XSHG': [10, 11, 10, 11, 10] }),
        ])
      },
      now: () => NOW,
    }).query(1, '2026-11-24')
    expect(asked).toEqual([['2026-11-23', '2026-11-24']])
    expect(String(result.rows[0]!.missing)).not.toContain('全市场日线存档里没有这一天或前一天')
  })
})
