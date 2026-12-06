// SPDX-License-Identifier: AGPL-3.0-only
// 近一年牛股 cn.bullHistory（#2724，标准定义在市场包 wire/cn/history.ts，算法是市场包的纯函数 cn-bull-history.ts）：由全市场日线存档（day-bars.ts）算，
// 上涨原因读本机每天存的同花顺涨停原因（archive.ts 里的 cn.limitUpReasons），不碰上游。
// - PIT 两道：这里按 date 截（只把 ≤ date 的存档交给纯函数），纯函数自己再按 end 截一次。
// - 缓存：存档摆好的样子按 load() 给的那份文件记一份（存档多了一天就是新的一份）；结果按（这份存档, window, date, bse）记，
//   所以结果的键就是（存档最新日, window）加回放日与北交所开关，再加涨停原因存档的写入版本（补档后重算）。涨停原因只读排进前几名的那些涨停日，读到的按日期记（定了的日子不会再变）。
// - 涨停原因存档从哪天起：从日历头往后找第一天有存档的（一份存档找一次），早于它的涨停日写「早于存档」。

import { cnBullArchive, cnBullRank, cnBullReason, type CnBullArchive } from '@katanaview/market/cn-bull-history'
import { CN_BULL_HISTORY, CN_BULL_TOP, type CnBullWindow } from '@katanaview/market/wire/cn/history'
import { CN_LIMIT_UP_REASONS } from '@katanaview/market/wire/cn/pools'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { Archive } from './archive.ts'
import type { DayFile } from './day-bars.ts'
import { KEEP_DAYS } from './day-bars.ts'
import { closeOf } from './pools.ts'

export const bullHistorySpec = (): DatasetSpec =>
  describeDataset(CN_BULL_HISTORY, {
    refresh: { kind: 'once' },
    origin: {
      provider: 'tdx',
      official: false,
      note: 'Computed from the local archive of Tongdaxin end-of-day packages (public web data, not an official API); limit-up reasons from the locally archived Tonghuashun limit-up pool',
    },
  })

export type BullHistoryOptions = {
  /** 存档里存下的日子（从早到晚）；同一份存档每次给同一个数组（day-bars.ts 的 load 有缓存）。 */
  load: () => Promise<DayFile[]>
  /** 该有的交易日历（从早到晚，含没存到的日子）。 */
  calendar: () => readonly string[]
  archive: Archive
  now?: () => number
}

type Params = { window: CnBullWindow; date?: string; bse?: 'exclude' | 'include' }

export function createBullHistory(options: BullHistoryOptions) {
  const now = options.now ?? Date.now
  const prepared = new WeakMap<DayFile[], CnBullArchive>()
  // 涨停原因起点与结果都挂在（这份日线存档, 原因存档的写入版本）上：后台补进涨停原因（daily.ts 经同一个 archive 写）以后版本变了，
  // 两样都重算（#2727 Codex P2：原来只挂在日线存档上，补档后仍写「早于存档」，直到重启）。只记读到的原因日（没读到的不记），所以原因日的缓存不用清。
  const results = new WeakMap<CnBullArchive, { revision: number; tables: Map<string, DatasetTable> }>()
  const reasonFrom = new WeakMap<CnBullArchive, { revision: number; from: Promise<string | null> }>()
  const reasonDays = new Map<string, Record<string, string>>()

  async function reasonsOn(date: string): Promise<Record<string, string> | undefined> {
    const known = reasonDays.get(date)
    if (known) return known
    const table = await options.archive.read(date, CN_LIMIT_UP_REASONS.id)
    if (!table) return undefined
    const day: Record<string, string> = {}
    for (const row of table.rows)
      if (typeof row.symbol === 'string' && typeof row.reasons === 'string' && row.reasons)
        day[row.symbol] = row.reasons
    reasonDays.set(date, day)
    return day
  }

  function fromOf(archive: CnBullArchive, revision: number): Promise<string | null> {
    const known = reasonFrom.get(archive)
    if (known?.revision === revision) return known.from
    const from = (async () => {
      for (const date of archive.calendar) if (await reasonsOn(date)) return date
      return null
    })()
    reasonFrom.set(archive, { revision, from })
    return from
  }

  return {
    async query({ window, date, bse }: Params): Promise<DatasetTable> {
      const files = await options.load()
      if (files.length === 0)
        throw new WireError(
          'source_error',
          '全市场日线存档里还没有数据：服务在后台从通达信盘后包回补最近 260 个交易日（约 1 小时），回补完才有近一年牛股；没开定时存档（没有数据目录）的不回补',
          { code: 'not_ready', text: '全市场日线存档还是空的' },
        )
      if (date !== undefined && !files.some((file) => file.date === date))
        throw new WireError(
          'source_error',
          `${date} 这一天没有全市场日线存档（只存最近 260 个交易日，没存到的日子补不回来）`,
          {
            code: 'source_unsupported',
            text: `${date} 没有日线存档`,
          },
        )
      let archive = prepared.get(files)
      if (!archive) {
        archive = cnBullArchive(options.calendar(), files)
        prepared.set(files, archive)
      }
      const end = date ?? files.at(-1)!.date
      const key = `${window}/${end}/${bse ?? 'exclude'}`
      const revision = options.archive.revision()
      let cache = results.get(archive)
      if (cache?.revision !== revision) {
        cache = { revision, tables: new Map() }
        results.set(archive, cache)
      }
      const hit = cache.tables.get(key)
      if (hit) return hit
      const N = Number(window)
      // 只把 ≤ date 的存档交给纯函数（PIT 第一道）；纯函数按 end 再截一次。
      const ranked = cnBullRank(archive, { end, window: N, includeBse: bse === 'include', limit: CN_BULL_TOP })
      if (ranked.archiveDays < N)
        throw new WireError(
          'source_error',
          `日线存档到 ${end} 只有 ${ranked.archiveDays} 个交易日，${N} 日窗口还差 ${N - ranked.archiveDays} 天（后台在回补，最多攒 ${KEEP_DAYS} 天）`,
          {
            code: 'not_ready',
            text: `日线存档只有 ${ranked.archiveDays} 天，${N} 日窗口还差 ${N - ranked.archiveDays} 天`,
          },
        )
      const from = await fromOf(archive, revision)
      const dates = [...new Set(ranked.rows.flatMap((row) => row.limitDates))].filter(
        (day) => from !== null && day >= from,
      )
      const days: Record<string, Record<string, string> | undefined> = {}
      for (const day of dates) days[day] = await reasonsOn(day)
      const table: DatasetTable = {
        dataset: CN_BULL_HISTORY.id,
        asOf: closeOf(ranked.endDate ?? end),
        availableAt: now(),
        source: { provider: 'tdx', fallback: false },
        rows: ranked.rows.map(({ limitDates, path, ...row }) => ({
          ...row,
          path: path.join(','),
          ...cnBullReason(row.symbol, limitDates, { from, days }),
          reasonFrom: from !== null && ranked.endDate !== null && from <= ranked.endDate ? from : null,
          archiveFrom: ranked.archiveFrom,
          archiveDays: ranked.archiveDays,
          archiveWanted: KEEP_DAYS,
        })),
      }
      cache.tables.set(key, table)
      return table
    },
  }
}
