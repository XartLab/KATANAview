// SPDX-License-Identifier: AGPL-3.0-only
// 情绪走势 cn.sentimentHistory（#2167，标准定义在 market wire/cn/history.ts）：一个交易日一行，从本机的存档里一天一天攒起来，不碰上游。
// - 涨停、跌停、炸板、封板率、连板高度、晋级率：读每日存档（archive.ts）里那天的涨停四池，用市场包的 cnSentimentRow（跟 cn.sentiment 同一个算法）算。
//   四池上游只留约 30 天，服务启动时 daily.ts 会补最近 30 天；没有四池存档的日子由全市场日线推算（limitStats，#2495），能回到日线存档的头（260 个交易日）。
// - 上涨、下跌、平盘家数与成交额：读日序列存档（day-series.ts）里那天的涨跌分布 cn.breadth；上游只给当天，存档从开始存的那天攒起，没存的日子是 null。
// - 百日新高只数：由全市场日线存档（day-bars.ts）算，日线存档里那天的前 99 个交易日不全就是 null。
// - 大面、大肉、压力高度（#2703）：由全市场日线存档逐日回算（day-bars-calc.ts 的 emotionAt → data-engine），那天没有日线是 null。
// 缺哪一块，那几列是 null，missing 里写缺什么；行照样在（横轴不少一天、不连线）。不拿别的日子顶替，不插值。
// 情绪总分与六维这里不给：往日的全市场行情、指数、板块行情上游没有（cn.sentiment 对往日同样是空），而「周期阶段」的判定规则还没有出处，见 PR 的待定。

import { cnSentimentRow, unknownStreaks } from '@katanaview/market/cn-pools-derived'
import { isTradingDay, previousTradingDay } from '@katanaview/market/rules'
import { CN_SENTIMENT_HISTORY } from '@katanaview/market/wire/cn/history'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { settledAt } from './archive.ts'
import type { AshareEmotionDay } from '@katanaview/data-engine'
import type { LimitStats } from './day-bars-calc.ts'
import { wantedDays } from './day-bars.ts'
import type { SeriesStore } from './day-series.ts'
import { recountBreadth } from './breadth.ts'
import { beijingDate } from './periods.ts'
import { closeOf } from './pools.ts'

const POOLS = ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const
const DEFAULT_DAYS = 30

export const sentimentHistorySpec = (): DatasetSpec =>
  describeDataset(CN_SENTIMENT_HISTORY, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Built from this machine’s daily archives (limit-up pools, market breadth, daily bars); days that were never stored are empty',
    },
  })

export type SentimentHistoryOptions = {
  archive: Archive
  /** 日序列存档（涨跌分布）；不给就没有上涨下跌家数。 */
  series?: SeriesStore
  /** 某天由日线推算的涨停统计（day-bars-calc.ts 的 limitStatsAt）：那天没有涨停四池的存档时用它；那天也没有日线是 null。 */
  limitStats?: (date: string) => Promise<LimitStats | null>
  /** 某天的百日新高只数；那天算不了是 null。 */
  newHigh?: (date: string) => Promise<number | null>
  /** 某天的情绪曲线（大面、大肉、压力高度，#2703）；那天没有日线是 null。 */
  emotion?: (date: string) => Promise<AshareEmotionDay | null>
  now?: () => number
}

/** 最近一个已收盘的交易日：今天 15:05（settledAt）之后才算今天。往日回放与明细都不越过它（PIT）。 */
export function settledDay(at: number): string {
  const today = beijingDate(at)
  return isTradingDay(today, 'cn') && at >= settledAt(today) ? today : previousTradingDay(today, 'cn')
}

