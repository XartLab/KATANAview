// SPDX-License-Identifier: AGPL-3.0-only
// 盘面补齐（#2167）：全市场日线存档、区间涨跌、RPS、百日新高、板块成分、情绪走势。数是合成的，上游是本机的假上游（dev/fake-ashare.ts），不连外网；
// 真实上游（通达信盘后包、新浪板块成分）2026-11-20 从本机取过一次，见各连接器文件头与 PR。
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { closeLake, openLake } from '@katanaview/data-engine'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { ServedSource } from '@katanaview/market/wire/source'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { createArchive } from './archive.ts'
import {
  createDayBars,
  createDayBarsStore,
  dayRowOf,
  lakeDirOf,
  latestPackageDay,
  wantedDays,
  type DayFile,
  type DayRow,
} from './day-bars.ts'
import {
  adjustment,
  buildMatrix,
  emotionAt,
  isNewHigh,
  limitStates,
  listedFor,
  limitStatsAt,
  newHighCount,
  newHighTable,
  periodChange,
  periodRankTable,
  pricePosition,
  regimeDayAt,
  rpsAt,
  rpsTable,
} from './day-bars-calc.ts'
import { limitPrices } from '@katanaview/market/rules'
import { createSeriesStore } from './day-series.ts'
import { createRegimeHistory, indexChangesOf } from './regime-history.ts'
import { ashareAdapter } from './index.ts'
import { parseMembers } from './board-members.ts'
import { parsePackage, type PackageRow } from './tdx-package.ts'

let fake: FakeAshare | undefined
let folder: string | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
  // 湖开着时拿着独占锁（Windows 上开着也删不掉目录）：先关。
  if (folder) closeLake(lakeDirOf(folder))
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const beijing = (text: string) => Date.parse(`${text}+08:00`)
const signal = new AbortController().signal
const NOW = beijing('2026-11-20T20:00:00')
const clock: ServiceClock = { now: () => NOW, every: () => () => {} }

/** 一天里的一只票：给收盘与昨收，开高低按它凑。 */
const row = (ref: string, close: number, prev: number, name = ref, amount = 1e8): DayRow => [
  ref,
  name,
  close,
  Math.max(close, prev) * 1.01,
  Math.min(close, prev) * 0.99,
  close,
  prev,
  1e6,
  amount,
]

/** 把每只票每天的 [收盘, 昨收] 摆成存档文件；null 表示那天这只票没有行情。 */
function filesOf(dates: readonly string[], stocks: Record<string, ([number, number] | null)[]>): DayFile[] {
  return dates.map((date, at) => ({
    date,
    rows: Object.entries(stocks).flatMap(([ref, series]) => {
      const point = series[at]
      return point ? [row(ref, point[0], point[1])] : []
    }),
  }))
}

