// SPDX-License-Identifier: AGPL-3.0-only
// 历史牛股 cn.bullHistory（#2729；标准定义在市场包 wire/cn/bull-history.ts，算法在 cn-bull-history.ts）：由全市场日线存档（day-bars.ts）逐日回算。
// - 涨停：用日线存档的涨跌停判定（day-bars-calc.ts 的 limitStates，规则与取整同 rulesFor / limitPrices），一份矩阵算一次，情绪走势也用它。
// - 题材：段内每天读涨停原因的每日存档（archive.ts，cn.limitUpReasons），只读存档、不问上游（往日的上游补不回来，问了也是拿别的日子顶）；
//   存档没有那天就当那天没有原因。一天的存档只读一次，读到的按日期记住（定了的往日不会再变）。
// - 缓存：段按一份矩阵（存档多一天就是新的一份）× 回放日 × N 只算一次，同一天里再开工具、换 N 回来都不重算（「缓存一日」）；
//   题材不进这份缓存，每次按当前的原因存档算（后补进存档的原因下一次就用上）。

import { bullSegments, bullTheme, rankBullSegments, type BullSegment } from '@katanaview/market/cn-bull-history'
import { CN_BULL_HISTORY, CN_BULL_TOP } from '@katanaview/market/wire/cn/bull-history'
import { CN_LIMIT_UP_REASONS } from '@katanaview/market/wire/cn/pools'
import { boardOf } from '@katanaview/market/rules'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import type { Matrix } from './day-bars-calc.ts'
import { closeOf } from './pools.ts'

export const bullHistorySpec = (): DatasetSpec =>
  describeDataset(CN_BULL_HISTORY, {
    refresh: { kind: 'once' },
    origin: {
      provider: 'tdx',
      official: false,
      note: 'Computed from the local archive of Tongdaxin end-of-day packages (forward-adjusted by chaining the exchange previous close); themes from the local archive of Tonghuashun limit-up reasons (public web data, not an official API)',
    },
  })

/** 涨停状态里「收在涨停价上」的值（day-bars-calc.ts 的 STATE.up）。 */
const LIMIT_UP = 1

export type BullHistory = {
  /** 一张表：matrix 是存档矩阵，states 是 limitStates 的结果，end 是回放那天的下标。 */
  table(matrix: Matrix, states: readonly Uint8Array[], end: number, days: number, now: number): Promise<DatasetTable>
}

export function createBullHistory(options: { archive: Archive }): BullHistory {
  const cache = new WeakMap<Matrix, Map<string, { symbol: string; name: string; segment: BullSegment }[]>>()
  const reasonsByDay = new Map<string, ReadonlyMap<string, string>>()

  /** 那天的涨停原因（代码 → 原文）；没有存档是 null（不记住：今天收盘后可能才存上）。 */
  async function reasonsOf(date: string): Promise<ReadonlyMap<string, string> | null> {
    const known = reasonsByDay.get(date)
    if (known) return known
    const table = await options.archive.read(date, CN_LIMIT_UP_REASONS.id).catch(() => null)
    if (!table) return null
    const map = new Map(
      table.rows.flatMap((row): [string, string][] =>
        typeof row.reasons === 'string' ? [[String(row.symbol), row.reasons]] : [],
      ),
    )
    reasonsByDay.set(date, map)
    return map
  }

  type Top = { symbol: string; name: string; segment: BullSegment }[]

  /** 段只由日线定：一份矩阵 × 回放日 × N 算一次。 */
  function topOf(matrix: Matrix, states: readonly Uint8Array[], end: number, days: number): Top {
    let byKey = cache.get(matrix)
    if (!byKey) {
      byKey = new Map()
      cache.set(matrix, byKey)
    }
    const key = `${end}:${days}`
    const known = byKey.get(key)
    if (known) return known
    const found: Top = []
    for (const [index, series] of matrix.series.entries()) {
      const segments = bullSegments(
        {
          dates: matrix.calendar,
          stored: matrix.stored,
          close: series.close,
          prev: series.prev,
          limitUp: limitFlags(states[index]),
        },
        days,
        { end },
      )
      for (const segment of segments) found.push({ symbol: series.ref, name: series.name, segment })
    }
    const top = rankBullSegments(found, CN_BULL_TOP)
    byKey.set(key, top)
    return top
  }

  return {
    async table(matrix, states, end, days, now) {
      const top = topOf(matrix, states, end, days)
      // 题材每次按当前的涨停原因存档算，不跟段一起缓存（#2735 评审）：原因存档后补进来（服务晚开、补存档）时，下一次查就有题材。
      // 读过的日子按日期记住（reasonsOf），没存档的日子每次再看一眼。
      const dates = [...new Set(top.flatMap(({ segment }) => matrix.calendar.slice(segment.start, segment.peak + 1)))]
      const reasons = new Map(await Promise.all(dates.map(async (date) => [date, await reasonsOf(date)] as const)))
      const archiveFrom = matrix.calendar[matrix.stored.indexOf(true)] ?? null
      const rows = top.map(({ symbol, name, segment }, at): DatasetRow => ({
        rank: at + 1,
        symbol,
        name,
        board: boardOfRef(symbol),
        st: /^\*?ST/.test(name),
        startDate: segment.startDate,
        peakDate: segment.peakDate,
        changePercent: Math.round(segment.gain * 100) / 100,
        limitUps: segment.limitUps,
        maxStreak: segment.maxStreak,
        theme: bullTheme(
          matrix.calendar.slice(segment.start, segment.peak + 1).map((date) => reasons.get(date)?.get(symbol) ?? null),
        ),
        ongoing: segment.ongoing,
        archiveFrom,
      }))
      return {
        dataset: CN_BULL_HISTORY.id,
        asOf: closeOf(matrix.calendar[end]),
        availableAt: now,
        source: { provider: 'tdx', fallback: false },
        rows,
      }
    },
  }
}

/** 涨停状态（0 无、1 涨停、2 炸板、3 跌停）→ 收在涨停价上的标记（1 / 0）；纯函数只认真值。 */
const limitFlags = (states: Uint8Array | undefined): Uint8Array =>
  states ? states.map((state) => (state === LIMIT_UP ? 1 : 0)) : new Uint8Array(0)

/** 代码.交易所 → 板块（同 day-bars-calc.ts）。 */
function boardOfRef(ref: string): string | null {
  const [code, venue] = ref.split('.')
  return boardOf(venue as 'XSHG' | 'XSHE' | 'BJSE', code) ?? null
}