const cell = (table: DatasetTable | undefined, column: string): number | null => {
  const value = table?.rows[0]?.[column]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function createSentimentHistory(options: SentimentHistoryOptions) {
  const now = options.now ?? Date.now

  async function row(date: string): Promise<DatasetRow> {
    const missing: string[] = []
    const tables = await Promise.all(POOLS.map((pool) => options.archive.read(date, pool)))
    const lost = POOLS.filter((_, index) => !tables[index])
    const base: DatasetRow = {
      date,
      limitUp: null,
      limitDown: null,
      broken: null,
      sealRate: null,
      maxStreak: null,
      tier2Plus: null,
      promote1to2: null,
      promote2to3: null,
      promote3plus: null,
      prevLimitUpChange: null,
      prevLimitUpRedRate: null,
      rising: null,
      unchanged: null,
      falling: null,
      risingShare: null,
      amount: null,
      newHigh100: null,
      bigLoss: null,
      bigGain: null,
      pressureHeight: null,
      missing: null,
    }
    if (lost.length > 0) {
      // 四池上游只留约 30 天：更早的日子由全市场日线推算（#2495，照 tick-stock-panel 的做法）。推算的没有封单与首封时间，照实标出来。
      const derived = (await options.limitStats?.(date)) ?? null
      if (derived) {
        Object.assign(base, derived)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数的来历，给人看，不进界面的翻译
        missing.push('涨停几列由日线推算（没有涨停四池的存档）')
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
        if (derived.maxStreak === null) missing.push('日线存档不足，无法确定连板高度')
      } else {
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
        missing.push(`没有涨停四池的存档（${lost.join('、')}）`)
      }
    } else {
      const [limitUp, broken, limitDown, prevLimitUp] = tables.map((table) => table!.rows)
      const pools = { limitUp, broken, limitDown, prevLimitUp }
      const sentiment = cnSentimentRow(date, pools)
      const unknown = unknownStreaks(pools)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 服务写进行里的原因，同上面几条
      if (unknown > 0) missing.push(`有 ${unknown} 只涨停的连板数上游没给，没算进晋级率和最高板`)
      for (const key of Object.keys(base))
        if (key in sentiment && key !== 'date' && key !== 'missing') base[key] = sentiment[key] ?? null
    }
    const stored = options.series ? (await options.series.get(date, 'cn.breadth'))?.table : undefined
    const breadth = stored && recountBreadth(stored)
    if (breadth) {
      const rising = cell(breadth, 'rising')
      const unchanged = cell(breadth, 'unchanged')
      const falling = cell(breadth, 'falling')
      base.rising = rising
      base.unchanged = unchanged
      base.falling = falling
      base.amount = cell(breadth, 'amount')
      const total = (rising ?? 0) + (unchanged ?? 0) + (falling ?? 0)
      base.risingShare = rising !== null && total > 0 ? Math.round((rising / total) * 10_000) / 100 : null
    } else {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      missing.push('当天没有存下涨跌分布')
    }
    base.newHigh100 = (await options.newHigh?.(date)) ?? null
    if (base.newHigh100 === null) {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      missing.push('日线存档不够算百日新高')
    }
    const emotion = (await options.emotion?.(date)) ?? null
    if (emotion) {
      base.bigLoss = emotion.bigLoss
      base.bigGain = emotion.bigGain
      base.pressureHeight = emotion.pressureHeight ?? null
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      if (emotion.pressureHeight == null) missing.push('前一天没有日线存档，压力高度算不了（不知道昨日连板）')
    } else {
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      missing.push('没有这一天的日线存档，大面、大肉、压力高度算不了')
    }
    base.missing = missing.length > 0 ? missing.join('; ') : null
    return base
  }

  return {
    /**
     * 到 end 为止的 days 个已收盘的交易日，从早到晚；end 不写是最近一个已收盘的交易日（今天 15:05 之后才算今天）。
     * end 比它晚（还没收盘的今天、将来的日子）按最近一个已收盘的算；不是交易日的 end 落到它之前的那个交易日。
     */
    async query(days = DEFAULT_DAYS, end?: string): Promise<DatasetTable> {
      const at = now()
      const settled = settledDay(at)
      const wanted = end === undefined || end > settled ? settled : end
      const latest = isTradingDay(wanted, 'cn') ? wanted : previousTradingDay(wanted, 'cn')
      const dates = wantedDays(latest, days).reverse()
      const rows = await Promise.all(dates.map(row))
      const last = dates.at(-1)
      return {
        dataset: CN_SENTIMENT_HISTORY.id,
        asOf: last ? closeOf(last) : at,
        availableAt: at,
        source: { provider: 'local-archive', fallback: false },
        rows,
      }
    },
  }
}
