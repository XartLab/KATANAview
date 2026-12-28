// SPDX-License-Identifier: AGPL-3.0-only
// 历史牛股（复盘吧 Z63 / Z102，#2990）：由全市场日线存档（day-bars.ts 摆成的矩阵）与涨停原因的每日存档算 cn.bullHistory 与 cn.bullPath。
// 算法是市场包的纯函数（cn-bull-history.ts，金样例对过 Python 参考实现）；这里只把矩阵里的一只票摆成它自己的交易日序列，
// 给每天的涨跌幅限制（规则表，那天的简称判 ST），再排成表。真实源与模拟源（dev/sim-ashare-bull.ts）走同一份。
// 一份矩阵（存档多一天就是新的一份）、一个终点只摆一次序列；三个窗口各算一次排行，记下来，存档没变就不重算。

import {
  bullLevels,
  bullLimitStreaks,
  bullRun,
  bullTheme,
  CN_BULL_WINDOWS,
  type BullDay,
  type BullInput,
} from '@katanaview/market/cn-bull-history'
import { boardOf, type Board } from '@katanaview/market/rules'
import { CN_BULL_HISTORY, CN_BULL_PATH, type CnBullDays } from '@katanaview/market/wire/cn/bull'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { cnLimitPercent, nameAt, noLimitUntil, type Matrix, type Series } from './day-bars-calc.ts'
import { closeOf } from './pools.ts'

/** A 股股票的最小价位（元），同 rules-cn.ts。 */
const TICK = 0.01
const BOARDS: ReadonlySet<string> = new Set(['main', 'chinext', 'star', 'bse'])
const ST = /^\*?ST/

const valid = (value: number) => Number.isFinite(value) && value > 0
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

function boardOfRef(ref: string): Board | null {
  const [code, venue] = ref.split('.')
  return boardOf(venue as 'XSHG' | 'XSHE' | 'BJSE', code ?? '') ?? null
}

/** 涨停原因的存档：哪些交易日存了，某只票某天的原因原文（「A+B」），没上涨停池是 null。 */
export type ReasonArchive = { dates: ReadonlySet<string>; reasonOf(symbol: string, date: string): string | null }

/** 一只票摆成的序列：days 是它自己的交易日（停牌的日子不在里面），at 是每一项在矩阵日历里的下标。 */
export type BullSeries = { series: Series; board: Board; input: BullInput; at: number[] }

/**
 * 一只票到 end（矩阵日历的下标，含）为止的交易日序列。
 * - 那天存档里有它（收盘有数）才算它的交易日；存档里有那天、它没有行情是停牌，不进序列也不断开。
 * - 那天整天没存档（全市场都没有）是缺日：缺日之后的第一个交易日标 gap，价格从那里另起一段。
 * - 涨跌幅限制：上市头几天（noLimitUntil，存档头一天之后才出现的票当新股）不设；其余按板块与那天的简称（ST）问规则表。
 * - 新股不能当启动日的天数 = 规则表的 noLimitListingDays（沪深 5、北交所 1），从它在存档里出现的第一天数起。
 */
export function bullSeriesOf(
  matrix: Matrix,
  series: Series,
  end: number,
  noLimitDays: (series: Series) => number,
): BullSeries | null {
  const board = boardOfRef(series.ref)
  if (!board || !BOARDS.has(board)) return null
  const skipUntil = noLimitUntil(matrix, series, noLimitDays)
  const isNew = skipUntil > 0
  const days: BullDay[] = []
  const at: number[] = []
  let gap = false
  for (let k = 0; k <= end; k++) {
    if (!matrix.stored[k]) {
      if (days.length > 0) gap = true
      continue
    }
    const close = series.close[k]!
    if (!valid(close)) continue
    const date = matrix.calendar[k]!
    const prev = series.prev[k]!
    days.push({
      date,
      close,
      prev: valid(prev) ? prev : null,
      percent: k < skipUntil ? null : cnLimitPercent(board, ST.test(nameAt(series, k)), date),
      gap,
    })
    at.push(k)
    gap = false
  }
  if (days.length === 0) return null
  return { series, board, input: { days, tickSize: TICK, guardUntil: isNew ? noLimitDays(series) : 0 }, at }
}