describe('区间涨跌、RPS、百日新高的算法', () => {
  const dates = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17']

  it('N 日涨幅 = 每天（收 ÷ 昨收）连乘：除权那天昨收是除权后的参考价，不会算成大跌', () => {
    // 600001 在 11-12 十送十（昨收 20 → 参考价 10），收 10.5：那天是涨 5%，不是跌 47.5%。
    const matrix = buildMatrix(
      dates,
      filesOf(dates, {
        '600001.XSHG': [
          [20, 20],
          [20, 20],
          [10.5, 10],
          [10.5, 10.5],
          [10.5, 10.5],
          [11.55, 10.5],
        ],
      }),
    )
    const series = matrix.series[0]
    expect(periodChange(series, 5, 4)).toBeCloseTo((1 * 1.05 * 1.1 - 1) * 100, 9) // 11-12 到 11-17 的涨幅（含 11-12 当天的 +5%）
    expect(periodChange(series, 5, 6)).toBeCloseTo((1.05 * 1.1 - 1) * 100, 9)
    // 窗口越过日历开头：没有数。
    expect(periodChange(series, 5, 7)).toBeNull()
  })

  it('窗口里有一天没存档、或那只票那天没有行情：整个窗口没有数，不跳过那天、不拿别的日子顶', () => {
    const stocks = {
      '600001.XSHG': dates.map(() => [10, 10] as [number, number]),
      '600002.XSHG': [[10, 10], [10, 10], null, [10, 10], [10, 10], [10, 10]] as ([number, number] | null)[],
    }
    const files = filesOf(dates, stocks)
    // 11-13 整天没存档。
    const matrix = buildMatrix(
      dates,
      files.filter((file) => file.date !== '2026-11-13'),
    )
    expect(matrix.stored).toEqual([true, true, true, false, true, true])
    const [a, b] = matrix.series
    expect(periodChange(a, 5, 2)).toBe(0)
    expect(periodChange(a, 5, 3)).toBeNull() // 窗口含没存档的 11-13（下标 3）
    expect(periodChange(b, 5, 6)).toBeNull() // 600002 在 11-12 没有行情
  })

  it('RPS：按 N 日涨幅的百分位，最弱 0 最强 100，并列同名次；不够 N 天的票不排名', () => {
    const ds = dates
    const matrix = buildMatrix(
      ds,
      filesOf(ds, {
        '000001.XSHE': ds.map((_, i) => [10 + i, 10 + i - 1]), // 每天涨
        '000002.XSHE': ds.map(() => [10, 10]), // 不动
        '000003.XSHE': ds.map(() => [10, 10]), // 不动，跟上面并列
        '000004.XSHE': ds.map((_, i) => [10 - i * 0.5, 10 - i * 0.5 + 0.5]), // 每天跌
        '000005.XSHE': [null, null, null, null, [10, 10], [11, 10]], // 刚上市
      }),
    )
    const rps = rpsAt(matrix, 5)
    // 50 日窗口日历里凑不够：全空。
    expect(rps[50].size).toBe(0)
    const table = periodRankTable(matrix, 5, 2, 0)
    expect(table.rows.map((r) => r.symbol)).toEqual([
      '000001.XSHE',
      '000005.XSHE',
      '000002.XSHE',
      '000003.XSHE',
      '000004.XSHE',
    ])
    expect(table.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5])
  })

  it('RPS 的百分位与并列：用 5 日窗口直接验排序（rpsAt 的窗口固定 50 / 120 / 250，这里造够长的日历）', () => {
    const ds = Array.from({ length: 52 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
    )
    const flat = ds.map(() => [10, 10] as [number, number])
    const matrix = buildMatrix(
      ds,
      filesOf(ds, {
        '000001.XSHE': ds.map((_, i) => (i === 51 ? [11, 10] : [10, 10]) as [number, number]), // 最后一天涨 10%
        '000002.XSHE': flat,
        '000003.XSHE': flat,
        '000004.XSHE': ds.map((_, i) => (i === 51 ? [9, 10] : [10, 10]) as [number, number]), // 最后一天跌 10%
      }),
    )
    const rps = rpsAt(matrix, 51)[50]
    expect(rps.get('000001.XSHE')).toBe(100)
    expect(rps.get('000004.XSHE')).toBe(0)
    // 两只不动的并列，取同一个名次：比它们弱的只有 1 只，(1 ÷ 3) × 100。
    expect(rps.get('000002.XSHE')).toBe(33.33)
    expect(rps.get('000003.XSHE')).toBe(33.33)
    // 前一个交易日（i=50）所有票都不动：全并列 0。
    expect([...rpsAt(matrix, 50)[50].values()]).toEqual([0, 0, 0, 0])
    const table = rpsTable(matrix, 51, 0)
    const top = table.rows.find((r) => r.symbol === '000001.XSHE')!
    expect(top).toMatchObject({ rps50: 100, prevRps50: 0, rps120: null, rps250: null, st: false, endDate: ds[51] })
    // 日历只有 52 天：近 150 日位置算不了，是 null，不拿 52 天顶。
    expect(top.pricePosition).toBeNull()
  })

  it('池回溯（#2674）：逐日几条线红，一天一个字；没存档的日子、三条线都没数的日子写「-」，不当 0', () => {
    const ds = Array.from({ length: 60 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
    )
    const up = (from: number) => ds.map((_, i) => (i >= from ? [11, 10] : [10, 10]) as [number, number])
    const flat = ds.map(() => [10, 10] as [number, number])
    // 000001 从第 57 天起天天涨（50 日涨幅最强，RPS 50 = 100）；000004 第 55 天才头一次有行情（新上市）。
    const files = filesOf(ds, {
      '000001.XSHE': up(57),
      '000002.XSHE': flat,
      '000003.XSHE': flat,
      '000004.XSHE': ds.map((_, i) => (i >= 55 ? [10, 10] : null)),
    })
    // 第 52 天整天没存档。
    const matrix = buildMatrix(
      ds,
      files.filter((_, i) => i !== 52),
    )
    const table = rpsTable(matrix, 59, 0, 'classic')
    const strong = table.rows.find((r) => r.symbol === '000001.XSHE')!
    const history = String(strong.redHistory)
    expect(history).toHaveLength(31)
    // 下标 29..48 凑不齐 50 天，三条线都没数：「-」；第 52 天没存档：「-」；57 起 RPS 50 = 100 ≥ 87，一条线红（120、250 没数，不算红）。
    expect(history.slice(0, 20)).toBe('-'.repeat(20))
    // 第 49 天起 50 日窗口凑齐了，可第 52 天缺档，50 日窗口跨过它的日子（52..59，再往后的窗口都含第 52 天）也没数。
    expect(history.slice(20)).toBe('000--------')
    const late = table.rows.find((r) => r.symbol === '000004.XSHE')!
    expect(late).toMatchObject({ listed365: 'no', firstDate: ds[55] })
    // 存档头一天就在、存档只有 60 天：上市满没满 365 天确认不了。
    expect(strong).toMatchObject({ listed365: 'unknown', firstDate: ds[0] })
    // 阈值套换了，同一天的字跟着换：精选的 RPS 50 线是 90，100 照样红。
    expect(String(rpsTable(matrix, 59, 0, 'refined').rows.find((r) => r.symbol === '000001.XSHE')!.redHistory)).toBe(
      history,
    )
  })

  it('池回溯里每天的红线数：过线的那天写 1，没过的写 0', () => {
    const ds = Array.from({ length: 52 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
    )
    const flat = ds.map(() => [10, 10] as [number, number])
    const matrix = buildMatrix(
      ds,
      filesOf(ds, {
        '000001.XSHE': ds.map((_, i) => (i === 51 ? [11, 10] : [10, 10]) as [number, number]),
        '000002.XSHE': flat,
        '000003.XSHE': flat,
        '000004.XSHE': ds.map((_, i) => (i === 51 ? [9, 10] : [10, 10]) as [number, number]),
      }),
    )
    const rows = rpsTable(matrix, 51, 0, 'classic').rows
    const last = (ref: string) => String(rows.find((r) => r.symbol === ref)!.redHistory).at(-1)
    // RPS 50：000001 是 100（红），并列的两只 33.33、000004 是 0（不红）；前两天（第 49、50 天）全并列 0，第 48 天凑不齐 50 天。
    expect(last('000001.XSHE')).toBe('1')
    expect(last('000002.XSHE')).toBe('0')
    expect(String(rows.find((r) => r.symbol === '000001.XSHE')!.redHistory).slice(-4)).toBe('-001')
  })

  it('终点那天没行情的票留着往日的池回溯（#2678 评审，金样例）：昨天 RPS 50 = 100、今天停牌，昨天照样算一线红', () => {
    const ds = Array.from({ length: 52 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
    )
    const flat = ds.map(() => [10, 10] as [number, number])
    const matrix = buildMatrix(
      ds,
      filesOf(ds, {
        // 第 50 天大涨（50 日涨幅最强，RPS 50 = 100），第 51 天（终点）停牌没行情。
        '000001.XSHE': ds.map((_, i) => (i === 51 ? null : i === 50 ? [11, 10] : [10, 10])),
        '000002.XSHE': flat,
        '000003.XSHE': flat,
      }),
    )
    const rows = rpsTable(matrix, 51, 0, 'classic').rows
    const halted = rows.find((r) => r.symbol === '000001.XSHE')
    expect(halted).toMatchObject({ last: null, rps50: null, pricePosition: null, prevRps50: 100 })
    // 昨天一条线红，今天判不了。
    expect(String(halted!.redHistory).slice(-2)).toBe('1-')
    // 往日一个字都没有的票（从没交易过）才不进表；三只都在。
    expect(rows).toHaveLength(3)
  })

  it('上市满 365 日：存档头一天之后才出现的按那天算；存档头一天就在的，存档够一年才判得了', () => {
    const ds = ['2025-01-02', '2025-06-03', '2026-01-05', '2026-01-06']
    const matrix = buildMatrix(
      ds,
      filesOf(ds, {
        '000001.XSHE': [
          [10, 10],
          [10, 10],
          [10, 10],
          [10, 10],
        ],
        '000002.XSHE': [null, [10, 10], [10, 10], [10, 10]],
        '000003.XSHE': [null, null, null, [10, 10]],
      }),
    )
    const of = (ref: string, end: number) =>
      listedFor(
        matrix,
        matrix.series.find((s) => s.ref === ref)!,
        end,
      )
    expect(of('000001.XSHE', 3)).toEqual({ listed365: 'yes', firstDate: '2025-01-02' })
    // 2025-06-03 到 2026-01-06 不满 365 天，而且是存档头一天之后才出现的：确定不满。
    expect(of('000002.XSHE', 3)).toEqual({ listed365: 'no', firstDate: '2025-06-03' })
    expect(of('000003.XSHE', 3)).toEqual({ listed365: 'no', firstDate: '2026-01-06' })
    // 终点是 2025-06-03：存档头一天（2025-01-02）离它不满一年，头一天就在的 000001 判不了。
    expect(of('000001.XSHE', 1)).toEqual({ listed365: 'unknown', firstDate: '2025-01-02' })
  })

  it('百日新高：价格按昨收连乘调到同一口径，拆股那天不算新低、也不会让旧高虚高；100 天缺一天就不判', () => {
    const ds = Array.from({ length: 100 }, (_, i) =>
      new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
    )
    // 第 50 天十送十：收盘从 20 掉到 10.2（昨收 20 → 参考价 10，那天涨 2%），之后一路涨到 12。
    const split = ds.map((_, i): [number, number] => {
      if (i < 50) return [20, 20]
      if (i === 50) return [10.2, 10]
      return [10.2 + (i - 50) * 0.04, i === 51 ? 10.2 : 10.2 + (i - 51) * 0.04]
    })
    const flat = ds.map((): [number, number] => [10, 10])
    const matrix = buildMatrix(ds, filesOf(ds, { '600001.XSHG': split, '600002.XSHG': flat }))
    const [adjusted, plain] = matrix.series
    expect(isNewHigh(adjusted, 99)).toBe(true) // 调整后：第 50 天起一路在涨，旧高 20 对应现在的 10 以下
    expect(isNewHigh(plain, 99)).toBe(true) // 持平：收盘 ≥ 前面的最大值（相等算）
    expect(newHighCount(matrix, 99)).toBe(2)
    // 新高表的涨跌幅就是终点那天的日涨幅（收 ÷ 昨收），按它从高到低排；是数，不是 NaN。
    expect(newHighTable(matrix, 99, 0).rows.map((r) => [r.symbol, r.changePercent])).toEqual([
      ['600001.XSHG', Math.round((12.16 / 12.12 - 1) * 10_000) / 100],
      ['600002.XSHG', 0],
    ])
    // 不到 100 天：判不了，是 null 而不是 0。
    expect(isNewHigh(adjusted, 98)).toBeNull()
    expect(newHighCount(matrix, 98)).toBeNull()
    // 价格位置：150 天不够，是 null。
    expect(pricePosition(adjusted, 99)).toBeNull()
    // 调整系数：终点是 1；拆股那天（下标 50）之前整体按 10 ÷ 20 缩小，所以第 49 天的 20 元调整后是 10 元。
    const factor = adjustment(adjusted, 99, 100)
    expect(factor[0]).toBe(1)
    expect(factor[99 - 49]).toBeCloseTo(0.5, 9)
    expect(20 * factor[50]).toBeCloseTo(10, 9)
    // 中间缺一天：这只票不判。
    const gap = buildMatrix(ds, filesOf(ds, { '600001.XSHG': split.map((p, i) => (i === 80 ? null : p)) }))
    expect(isNewHigh(gap.series[0], 99)).toBeNull()
  })
})

describe('日线存档：取、存、补', () => {
  const pkg = (close: number): PackageRow[] => [
    {
      venue: 'XSHG',
      code: '600519',
      name: '贵州茅台',
      prevClose: close - 1,
      open: close,
      high: close,
      low: close,
      close,
      volume: 1,
      amount: 1,
    },
    // 指数与 ETF 不存。
    {
      venue: 'XSHG',
      code: '000001',
      name: '上证指数',
      prevClose: 3000,
      open: 3000,
      high: 3000,
      low: 3000,
      close: 3000,
      volume: 1,
      amount: 1,
    },
    {
      venue: 'XSHG',
      code: '510300',
      name: '沪深300ETF',
      prevClose: 4,
      open: 4,
      high: 4,
      low: 4,
      close: 4,
      volume: 1,
      amount: 1,
    },
  ]

  it('只存股票；一行是 [代码, 简称, 开, 高, 低, 收, 昨收, 量, 额]', () => {
    expect(pkg(1500).map(dayRowOf)).toEqual([
      ['600519.XSHG', '贵州茅台', 1500, 1500, 1500, 1500, 1499, 1, 1],
      null,
      null,
    ])
  })

  it('最新的先取；交易日的 404 与失败过 30 分钟再试，不记休市', async () => {
    const asked: string[] = []
    let now = NOW
    const failing = new Set<string>()
    const store = createDayBarsStore({})
    const bars = createDayBars({
      store,
      now: () => now,
      fetchDay: async (date) => {
        asked.push(date)
        if (failing.has(date)) throw new Error('boom')
        // 11-19（最新）有；11-18、11-17 没有（404）。
        return date === '2026-11-19' ? pkg(1500) : date <= '2026-11-17' && date !== '2026-11-17' ? pkg(1400) : null
      },
    })
    await bars.sync()
    expect(asked.slice(0, 3)).toEqual(['2026-11-20', '2026-11-19', '2026-11-18'])
    expect(await store.days()).toContain('2026-11-19')
    // 日历里的交易日，404 多老都不记休市。
    expect(await store.missing()).toEqual({})
    const before = asked.length
    await bars.sync()
    // 30 分钟内不再问刚 404 的近三天，也不再问已存的、已记休市的。
    expect(asked.slice(before).filter((date) => date >= '2026-11-18')).toEqual([])
    now += 31 * 60_000
    await bars.sync()
    expect(asked.slice(before)).toContain('2026-11-20')
  })

  it('上游整个抖（UpstreamError 之类）：这一轮停在第一个失败，不把每个日子都排满超时', async () => {
    let count = 0
    const { UpstreamError } = await import('../http.ts')
    const bars = createDayBars({
      store: createDayBarsStore({}),
      now: () => NOW,
      fetchDay: async () => {
        count++
        throw new UpstreamError('超时', 'timeout')
      },
    })
    await bars.sync()
    expect(count).toBe(1)
  })

  it('读日线默认只给最近 260 个交易日；说了从哪天起就读到那天（更早的湖里存着）', async () => {
    const store = createDayBarsStore({})
    await store.write({ date: '2020-01-02', rows: [row('600519.XSHG', 1000, 990)] })
    await store.write({ date: '2026-11-19', rows: [row('600519.XSHG', 1500, 1490)] })
    const bars = createDayBars({ store, now: () => NOW, fetchDay: async () => null })
    expect((await bars.load()).map((file) => file.date)).toEqual(['2026-11-19'])
    expect((await bars.load('2020-01-02')).map((file) => file.date)).toEqual(['2020-01-02', '2026-11-19'])
    expect((await bars.load()).map((file) => file.date)).toEqual(['2026-11-19'])
  })

  it('存到数据目录：进本地湖，读得回来；空的一天不存；不再按 260 天清', async () => {
    folder = await mkdtemp(join(tmpdir(), 'bars-'))
    const store = createDayBarsStore({ dataDir: folder, now: () => NOW })
    await store.write({ date: '2026-11-19', rows: [row('600519.XSHG', 1500, 1490), row('000001.XSHE', 11, 10)] })
    // 很早的一天也留着：湖里的历史只增不减。
    await store.write({ date: '2020-01-02', rows: [row('600519.XSHG', 1000, 990)], source: 'my-source' })
    await expect(store.write({ date: '2026-11-18', rows: [] })).rejects.toThrow(/一行都没有/)
    expect(await store.days()).toEqual(['2020-01-02', '2026-11-19'])
    // 读回来按代码排，值原样，来源记着。
    expect(await store.read('2026-11-19')).toEqual({
      date: '2026-11-19',
      source: 'tdx',
      rows: [row('000001.XSHE', 11, 10), row('600519.XSHG', 1500, 1490)],
    })
    expect((await store.read('2020-01-02'))?.source).toBe('my-source')
    expect(await store.read('2026-11-18')).toBeNull()
    expect((await store.readFrom('2021-01-01')).map((file) => file.date)).toEqual(['2026-11-19'])
    expect((await store.readFrom('2000-01-01')).map((file) => [file.date, file.rows.length])).toEqual([
      ['2020-01-02', 1],
      ['2026-11-19', 2],
    ])
    // 落在湖里（data/lake），不再有 json.gz。
    const lake = openLake(lakeDirOf(folder))
    const frame = await lake.scan('daily_raw', { from: '2026-11-19', columns: ['symbol', 'as_of', 'available_at'] })
    expect([...(frame.columns.as_of as Float64Array)]).toEqual([
      beijing('2026-11-19T15:00:00'),
      beijing('2026-11-19T15:00:00'),
    ])
    expect([...(frame.columns.available_at as Float64Array)]).toEqual([NOW, NOW])
    expect(existsSync(join(folder, 'ashare', 'day-bars'))).toBe(false)
  })

  it('旧的 json.gz 头一次用到时导进湖：导完删掉；湖里已有的那天不覆盖；坏文件留着', async () => {
    folder = await mkdtemp(join(tmpdir(), 'bars-'))
    // 湖里先有 11-18（比旧文件新）。
    await createDayBarsStore({ dataDir: folder, now: () => NOW }).write({
      date: '2026-11-18',
      rows: [row('600519.XSHG', 1495, 1480)],
    })
    const old = join(folder, 'ashare', 'day-bars')
    await mkdir(old, { recursive: true })
    const legacy = (date: string, rows: DayRow[]) =>
      writeFile(join(old, `${date}.json.gz`), gzipSync(JSON.stringify({ date, rows })))
    await legacy('2026-11-17', [row('600519.XSHG', 1480, 1470), row('000001.XSHE', 10, 9)])
    await legacy('2026-11-18', [row('600519.XSHG', 1490, 1480)])
    await legacy('2026-11-16', []) // 旧存档里空的一天：湖里不建这一天，文件照删
    await writeFile(join(old, '2026-11-15.json.gz'), 'not gzip')
    await writeFile(join(old, 'missing.json'), JSON.stringify({ '2026-11-14': '休市' }))
    // 修改时间带小数毫秒（真实文件系统上常见）：存进湖的是取整后的毫秒。
    const touchedSeconds = Date.parse('2026-11-18T10:00:00Z') / 1000 + 0.4885
    await utimes(join(old, '2026-11-17.json.gz'), touchedSeconds, touchedSeconds)
    const touched = Math.floor((await stat(join(old, '2026-11-17.json.gz'))).mtimeMs)
    expect(touched).toBe(Date.parse('2026-11-18T10:00:00Z') + 488)
    const logs: string[] = []
    const store = createDayBarsStore({ dataDir: folder, now: () => NOW, log: (message) => logs.push(message) })
    expect(await store.days()).toEqual(['2026-11-17', '2026-11-18'])
    expect((await store.read('2026-11-17'))?.rows).toEqual([row('000001.XSHE', 10, 9), row('600519.XSHG', 1480, 1470)])
    expect((await store.read('2026-11-18'))?.rows).toEqual([row('600519.XSHG', 1495, 1480)])
    // 旧文件：导进去的、湖里本来就有的、空的都删了；坏的留着；missing.json 不动。
    expect((await readdir(old)).sort()).toEqual(['2026-11-15.json.gz', 'missing.json'])
    expect(logs.join('\n')).toMatch(/2026-11-15\.json\.gz 导不进湖/)
    expect((await store.missing())['2026-11-14']).toBe('休市')
    // 拿到它的时刻是旧文件的修改时间，不是迁移的时刻。
    const frame = await openLake(lakeDirOf(folder)).scan('daily_raw', { to: '2026-11-17', columns: ['available_at'] })
    expect([...(frame.columns.available_at as Float64Array)]).toEqual([touched, touched])
  })

  it('日历：17:30 之前最新的包是上一个交易日；往回数 260 个交易日', () => {
    expect(latestPackageDay(beijing('2026-11-20T17:00:00'))).toBe('2026-11-19')
    expect(latestPackageDay(beijing('2026-11-20T17:31:00'))).toBe('2026-11-20')
    const days = wantedDays('2026-11-20')
    expect(days).toHaveLength(260)
    expect(days[0]).toBe('2026-11-20')
  })

  it('真实盘后包的解析能进存档（假上游的包）', async () => {
    fake = await startFakeAshare({ now: () => NOW })
    const zip = new Uint8Array(await (await fetch(`${fake.endpoints.tdxPackage}20261119.zip`)).arrayBuffer())
    const rows = parsePackage(zip, '20261119')
    const kept = rows.map(dayRowOf).filter((r) => r !== null)
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.length).toBeLessThan(rows.length) // ETF、指数没进
  })
})

describe('经连接器取：cn.periodRank、cn.rps、cn.newHigh', () => {
  async function connectWith(files: DayFile[]): Promise<ServedSource> {
    folder = await mkdtemp(join(tmpdir(), 'bars-'))
    const store = createDayBarsStore({ dataDir: folder })
    for (const file of files) await store.write(file)
    fake = await startFakeAshare({ now: () => NOW })
    return ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
  }
  const latest = wantedDays(latestPackageDay(NOW))
  const dates = latest.slice(0, 6).reverse()

  it('存档是空的：写原因（后台回补中），不回空表', async () => {
    const source = await connectWith([])
    await expect(source.query!('cn.periodRank', { days: '5' }, signal)).rejects.toMatchObject({
      reason: { code: 'not_ready' },
    })
  })

  it('区间涨跌：按涨幅排名，窗口两端写明；凑不齐 N 个交易日的票不进表，全凑不齐写原因', async () => {
    const source = await connectWith(
      filesOf(dates, {
        '600001.XSHG': dates.map((_, i) => [10 + i, 10 + i - 1]),
        '600002.XSHG': dates.map(() => [10, 10]),
        '000003.XSHE': [null, null, [10, 10], [10, 10], [9, 10], [9, 9]],
      }),
    )
    const table = await source.query!('cn.periodRank', { days: '5' }, signal)
    expect(table).toMatchObject({ dataset: 'cn.periodRank', source: { provider: 'tdx' } })
    expect(table.rows.map((r) => [r.rank, r.symbol, r.startDate, r.endDate])).toEqual([
      [1, '600001.XSHG', dates[1], dates[5]],
      [2, '600002.XSHG', dates[1], dates[5]],
    ])
    expect(table.rows[0].changePercent).toBeCloseTo(
      ((11 / 10) * (12 / 11) * (13 / 12) * (14 / 13) * (15 / 14) - 1) * 100,
      1,
    )
    await expect(source.query!('cn.periodRank', { days: '60' }, signal)).rejects.toMatchObject({
      reason: { code: 'not_ready' },
    })
    // 指定一个没存的日子：写没有存档，不拿别的日子顶。
    await expect(source.query!('cn.periodRank', { days: '5', date: '2026-01-05' }, signal)).rejects.toThrow(
      /没有全市场日线存档/,
    )
  })

  it('RPS 与百日新高：存档不够天数（一个窗口都凑不齐）时写原因，同区间涨跌，不回一张全是空的表、不写 0', async () => {
    const source = await connectWith(filesOf(dates, { '600001.XSHG': dates.map(() => [10, 10]) }))
    await expect(source.query!('cn.rps', {}, signal)).rejects.toMatchObject({ reason: { code: 'not_ready' } })
    await expect(source.query!('cn.newHigh', {}, signal)).rejects.toMatchObject({ reason: { code: 'not_ready' } })
  })
})

describe('板块成分 cn.boardMembers（新浪）', () => {
  const paths = (prefix: string) => (fake?.requests ?? []).filter((path) => path.startsWith(prefix))

  it('解析：不收 B 股与基金；条目不是对象、不是数组是格式变了；市值从万元换成元', () => {
    const body = JSON.stringify([
      {
        symbol: 'sh603960',
        name: 'A',
        trade: '13.970',
        changepercent: 10,
        amount: 95014040,
        turnoverratio: 2.7,
        mktcap: 366290.4663,
        nmc: 100,
      },
      { symbol: 'sh900901', name: 'B 股', trade: '1', changepercent: 0 },
      { symbol: 'sh510300', name: 'ETF', trade: '4', changepercent: 0 },
    ])
    const parsed = parseMembers(body)
    expect(parsed.count).toBe(3)
    expect(parsed.rows).toHaveLength(1)
    expect(parsed.rows[0]).toMatchObject({
      symbol: '603960.XSHG',
      last: 13.97,
      changePercent: 10,
      marketCap: 3_662_904_663,
      floatMarketCap: 1_000_000,
    })
    expect(() => parseMembers('{}')).toThrow(/格式不对/)
    expect(() => parseMembers('[1]')).toThrow(/格式不对/)
  })

  it('经连接器取：按涨幅排名；涨停标记来自涨停池；不认识的板块写原因', { timeout: 120_000 }, async () => {
    fake = await startFakeAshare({ now: () => NOW })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => NOW }).open(clock)
    const table = await source.query!('cn.boardMembers', { board: 'new_fake1' }, signal)
    expect(table).toMatchObject({ dataset: 'cn.boardMembers', source: { provider: 'sina' } })
    expect(table.rows.map((r) => [r.rank, r.symbol])).toEqual([
      [1, '600519.XSHG'],
      [2, '300750.XSHE'],
      [3, '688981.XSHG'],
    ])
    expect(table.rows.every((r) => typeof r.limitUp === 'boolean' || r.limitUp === null)).toBe(true)
    expect(paths('/sinamem/')).toHaveLength(1)
    // 往日没有存档：成分与人气榜都不拿当前行情顶（#2423 整页换日）。
    for (const [dataset, params] of [
      ['cn.boardMembers', { board: 'new_fake1' }],
      ['cn.hotStocks', { list: 'popularity' }],
    ] as const)
      await expect(source.query!(dataset, { ...params, date: '2026-11-19' }, signal)).rejects.toMatchObject({
        code: 'source_error',
        message: expect.stringMatching(/2026-11-19.*没有存档/),
      })
    expect(
      (await source.query!('cn.boardMembers', { board: 'new_fake1', date: '2026-11-20' }, signal)).rows,
    ).toHaveLength(3)
    // 联动组里写的是板块名：换成新浪的代码；还没选板块（空串）回空表，不问上游。
    const byName = await source.query!('cn.boardMembers', { board: 'Fake industry new_fake1' }, signal)
    expect(byName.rows).toHaveLength(3)
    expect((await source.query!('cn.boardMembers', { board: '' }, signal)).rows).toEqual([])
    // 新浪没有的名字（东方财富的板块名对不上）写原因，不拿别的板块顶。
    // 板块名对不上是请求不对（invalid_request），不是上游的格式变了（format_changed）。
    await expect(source.query!('cn.boardMembers', { board: '机器人' }, signal)).rejects.toMatchObject({
      code: 'invalid_request',
      message: expect.stringMatching(/新浪的板块里没有叫/),
    })
    await expect(source.query!('cn.boardMembers', { board: 'new_nonexist' }, signal)).rejects.toThrow(/没有板块/)
  })
})

