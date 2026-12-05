// SPDX-License-Identifier: AGPL-3.0-only
// 每日数据汇总 cn.dailyDigest（#2681，标准定义在 market wire/cn/digest.ts，合成在 market cn-daily-digest.ts）：一个交易日一行，全从本机的存档里拼，不为往日去问上游。
// - 涨停、跌停、炸板、封板率、连板高度、赚钱效应、涨跌家数、成交额、百日新高：情绪走势 cn.sentimentHistory 的行（sentiment-history.ts），多取终点前一天算「较前日」。
// - 百日新低：由全市场日线存档算（newLowCount，与百日新高对称；口径照 tick-stock-panel 的 new_low = 收盘 ≤ N 日最低，
//   它的 backend/app/services/market_overview_builder.py，MIT，2026-12-05 读；它用 60 日，我们跟百日新高一样用 100 日，只照口径，代码是自己写的）。
// - 三大指数、温度（情绪总分）：读日序列存档（day-series.ts）里那天存的 cn.indices 与 cn.sentiment（#2681 起每天收盘后存）；终点是最近一个已收盘的今天而还没存上时问一次当天的。
//   上游不给往日的指数快照与情绪分，存档从装机那天攒起，更早的日子是 null，missing 写原因，不回算、不插值。
// - 题材：那天的 cn.themes（涨停原因按「+」拆，reasons.ts；涨停原因上游约留 30 天，本机存档从装机那天攒起），取前三。

import { cnDailyDigestRows, type CnDigestExtras } from '@katanaview/market/cn-daily-digest'
import { CN_DAILY_DIGEST } from '@katanaview/market/wire/cn/digest'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { adjustment, NEW_HIGH_DAYS, type Matrix, type Series } from './day-bars-calc.ts'

const DEFAULT_DAYS = 20
/** 三大指数在 cn.indices 里的编号（同 datasets.ts 的 INDICES、模拟的 SIM_INDICES）。 */
const INDEX_SYMBOLS = { sh: '000001.XSHG', sz: '399001.XSHE', cyb: '399006.XSHE' } as const

export const dailyDigestSpec = (): DatasetSpec =>
  describeDataset(CN_DAILY_DIGEST, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Built from this machine’s daily archives (sentiment history, daily bars, index and sentiment snapshots, limit-up reasons); days that were never stored are empty',
    },
  })

/** 终点收盘是不是不高于前 99 天调整后收盘的最小值（100 天都有数才判；判不了是 null）。与 isNewHigh 对称。 */
export function isNewLow(series: Series, end: number): boolean | null {
  if (end - NEW_HIGH_DAYS + 1 < 0) return null
  const factor = adjustment(series, end, NEW_HIGH_DAYS)
  let worst = Infinity
  for (let k = 1; k < NEW_HIGH_DAYS; k++) {
    if (Number.isNaN(factor[k])) return null
    worst = Math.min(worst, series.close[end - k] * factor[k])
  }
  return series.close[end] <= worst
}

/** 当天的百日新低只数；一只票都判不了是 null，不写 0。 */
export function newLowCount(matrix: Matrix, end: number): number | null {
  let count = 0
  let judged = 0
  for (const series of matrix.series) {
    const result = isNewLow(series, end)
    if (result !== null) judged++
    if (result === true) count++
  }
  return judged > 0 ? count : null
}

export type DailyDigestOptions = {
  /** 情绪走势：到 end 为止 days 个交易日的行（sentiment-history.ts 的 query）。 */
  history: (days: number, end: string | undefined) => Promise<DatasetTable>
  /** 那天的百日新低只数；算不了是 null。 */
  newLow: (date: string) => Promise<number | null>
  /** 那天的指数表（cn.indices 的行）；没有是 null。 */
  indices: (date: string) => Promise<readonly DatasetRow[] | null>
  /** 那天的情绪总分；没有是 null。 */
  emotion: (date: string) => Promise<number | null>
  /** 那天的题材表（cn.themes 的行），本机没存就问上游；取不到是 null。只在上游还留着的日子里调（inUpstream）。 */
  themes: (date: string) => Promise<readonly DatasetRow[] | null>
  /** 那天本机存档里的题材表，不发请求；没存是 null。 */
  storedThemes: (date: string) => Promise<readonly DatasetRow[] | null>
  /**
   * 这一天上游（同花顺涨停揭秘）还留不留着：超出保留期的日子只读本地存档、不发请求。
   * 不然选 60 / 120 日时几十个过期日子挨个去问，被拒的请求连着几次会让请求口熔断，近期本来取得到的题材也跟着取不到（#2685 评审）。
   */
  inUpstream: (date: string) => boolean
}

const quietly = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try {
    return await work()
  } catch {
    return null
  }
}

export function createDailyDigest(options: DailyDigestOptions) {
  async function extrasOf(date: string): Promise<CnDigestExtras> {
    const [newLow100, indexRows, emotionScore, themes] = await Promise.all([
      quietly(() => options.newLow(date)),
      quietly(() => options.indices(date)),
      quietly(() => options.emotion(date)),
      options.inUpstream(date) ? quietly(() => options.themes(date)) : quietly(() => options.storedThemes(date)),
    ])
    const change = (symbol: string) => {
      const value = indexRows?.find((row) => row.symbol === symbol)?.changePercent
      return typeof value === 'number' && Number.isFinite(value) ? value : null
    }
    const indices = indexRows
      ? { sh: change(INDEX_SYMBOLS.sh), sz: change(INDEX_SYMBOLS.sz), cyb: change(INDEX_SYMBOLS.cyb) }
      : null
    const missing: string[] = []
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 缺什么的原因，给人看，不进界面的翻译（同 sentiment-history.ts）
    if (newLow100 === null) missing.push('日线存档不够算百日新低')
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    if (!indices) missing.push('没有那天的指数存档（从开始存的那天攒起）')
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    if (emotionScore === null) missing.push('没有那天的情绪总分存档（从开始存的那天攒起）')
    if (!themes)
      missing.push(
        options.inUpstream(date)
          ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            '没有那天的涨停原因，排不出题材'
          : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            '那天超出同花顺的保留期，本机也没有存档，排不出题材',
      )
    return { newLow100, indices, emotionScore, themes, missing }
  }

  return {
    /** 到 end 为止 days 个交易日（end 不写是最近一个已收盘的交易日），从早到晚；终点之后的日子不出现（PIT）。 */
    async query(days = DEFAULT_DAYS, end?: string): Promise<DatasetTable> {
      const history = await options.history(days + 1, end)
      const dates = history.rows.map((row) => String(row.date))
      const last = dates.at(-1)
      const extras = new Map(await Promise.all(dates.map(async (date) => [date, await extrasOf(date)] as const)))
      return {
        dataset: CN_DAILY_DIGEST.id,
        asOf: history.asOf,
        availableAt: history.availableAt,
        source: { provider: 'local-archive', fallback: false },
        rows: last ? cnDailyDigestRows(history.rows, extras, last, days) : [],
      }
    },
  }
}