/** 一份矩阵只摆一次序列：按存档的最后一天摆；复盘往日时从它截到那天（截出来的不记，用完就丢），不按日期各存一份全市场。 */
const seriesCache = new WeakMap<Matrix, BullSeries[]>()
/**
 * 排行只记最近 TABLE_KEEP 张（按用过的先后淘汰）。依据：三个窗口 × 两个终点——看今天时三个窗口来回切，
 * 复盘时在相邻两天之间比；再往前的日子重算一次约 0.4 秒（模拟全市场 4400 只实测），不必常驻。
 */
const TABLE_KEEP = 6
const tableCache = new WeakMap<Matrix, Map<string, DatasetRow[]>>()

function fullSeries(matrix: Matrix, noLimitDays: (series: Series) => number): BullSeries[] {
  let list = seriesCache.get(matrix)
  if (!list) {
    const last = matrix.calendar.length - 1
    list = matrix.series.flatMap((series) => bullSeriesOf(matrix, series, last, noLimitDays) ?? [])
    seriesCache.set(matrix, list)
  }
  return list
}

/** 到 end（矩阵日历下标，含）为止的序列：从按最后一天摆的那份截前缀（下标是递增的，二分找截到哪）。 */
function allSeries(matrix: Matrix, end: number, noLimitDays: (series: Series) => number): BullSeries[] {
  const list = fullSeries(matrix, noLimitDays)
  if (end >= matrix.calendar.length - 1) return list
  return list.flatMap((item) => {
    let low = 0
    let high = item.at.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (item.at[mid]! <= end) low = mid + 1
      else high = mid
    }
    if (low === 0) return []
    return [{ ...item, input: { ...item.input, days: item.input.days.slice(0, low) }, at: item.at.slice(0, low) }]
  })
}

/** 存档的覆盖：到 end 为止存下的交易日数与起止；缺了的天数（日历里有、没存到）。 */
export function archiveCoverage(matrix: Matrix, end: number) {
  let days = 0
  let first: number | null = null
  for (let k = 0; k <= end; k++)
    if (matrix.stored[k]) {
      days += 1
      first ??= k
    }
  return {
    days,
    from: first === null ? null : matrix.calendar[first]!,
    to: matrix.calendar[end]!,
    /** 头一天存档之后、end 之前日历里有而没存到的天数。 */
    missing: first === null ? 0 : end - first + 1 - days,
  }
}

/**
 * cn.bullHistory：窗口 days 的排行。存档到 end 为止存下的交易日不到 days + 1 天时，给够得着的最大一档（行里 window 写实际的，incomplete 写原因）；
 * 哪一档都不够（不到 11 天）才抛 not_ready（写明覆盖几天、不足 10 日）；
 * 存档里有缺日（还在回补，或那天没取到）时照算，source.incomplete 写覆盖与缺了几天。reasonsVersion 变了（涨停原因多存了一天）就重算题材。
 */