describe('由日线推算涨停、炸板、跌停与连板（#2495）', () => {
  const dates = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']
  /** 一行：[收, 昨收, 最高]；最高不写就是收盘。 */
  const bar = (ref: string, close: number, prev: number, high = close): DayRow => [
    ref,
    ref,
    prev,
    Math.max(high, close),
    Math.min(close, prev),
    close,
    prev,
    1e6,
    1e8,
  ]
  const files: DayFile[] = [
    {
      date: dates[0],
      rows: [
        bar('600001.XSHG', 10, 10),
        bar('300001.XSHE', 10, 10),
        bar('600002.XSHG', 10, 10),
        bar('600003.XSHG', 10, 10),
      ],
    },
    {
      date: dates[1],
      rows: [
        bar('600001.XSHG', 11, 10), // 主板 +10%：涨停，1 板
        bar('300001.XSHE', 11, 10), // 创业板 +10%：不是涨停（20% 的板）
        bar('600002.XSHG', 11, 10), // 涨停，1 板
        bar('600003.XSHG', 10, 10),
        bar('600004.XSHG', 14.4, 10), // 存档开始之后才出现的新股 +44%：头 5 天不设涨跌幅，不算
      ],
    },
    {
      date: dates[2],
      rows: [
        bar('600001.XSHG', 12.1, 11), // 2 连板
        bar('300001.XSHE', 13.2, 11), // 创业板 +20%：涨停，1 板
        bar('600002.XSHG', 11.5, 11, 12.1), // 摸过涨停价、收盘没封住：炸板
        bar('600003.XSHG', 9, 10), // −10%：跌停
        bar('600004.XSHG', 15.84, 14.4),
      ],
    },
    { date: dates[3], rows: [bar('600001.XSHG', 12.1, 12.1)] },
  ]
  // 涨跌停价用规则表里真的那一套取整；涨跌幅按板块：创业板 20%，别的 10%。
  const limitsOf = (series: { ref: string }, _date: string, prev: number) =>
    limitPrices({ priceLimitPercent: series.ref.startsWith('300') ? 20 : 10 }, prev, 0.01)
  const noLimitDays = () => 5
  const matrix = buildMatrix(dates, files)
  const states = limitStates(matrix, limitsOf, noLimitDays)

  it('按收盘与最高判涨停、炸板、跌停；创业板按 20%；新上市头几天不算', () => {
    const d17 = limitStatsAt(matrix, states, 1)!
    expect(d17).toMatchObject({ limitUp: 2, broken: 0, limitDown: 0, maxStreak: 1, tier2Plus: 0 })
    const d18 = limitStatsAt(matrix, states, 2)!
    expect(d18).toMatchObject({ limitUp: 2, broken: 1, limitDown: 1, maxStreak: 2, tier2Plus: 1 })
    expect(d18.sealRate).toBeCloseTo((2 / 3) * 100, 9)
  })

  it('只存了两天日线且两天都涨停，无法确定连板高度', () => {
    const recent = buildMatrix(dates.slice(1, 3), [
      { date: dates[1], rows: [bar('600001.XSHG', 11, 10)] },
      { date: dates[2], rows: [bar('600001.XSHG', 12.1, 11)] },
    ])
    const recentStates = limitStates(recent, limitsOf, noLimitDays)
    expect(limitStatsAt(recent, recentStates, 1)).toMatchObject({ limitUp: 1, maxStreak: null })
  })

  it('晋级率与昨日涨停今日涨幅：昨天 1 板的两只，一只接上、一只炸板', () => {
    const d18 = limitStatsAt(matrix, states, 2)!
    expect(d18.promote1to2).toBeCloseTo(50, 9)
    expect(d18.promote2to3).toBeNull() // 昨天没有 2 板的
    // 昨日涨停的两只今天 +10% 与 +4.545…%。
    expect(d18.prevLimitUpChange).toBeCloseTo(((12.1 / 11 - 1) * 100 + (11.5 / 11 - 1) * 100) / 2, 9)
    expect(d18.prevLimitUpRedRate).toBe(100)
    // 第一天没有前一天：晋级率与昨日涨停几列是 null，不写 0。
    expect(limitStatsAt(matrix, states, 0)).toMatchObject({ limitUp: 0, promote1to2: null, prevLimitUpChange: null })
  })

  it('没存档的那天是 null；中间缺一天连板就断', () => {
    const gap = buildMatrix(dates, [files[0], files[1], files[3]])
    const gapStates = limitStates(gap, limitsOf, noLimitDays)
    expect(limitStatsAt(gap, gapStates, 2)).toBeNull()
    expect(limitStatsAt(gap, gapStates, 3)).toMatchObject({ limitUp: 0, promote1to2: null })
  })

  it('市场环境读数（照 tick-stock-panel 的口径）：涨跌占比、均值中位数、±3% 占比、梯队与晋级池', () => {
    // 第三天五只票的涨幅：+10%、+20%、+4.545…%、−10%、+10%（新股不判涨跌停，但算涨跌）。
    const day = regimeDayAt(matrix, states, 2, 0.8)!
    const changes = [10, 20, (11.5 / 11 - 1) * 100, -10, 10]
    expect(day.metrics.upShare).toBe(80)
    expect(day.metrics.strongUpShare).toBe(80)
    expect(day.metrics.strongDownShare).toBe(20)
    expect(day.metrics.avgChange).toBeCloseTo(changes.reduce((a, b) => a + b) / 5, 9)
    expect(day.metrics.medianChange).toBeCloseTo(10, 9)
    expect(day.metrics).toMatchObject({ limitUp: 2, maxStreak: 2, indexChange: 0.8, aboveMa20: null })
    expect(day.metrics.sealRate).toBeCloseTo(2 / 3, 9)
    // 首板只有创业板那只；2 板 1 只；昨天连板的两只里一只接上。
    expect(day.ladder).toEqual({
      maxStreak: 2,
      firstBoard: 1,
      ge2: 1,
      ge3: 0,
      ge5: 0,
      rungsFilled: 1,
      promoPool: 2,
      promoOk: 1,
    })
    expect([day.broken, day.limitDown]).toEqual([1, 1])
  })

  it('市场环境走势：取不到指数时照实写明；缺存档的那天各列是空、写原因', async () => {
    const gap = buildMatrix(dates, [files[0], files[1], files[3]])
    const history = createRegimeHistory({
      matrix: async () => gap,
      day: async (m, at) => regimeDayAt(m, limitStates(m, limitsOf, noLimitDays), at, null),
      indexChanges: () => Promise.reject(new Error('offline')),
      now: () => NOW,
    })
    const { rows } = await history.query(10)
    expect(rows.map((row) => row.date)).toEqual(dates)
    expect(rows[2]).toMatchObject({ score: null, phase: null, missing: '没有这天的日线存档' })
    expect(String(rows[1]!.missing)).toContain('取不到上证指数')
    // 这几天没有涨停也没有炸板的话，封板率按默认值算也要写明。
    for (const row of rows)
      if (row.score !== null && row.sealRate === null) expect(row.missing).toContain('封板率按 0.5 算')
    expect(rows[0]).toMatchObject({ sealRate: null })
    expect(typeof rows[1]!.score).toBe('number')
  })
})

