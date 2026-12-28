// SPDX-License-Identifier: AGPL-3.0-only
// 市场环境 cn.regime（#2423，标准定义在 market wire/cn/regime.ts）：一个交易日一行，从本机的存档里算，不碰上游。
// - 梯队五项指标、晋级率、封板率：读每日存档（archive.ts）里那天的涨停四池，用市场包的 ladderStats、cnSentimentRow 算；
//   四池上游只留约 30 天，服务启动时 daily.ts 补最近 30 天，所以最多往回 30 个自然日；更早的只有服务一直开着存下的才有。
// - 情绪总分、六维、强弱势家数：读日序列存档（day-series.ts）里那天收盘后存下的 cn.sentiment；往日的全市场行情上游没有，存档开始以前是空，不补。
// - 阶段与历史分位：在这张表有涨停四池的日子上算（市场包 cn-regime.ts 的规则与出处）。缺四池存档的日子那几列是空，行照样在。

import { cnSentimentRow } from '@katanaview/market/cn-pools-derived'
import {
  classifyPhases,
  EMOTION_REGIME,
  ladderStats,
  percentileRank,
  type LadderStats,
} from '@katanaview/market/cn-regime'
import type { EmotionLevel } from '@katanaview/market/emotion-score'
import { CN_REGIME } from '@katanaview/market/wire/cn/regime'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import type { Archive } from './archive.ts'
import { wantedDays } from './day-bars.ts'
import type { SeriesStore } from './day-series.ts'
import { windowEnd } from './review-window.ts'
import { closeOf } from './pools.ts'

const POOLS = ['cn.limitUp', 'cn.broken', 'cn.limitDown', 'cn.prevLimitUp'] as const
const DEFAULT_DAYS = 30
const LEVELS: readonly string[] = ['strong', 'warm', 'neutral', 'cold', 'frozen']
const SCORE_COLUMNS = [
  'emotionScore',
  'emotionLabel',
  'indexScore',
  'profitScore',
  'moneyScore',
  'speculationScore',
  'resilienceScore',
  'mainlineScore',
  'strongUp',
  'strongDown',
] as const

export const regimeSpec = (): DatasetSpec =>
  describeDataset(CN_REGIME, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Built from this machine’s daily archives (limit-up pools, stored sentiment scores); days that were never stored are empty',
    },
  })

export type RegimeOptions = {
  archive: Archive
  /** 日序列存档（存下来的 cn.sentiment）；不给就没有情绪总分与强弱势家数。 */
  series?: SeriesStore
  now?: () => number
}

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
const NOT_STORED = '没有那天收盘后存下的情绪分（存档开始以前的日子补不回来）'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const NO_STREAK = '涨停池里有缺连板数的票（上游给「-」），用到它的高度、家数、晋级与阶段判不了'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
const NO_MARKET = '那天存下的情绪分缺少全市场行情，没有总分'

const pct = (ratio: number | null) => (ratio === null ? null : Math.round(ratio * 10_000) / 100)

export function createRegime(options: RegimeOptions) {
  const now = options.now ?? Date.now

  async function day(date: string) {
    const tables = await Promise.all(POOLS.map((pool) => options.archive.read(date, pool)))
    const lost = POOLS.filter((_, index) => !tables[index])
    const stored = options.series ? (await options.series.get(date, 'cn.sentiment'))?.table.rows[0] : undefined
    if (lost.length > 0) return { date, ladder: null as LadderStats | null, sentiment: null, stored, lost }
    const [limitUp, broken, limitDown, prevLimitUp] = tables.map((table) => table!.rows)
    const pools = { limitUp: limitUp!, broken: broken!, limitDown: limitDown!, prevLimitUp: prevLimitUp! }
    return { date, ladder: ladderStats(pools), sentiment: cnSentimentRow(date, pools), stored, lost }
  }

  return {
    /** 最近 days 个已收盘的交易日（含窗口末日，末日见 windowEnd），从早到晚。 */
    async query(days = DEFAULT_DAYS, date?: string): Promise<DatasetTable> {
      const at = now()
      const latest = windowEnd(at, date)
      const dates = wantedDays(latest, days).reverse()
      const list = await Promise.all(dates.map(day))
      // 阶段只在有涨停四池、连板数也齐的日子上算（缺的不进序列，不拿别的日子顶、不当 0）。
      const known = list.filter(
        (item) => item.ladder !== null && item.ladder.height !== null && item.ladder.promoOk !== null,
      )
      const phases = classifyPhases(
        known.map((item) => {
          const level = item.stored?.emotionLabel
          return {
            maxStreak: item.ladder!.height!,
            firstBoard: item.ladder!.firstBoard!,
            ge2: item.ladder!.ge2!,
            promoRate: item.ladder!.promoRate,
            sealRate: typeof item.sentiment?.sealRate === 'number' ? item.sentiment.sealRate / 100 : null,
            state: typeof level === 'string' && LEVELS.includes(level) ? EMOTION_REGIME[level as EmotionLevel] : null,
          }
        }),
      )
      const column = (pick: (ladder: LadderStats) => number | null) =>
        list.map((item) => (item.ladder ? pick(item.ladder) : null))
      const heights = column((ladder) => ladder.height)
      const firsts = column((ladder) => ladder.firstBoard)
      const ge2s = column((ladder) => ladder.ge2)
      const promos = column((ladder) => ladder.promoRate)
      const completes = column((ladder) => ladder.completeness)
      const rows = list.map((item, index): DatasetRow => {
        const missing: string[] = []
        const ladder = item.ladder
        if (!ladder) {
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译
          missing.push(`没有涨停四池的存档（${item.lost.join('、')}）`)
        } else if (ladder.height === null || ladder.promoOk === null) missing.push(NO_STREAK)
        const stored = item.stored
        if (!stored) missing.push(NOT_STORED)
        else if (typeof stored.emotionScore !== 'number') missing.push(NO_MARKET)
        const row: DatasetRow = {
          date: item.date,
          limitUp: item.sentiment?.limitUp ?? null,
          limitDown: item.sentiment?.limitDown ?? null,
          sealRate: item.sentiment?.sealRate ?? null,
          height: ladder?.height ?? null,
          firstBoard: ladder?.firstBoard ?? null,
          ge2: ladder?.ge2 ?? null,
          ge3: ladder?.ge3 ?? null,
          ge5: ladder?.ge5 ?? null,
          promoRate: pct(ladder?.promoRate ?? null),
          promoPool: ladder?.promoPool ?? null,
          completeness: pct(ladder?.completeness ?? null),
          heightPercentile: percentileRank(heights, index),
          firstBoardPercentile: percentileRank(firsts, index),
          ge2Percentile: percentileRank(ge2s, index),
          promoPercentile: percentileRank(promos, index),
          completenessPercentile: percentileRank(completes, index),
          phase: phases[known.indexOf(item)] ?? null,
          missing: missing.length > 0 ? missing.join('; ') : null,
        }
        for (const key of SCORE_COLUMNS) row[key] = stored?.[key] ?? null
        return row
      })
      const last = dates.at(-1)
      return {
        dataset: CN_REGIME.id,
        asOf: last ? closeOf(last) : at,
        availableAt: at,
        source: { provider: 'local-archive', fallback: false },
        rows,
      }
    },
  }
}