export function bullHistoryTable(options: {
  matrix: Matrix
  end: number
  days: CnBullDays
  noLimitDays: (series: Series) => number
  reasons: ReasonArchive
  reasonsVersion: string
  now: number
  provider: string
}): DatasetTable {
  const { matrix, end, reasons } = options
  const wanted = Number(options.days)
  const cover = archiveCoverage(matrix, end)
  // 要的 N 不够、小一档的够：给能算的最大一档（行里 window 写实际的），不抛错——抛了看板的通用失败层会盖住整个件，用户连窗口都换不了（#2993 Codex P2）。
  const fits = (n: number) => cover.days >= n + 1
  const window = fits(wanted) ? wanted : ([...CN_BULL_WINDOWS].reverse().find(fits) ?? null)
  if (window === null) {
    const least = CN_BULL_WINDOWS[0]
    throw new WireError(
      'source_error',
      `日线存档到 ${cover.to} 只覆盖 ${cover.days} 个交易日，不足 ${least} 日，算不了最大涨幅；服务在后台回补最近 260 个交易日`,
      { code: 'not_ready', text: `存档覆盖 ${cover.days} 天，不足 ${least} 日` },
    )
  }
  let byKey = tableCache.get(matrix)
  if (!byKey) tableCache.set(matrix, (byKey = new Map()))
  const key = `${end}|${window}|${options.reasonsVersion}`
  let rows = byKey.get(key)
  if (rows) byKey.delete(key)
  else rows = rankRows(allSeries(matrix, end, options.noLimitDays), window, reasons, cover)
  byKey.set(key, rows)
  while (byKey.size > TABLE_KEEP) byKey.delete(byKey.keys().next().value!)
  const backfilling = matrix.calendar.findIndex((_, k) => matrix.stored[k]) > 0
  // 原因写在 new Error 里（决策记录 0034，同 changes.ts）：界面按每行的 archiveFrom / archiveTo / archiveDays 自己写说明，这句给 Agent 与日志。
  const fallback =
    window !== wanted ? new Error(`存档覆盖 ${cover.days} 天，不足 ${wanted} 日，先给 ${window} 日`).message : null
  const archive =
    cover.missing > 0
      ? new Error(
          `日线存档 ${cover.from} 至 ${cover.to} 存下 ${cover.days} 个交易日，中间缺 ${cover.missing} 天（缺日前后的价格接不上，区间不跨缺日）`,
        ).message
      : backfilling
        ? new Error(
            `日线存档只覆盖 ${cover.from} 至 ${cover.to} 的 ${cover.days} 个交易日，还在回补最近 ${matrix.calendar.length} 个交易日`,
          ).message
        : null
  const incomplete = [fallback, archive].filter((part) => part !== null).join('; ') || null
  return {
    dataset: CN_BULL_HISTORY.id,
    asOf: closeOf(cover.to),
    availableAt: options.now,
    source: {
      provider: options.provider,
      fallback: false,
      ...(incomplete ? { incomplete } : {}),
    },
    rows,
  }
}

function rankRows(
  list: readonly BullSeries[],
  window: number,
  reasons: ReasonArchive,
  cover: ReturnType<typeof archiveCoverage>,
): DatasetRow[] {
  const ranked = list.flatMap((item) => {
    const run = bullRun(item.input, window)
    return run ? [{ item, run }] : []
  })
  ranked.sort(
    (a, b) =>
      b.run.gain - a.run.gain ||
      (a.item.series.ref < b.item.series.ref ? -1 : a.item.series.ref > b.item.series.ref ? 1 : 0),
  )
  return ranked.map(({ item, run }, index): DatasetRow => {
    const { days } = item.input
    const symbol = item.series.ref
    const dates = days.slice(run.start, run.top + 1).map((day) => day.date)
    const theme = bullTheme(dates, reasons.dates, (date) => reasons.reasonOf(symbol, date))
    return {
      rank: index + 1,
      symbol,
      name: item.series.name,
      board: item.board,
      st: ST.test(nameAt(item.series, item.at[run.top]!)),
      gainPercent: round(run.gain * 100, 2),
      startDate: run.startDate,
      topDate: run.topDate,
      days: run.days,
      startClose: days[run.start]!.close,
      topClose: days[run.top]!.close,
      limitUps: run.limitUps,
      maxStreak: run.maxStreak,
      theme: theme.theme,
      themeNote: theme.theme === null ? theme.note : null,
      themeDays: theme.archivedDays,
      drawdownPercent: run.drawdown === null ? null : round(run.drawdown * 100, 2),
      afterDays: run.afterDays,
      startIndex: item.at[run.start]!,
      topIndex: item.at[run.top]!,
      window,
      archiveFrom: cover.from,
      archiveTo: cover.to,
      archiveDays: cover.days,
    }
  })
}

/** cn.bullPath：一只票的每个交易日（前复权收盘按段、涨停标记）；symbol 空是还没选，回空表；存档里没有这只票是 not_found。 */
export function bullPathTable(options: {
  matrix: Matrix
  end: number
  symbol: string
  noLimitDays: (series: Series) => number
  now: number
  provider: string
}): DatasetTable {
  const { matrix, end, symbol } = options
  const base = {
    dataset: CN_BULL_PATH.id,
    asOf: closeOf(matrix.calendar[end]!),
    availableAt: options.now,
    source: { provider: options.provider, fallback: false as const },
  }
  if (symbol === '') return { ...base, rows: [] }
  const series = matrix.series.find((item) => item.ref === symbol)
  const item = series ? bullSeriesOf(matrix, series, end, options.noLimitDays) : null
  if (!item) throw new WireError('not_found', `日线存档里没有 ${symbol} 这只股票`)
  const { days } = item.input
  const { level, segment } = bullLevels(days)
  const streaks = bullLimitStreaks(item.input)
  // 每段以段里最后一天为准：那天的前复权收盘等于不复权收盘。
  const lastOf = new Map<number, number>()
  segment.forEach((seg, k) => lastOf.set(seg, k))
  return {
    ...base,
    rows: days.map((day, k) => {
      const last = lastOf.get(segment[k]!)!
      return {
        date: day.date,
        close: round((days[last]!.close * level[k]!) / level[last]!, 4),
        rawClose: day.close,
        limitUp: streaks[k]! > 0,
        segment: segment[k]!,
      }
    }),
  }
}