describe('情绪曲线：大面、大肉、压力高度由日线逐日回算（#2703）', () => {
  const dates = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']
  /** 一行：[开, 高, 低, 收, 昨收]。 */
  const bar = (ref: string, [open, high, low, close, prev]: number[], name = ref): DayRow => [
    ref,
    name,
    open!,
    high!,
    low!,
    close!,
    prev!,
    1e6,
    1e8,
  ]
  const flat = (ref: string, price: number) => bar(ref, [price, price, price, price, price])
  const files: DayFile[] = [
    { date: dates[0], rows: [flat('600001.XSHG', 10), flat('300001.XSHE', 20), flat('600002.XSHG', 10)] },
    {
      date: dates[1],
      rows: [
        bar('600001.XSHG', [10, 11, 10, 11, 10]), // 涨停，1 板
        flat('300001.XSHE', 20),
        flat('600002.XSHG', 10),
        bar('600004.XSHG', [10, 14.4, 10, 14.4, 10]), // 存档开始之后才出现的新股
      ],
    },
    {
      date: dates[2],
      rows: [
        bar('600001.XSHG', [11, 12.1, 10.9, 10.9, 11]), // 昨天 1 板，摸涨停收 −0.9%：回撤 10% 恰在阈值上，大面
        bar('300001.XSHE', [20, 20.5, 16, 20.2, 20]), // 创业板：从跌停 16 拉到 20.2，反弹 21%，大肉
        bar('600002.XSHG', [10, 9.5, 9, 9, 10], '*ST二号'), // 收跌停（ST 也是 10%），回撤只有 5%：不是大面但进压力高度，昨日 0 板
        bar('600004.XSHG', [14.4, 20, 10, 10, 14.4]), // 新股头 5 天不设涨跌幅：回撤再大也不算
      ],
    },
    // 11-19 是「将来」：回放 11-18 时不该被看到。
    { date: dates[3], rows: [bar('600001.XSHG', [10.9, 11.99, 9.81, 9.81, 10.9])] },
  ]
  const limitsOf = (series: { ref: string }, _date: string, prev: number) =>
    limitPrices({ priceLimitPercent: series.ref.startsWith('300') ? 20 : 10 }, prev, 0.01)
  const noLimitDays = () => 5

  it('金样例：恰在阈值上的大面、创业板 20% 的大肉、收跌停也进压力高度、新股不计', () => {
    const matrix = buildMatrix(dates, files)
    const states = limitStates(matrix, limitsOf, noLimitDays)
    const d18 = emotionAt(matrix, states, 2, noLimitDays)!
    expect(d18).toMatchObject({ bigLoss: 1, bigGain: 1, pressureHeight: 1, latestHeight: 0 })
    expect(d18.members.map((member) => [member.symbol, member.bigLoss, member.bigGain, member.limitDownClose])).toEqual(
      [
        ['300001.XSHE', false, true, false],
        ['600001.XSHG', true, false, false],
        ['600002.XSHG', false, false, true],
      ],
    )
    expect(d18.members.find((member) => member.symbol === '600001.XSHG')?.prevStreak).toBe(1)
  })

  it('PIT：只看那天与之前——把之后的日子改掉、删掉，那天的结果一样', () => {
    const full = buildMatrix(dates, files)
    const cut = buildMatrix(dates, files.slice(0, 3))
    const changed = buildMatrix(dates, [
      ...files.slice(0, 3),
      { date: dates[3], rows: [bar('600001.XSHG', [10.9, 11.99, 11.99, 11.99, 10.9]), flat('300001.XSHE', 1)] },
    ])
    const at = (matrix: ReturnType<typeof buildMatrix>) =>
      emotionAt(matrix, limitStates(matrix, limitsOf, noLimitDays), 2, noLimitDays)
    expect(at(full)).toEqual(at(cut))
    expect(at(changed)).toEqual(at(cut))
  })

  it('PIT（#2708 Codex P2）：ST 按那天的简称判——06-02 还是普通股，06-03 才改名 ST，06-02 的大面照 10% 算、不被后来的戴帽改写', () => {
    const days = ['2026-06-01', '2026-06-02', '2026-06-03']
    const june: DayFile[] = [
      { date: days[0], rows: [flat('600009.XSHG', 10)] },
      // 06-02：回撤 6%（10.6 → 10.0）。普通股 10% 的板不算大面；ST 在 2026-07-06 之前是 5%，按 ST 算就成了大面。
      { date: days[1], rows: [bar('600009.XSHG', [10, 10.6, 10, 10, 10], '普通股')] },
      { date: days[2], rows: [bar('600009.XSHG', [10, 10, 10, 10, 10], 'ST普通')] },
    ]
    const matrix = buildMatrix(days, june)
    const states = limitStates(matrix, limitsOf, noLimitDays)
    expect(emotionAt(matrix, states, 1, noLimitDays)).toMatchObject({ bigLoss: 0 })
    // 文件给的次序打乱也一样（变动表按日期接）。
    const shuffled = buildMatrix(days, [june[2]!, june[0]!, june[1]!])
    expect(emotionAt(shuffled, limitStates(shuffled, limitsOf, noLimitDays), 1, noLimitDays)).toMatchObject({
      bigLoss: 0,
    })
  })

  it('那天没存档是 null；前一天没存档时昨日连板不知道，压力高度是 null 而不是 0', () => {
    const gap = buildMatrix(dates, [files[0]!, files[2]!, files[3]!])
    const states = limitStates(gap, limitsOf, noLimitDays)
    expect(emotionAt(gap, states, 1, noLimitDays)).toBeNull()
    const d18 = emotionAt(gap, states, 2, noLimitDays)!
    expect(d18.bigLoss).toBe(1)
    expect(d18.pressureHeight).toBeNull()
  })
})

describe('情绪走势 cn.sentimentHistory', () => {
  it('每个已收盘的交易日一行：有存档的算，缺哪块那几列是 null 并写缺什么，行不少；今天 15:05 之前不算', async () => {
    folder = await mkdtemp(join(tmpdir(), 'hist-'))
    const archive = createArchive({ dataDir: folder })
    const series = createSeriesStore({ dataDir: folder })
    const pool = (dataset: string, rows: Record<string, unknown>[]) => ({
      dataset,
      asOf: 1,
      availableAt: 1,
      source: { provider: 'eastmoney', fallback: false as const },
      rows: rows as never,
    })
    // 11-19：四池都有，涨停 2 只（一只 3 连板）、炸板 1、跌停 1；涨跌分布也存了。11-18：四池缺。
    await archive.write(
      '2026-11-19',
      'cn.limitUp',
      pool('cn.limitUp', [
        { symbol: 'a', streak: 3 },
        { symbol: 'b', streak: 1 },
      ]),
    )
    await archive.write('2026-11-19', 'cn.broken', pool('cn.broken', [{ symbol: 'c' }]))
    await archive.write('2026-11-19', 'cn.limitDown', pool('cn.limitDown', [{ symbol: 'd' }]))
    await archive.write('2026-11-19', 'cn.prevLimitUp', pool('cn.prevLimitUp', []))
    await series.put('2026-11-19', 'cn.breadth', {
      fetchedAt: 1,
      table: pool('cn.breadth', [{ rising: 3000, unchanged: 200, falling: 1800, amount: 1.2e12 }]),
    })
    fake = await startFakeAshare({ now: () => NOW })
    const source = ashareAdapter({
      endpoints: fake.endpoints,
      now: () => NOW,
      dataDir: folder,
      daySeries: series,
    }).open(clock)
    const table = await source.query!('cn.sentimentHistory', { days: 3 }, signal)
    expect(table.rows.map((r) => r.date)).toEqual(['2026-11-18', '2026-11-19', '2026-11-20'])
    const [d18, d19, d20] = table.rows
    expect(d19).toMatchObject({
      limitUp: 2,
      broken: 1,
      limitDown: 1,
      maxStreak: 3,
      rising: 3000,
      falling: 1800,
      amount: 1.2e12,
    })
    expect(d19.sealRate).toBeCloseTo((2 / 3) * 100, 6)
    expect(d19.risingShare).toBeCloseTo((3000 / 5000) * 100, 2)
    // 日线存档里没有这些天：新高只数是 null，原因里写了。
    expect(d19.newHigh100).toBeNull()
    expect(String(d19.missing)).toContain('百日新高')
    expect(String(d19.missing)).not.toContain('涨停四池')
    // 11-18 什么都没存：各列 null，行在，原因写全。
    expect(d18).toMatchObject({ limitUp: null, rising: null, newHigh100: null })
    expect(String(d18.missing)).toMatch(/涨停四池.*涨跌分布.*百日新高/)
    // 今天（11-20）20:00 已过 15:05：算今天，同样什么都没存。
    expect(d20.limitUp).toBeNull()
  })

  it('早先存的涨跌家数是三个综指的成分只数：情绪走势按存下的十一档重算，盘中盘后同一个数', async () => {
    folder = await mkdtemp(join(tmpdir(), 'hist-'))
    const series = createSeriesStore({ dataDir: folder })
    const bins = {
      limitUp: 24,
      upOver7: 24,
      up5To7: 43,
      up3To5: 108,
      up0To3: 505,
      flat: 50,
      down0To3: 2400,
      down3To5: 1100,
      down5To7: 520,
      downOver7: 520,
      limitDown: 91,
    }
    // 704 涨、4631 跌是十一档的合计；存下的 747 / 4846 是三个综指成分只数，比分布多两百多只。
    await series.put('2026-11-19', 'cn.breadth', {
      fetchedAt: 1,
      table: {
        dataset: 'cn.breadth',
        asOf: 1,
        availableAt: 1,
        source: { provider: 'eastmoney', fallback: false as const },
        rows: [{ date: '2026-11-19', ...bins, rising: 747, unchanged: 50, falling: 4846, amount: 1.2e12 }],
      } as never,
    })
    fake = await startFakeAshare({ now: () => NOW })
    const source = ashareAdapter({
      endpoints: fake.endpoints,
      now: () => NOW,
      dataDir: folder,
      daySeries: series,
    }).open(clock)
    const rising = 24 + 24 + 43 + 108 + 505
    const falling = 2400 + 1100 + 520 + 520 + 91
    const history = await source.query!('cn.sentimentHistory', { days: 3 }, signal)
    expect(history.rows.find((row) => row.date === '2026-11-19')).toMatchObject({ rising, unchanged: 50, falling })
  })

  it('今昨对比保留两天的涨停家数，连板起点未知时两天都缺高度并说明原因', async () => {
    folder = await mkdtemp(join(tmpdir(), 'hist-'))
    const store = createDayBarsStore({ dataDir: folder })
    const ref = '600001.XSHG'
    await store.write({ date: '2026-11-18', rows: [[ref, ref, 10, 11, 10, 11, 10, 1e6, 1e8]] })
    await store.write({ date: '2026-11-19', rows: [[ref, ref, 11, 12.1, 11, 12.1, 11, 1e6, 1e8]] })
    fake = await startFakeAshare({ now: () => NOW })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
    const { rows } = await source.query!('cn.closeCompare', { date: '2026-11-19' }, signal)
    expect(rows.find((row) => row.key === 'limitUp')).toMatchObject({ today: 1, before: 1 })
    expect(rows.find((row) => row.key === 'maxStreak')).toMatchObject({
      today: null,
      before: null,
      delta: null,
      missing: expect.stringMatching(/日线[^;]*连板高度/),
    })
  })

  it('没有涨停四池存档、但有全市场日线的日子：涨停几列由日线推算，原因里写明是推算的', async () => {
    folder = await mkdtemp(join(tmpdir(), 'hist-'))
    const store = createDayBarsStore({ dataDir: folder })
    const flat = (ref: string, close: number, prev: number): DayRow => [
      ref,
      ref,
      prev,
      close,
      prev,
      close,
      prev,
      1e6,
      1e8,
    ]
    await store.write({ date: '2026-11-18', rows: [flat('600001.XSHG', 10, 10), flat('600002.XSHG', 10, 10)] })
    await store.write({ date: '2026-11-19', rows: [flat('600001.XSHG', 11, 10), flat('600002.XSHG', 9, 10)] })
    fake = await startFakeAshare({ now: () => NOW })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
    const table = await source.query!('cn.sentimentHistory', { days: 3 }, signal)
    const [d18, d19, d20] = table.rows
    expect(d18).toMatchObject({ limitUp: 0, limitDown: 0, broken: 0 })
    expect(d19).toMatchObject({ limitUp: 1, limitDown: 1, broken: 0, maxStreak: 1, sealRate: 100 })
    expect(String(d19.missing)).toContain('由日线推算')
    // 情绪曲线（#2703）：11-19 一只从昨收直拉涨停（收盘 − 最低 = 10%，大肉）、一只收跌停（昨天 0 板）；没有大面。11-18 是存档头一天、前一天不知道，但那天没有大面也没有跌停：压力高度是 0（没有要知道昨日连板的票）。
    expect(d19).toMatchObject({ bigLoss: 0, bigGain: 1, pressureHeight: 0 })
    expect(d18).toMatchObject({ bigLoss: 0, pressureHeight: 0 })
    // 11-20 日线也没有：照旧是 null，写缺什么。
    expect(d20.limitUp).toBeNull()
    expect(d20.bigLoss).toBeNull()
    expect(String(d20.missing)).toContain('没有涨停四池的存档')
    expect(String(d20.missing)).toContain('大面、大肉、压力高度算不了')
    // 明细 cn.emotionStocks：同一份算出来的，那天计入的票一只一行。
    const stocks = await source.query!('cn.emotionStocks', { date: '2026-11-19' }, signal)
    expect(stocks.rows.map((r) => [r.symbol, r.limitDownClose, r.limitUpClose, r.date])).toEqual([
      ['600001.XSHG', false, true, '2026-11-19'], // 涨停，也是大肉
      ['600002.XSHG', true, false, '2026-11-19'],
    ])
    await expect(source.query!('cn.emotionStocks', { date: '2026-11-17' }, signal)).rejects.toThrow(
      /没有全市场日线存档/,
    )
  })

  it('情绪曲线明细不越过最近一个已收盘的交易日（PIT）：盘中问今天、问将来的日子写「还没收盘」', async () => {
    const early = beijing('2026-11-20T10:00:00')
    fake = await startFakeAshare({ now: () => early })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => early }).open({
      now: () => early,
      every: () => () => {},
    })
    await expect(source.query!('cn.emotionStocks', { date: '2026-11-20' }, signal)).rejects.toThrow(/还没收盘/)
    await expect(source.query!('cn.emotionStocks', { date: '2026-11-23' }, signal)).rejects.toThrow(/还没收盘/)
  })

  it('一个都没存时今天 15:05 之前不含今天', async () => {
    fake = await startFakeAshare({ now: () => beijing('2026-11-20T10:00:00') })
    const early = beijing('2026-11-20T10:00:00')
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => early }).open({
      now: () => early,
      every: () => () => {},
    })
    const table = await source.query!('cn.sentimentHistory', { days: 2 }, signal)
    expect(table.rows.map((r) => r.date)).toEqual(['2026-11-18', '2026-11-19'])
    // date 是最后一天：复盘往日时从那天往回数；周末落到之前的交易日；比已收盘的还晚的按最近一个已收盘的算。
    const dated = (date: string) =>
      source.query!('cn.sentimentHistory', { days: 2, date }, signal).then((got) => got.rows.map((r) => r.date))
    expect(await dated('2026-11-17')).toEqual(['2026-11-16', '2026-11-17'])
    expect(await dated('2026-11-15')).toEqual(['2026-11-12', '2026-11-13'])
    expect(await dated('2026-11-20')).toEqual(['2026-11-18', '2026-11-19'])
    await expect(source.query!('cn.sentimentHistory', { date: '11-17' }, signal)).rejects.toThrow(/参数不对/)
  })

  it('同日覆盖写盘后，热实例重算百日新高，与冷实例一致（#3472）', async () => {
    folder = await mkdtemp(join(tmpdir(), 'hist-'))
    const store = createDayBarsStore({ dataDir: folder })
    const dates = wantedDays(latestPackageDay(NOW), 100).reverse()
    const ref = '600001.XSHG'
    for (let i = 0; i < dates.length; i++) {
      const close = i === dates.length - 1 ? 12 : 10
      await store.write({ date: dates[i]!, rows: [row(ref, close, 10)] })
    }
    fake = await startFakeAshare({ now: () => NOW })
    const hot = ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
    expect((await hot.query!('cn.newHigh', {}, signal)).rows.map((r) => r.symbol)).toEqual([ref])

    // 绕过 sync() 直接覆盖最后一天收盘（12 → 8）：热实例不能沿用旧矩阵。
    await store.write({ date: dates.at(-1)!, rows: [row(ref, 8, 10)] })
    const cold = ashareAdapter({ endpoints: fake.endpoints, now: () => NOW, dataDir: folder }).open(clock)
    expect((await cold.query!('cn.newHigh', {}, signal)).rows).toEqual([])
    expect((await hot.query!('cn.newHigh', {}, signal)).rows).toEqual([])
  })

  it('跨交易日但没补入新包时，窗口首日向前滑动，不复用旧窗口（#3472）', async () => {
    const store = createDayBarsStore({})
    const day1 = beijing('2026-11-19T20:00:00')
    const day2 = beijing('2026-11-20T20:00:00')
    const from1 = wantedDays(latestPackageDay(day1)).at(-1)!
    const from2 = wantedDays(latestPackageDay(day2)).at(-1)!
    expect(from2 > from1).toBe(true)

    const ref = '600001.XSHG'
    await store.write({ date: from1, rows: [row(ref, 10, 10)] })
    await store.write({ date: from2, rows: [row(ref, 10.5, 10)] })
    await store.write({ date: latestPackageDay(day1), rows: [row(ref, 11, 10.5)] })

    let current = day1
    const bars = createDayBars({ store, fetchDay: async () => null, now: () => current })
    expect((await bars.load()).map((file) => file.date)[0]).toBe(from1)

    // 跨到下一交易日但存档未新增任何一天：窗口首日应滑到 from2，不再包含 from1。
    current = day2
    const slid = await bars.load()
    expect(slid.map((file) => file.date)[0]).toBe(from2)
    expect(slid.some((file) => file.date === from1)).toBe(false)
  })
})

describe('上证指数涨幅按交易日对前收（#2643 审查）', () => {
  const bar = (date: string, close: number) => ({ time: Date.parse(`${date}T00:00:00+08:00`), close })

  it('中间缺一个交易日：后一天不拿两天前的收盘当前收', () => {
    const full = indexChangesOf([bar('2026-12-01', 100), bar('2026-12-02', 105), bar('2026-12-03', 105)])
    expect(full.get('2026-12-03')).toBe(0)
    const gap = indexChangesOf([bar('2026-12-01', 100), bar('2026-12-03', 105)])
    expect(gap.has('2026-12-03')).toBe(false)
  })

  it('周五到周一是相邻交易日，照常算', () => {
    const changes = indexChangesOf([bar('2026-11-20', 100), bar('2026-11-23', 105)])
    expect(changes.get('2026-11-23')).toBeCloseTo(5, 9)
  })
})