/** 两个数据集的说明：provider 是日线存档的来源（真实源是通达信盘后包，模拟源是 sim）。 */
export const bullSpecs = (origin: DatasetSpec['origin']): DatasetSpec[] =>
  [CN_BULL_HISTORY, CN_BULL_PATH].map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 600 }, origin }),
  )

export const isBullDataset = (dataset: string): boolean => dataset === CN_BULL_HISTORY.id || dataset === CN_BULL_PATH.id

export type BullHistoryOptions = {
  /** 存档摆成的矩阵与终点下标（date 不写是存档最后一天）；存档不够、那天没存档时由它抛原因。 */
  matrixAt(date: string | undefined): Promise<{ matrix: Matrix; end: number }>
  noLimitDays(matrix: Matrix): (series: Series) => number
  /** 某个交易日的涨停原因存档（cn.limitUpReasons 的行）；那天没存档是 null。 */
  readReasons(date: string): Promise<readonly DatasetRow[] | null>
  now: () => number
  provider: string
}

/**
 * 历史牛股的两个数据集：参数核对、取矩阵、读涨停原因存档，再交给上面两个表函数。涨停原因存档读到了就记住（往日的存档不会变），
 * 没读到的日子每次问一遍（盘后存上了就能用上）；存档多了一天，题材就重算（表的缓存键里有存档的天数与最后一天）。
 */
export function createBullHistory(options: BullHistoryOptions) {
  const known = new Map<string, ReadonlyMap<string, string>>()

  async function reasonsUpTo(matrix: Matrix, end: number): Promise<{ archive: ReasonArchive; version: string }> {
    const wanted: string[] = []
    for (let k = 0; k <= end; k++) if (matrix.stored[k]) wanted.push(matrix.calendar[k]!)
    await Promise.all(
      wanted
        .filter((date) => !known.has(date))
        .map(async (date) => {
          const rows = await options.readReasons(date).catch(() => null)
          if (!rows) return
          const map = new Map<string, string>()
          for (const row of rows)
            if (typeof row.symbol === 'string' && typeof row.reasons === 'string') map.set(row.symbol, row.reasons)
          known.set(date, map)
        }),
    )
    const dates = new Set(wanted.filter((date) => known.has(date)))
    const last = [...dates].at(-1) ?? ''
    return {
      archive: { dates, reasonOf: (symbol, date) => known.get(date)?.get(symbol) ?? null },
      version: `${dates.size}|${last}`,
    }
  }

  return {
    async query(dataset: string, params: unknown): Promise<DatasetTable> {
      if (dataset === CN_BULL_HISTORY.id) {
        const parsed = CN_BULL_HISTORY.params.safeParse(params)
        if (!parsed.success)
          throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
        const { matrix, end } = await options.matrixAt(parsed.data.date)
        const reasons = await reasonsUpTo(matrix, end)
        return bullHistoryTable({
          matrix,
          end,
          days: parsed.data.days,
          noLimitDays: options.noLimitDays(matrix),
          reasons: reasons.archive,
          reasonsVersion: reasons.version,
          now: options.now(),
          provider: options.provider,
        })
      }
      const parsed = CN_BULL_PATH.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const { matrix, end } = await options.matrixAt(parsed.data.date)
      return bullPathTable({
        matrix,
        end,
        symbol: parsed.data.symbol,
        noLimitDays: options.noLimitDays(matrix),
        now: options.now(),
        provider: options.provider,
      })
    },
  }
}

/** 测试用：这份矩阵上记着几份全市场序列（0 或 1）、几张排行。 */
export const bullCacheStats = (matrix: Matrix) => ({
  series: seriesCache.has(matrix) ? 1 : 0,
  tables: tableCache.get(matrix)?.size ?? 0,
})
