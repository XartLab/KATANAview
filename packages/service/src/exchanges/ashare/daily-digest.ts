// SPDX-License-Identifier: AGPL-3.0-only
// 每日数据汇总 cn.dailyDigest 与今昨对比 cn.closeCompare：全从本机的存档里拼，合成与比较在 data-engine（ashare/digest.rs）。
// 情绪走势的行加当天的派生：百日新低（日线存档，口径照 tick-stock-panel market_overview_builder.py 的 new_low，用 100 日）、
// 三大指数与温度（日序列存档里那天存的 cn.indices、cn.sentiment）、前三题材（那天的 cn.themes）。往日没存的写 null 与原因，不回算；只有三大指数的涨跌幅没存时从日 K 算（index-history.ts，#3124）。

import { ashareCloseCompare, ashareDailyDigest, type AshareDigestDay } from '@katanaview/data-engine'
import { CN_CLOSE_COMPARE, CN_DAILY_DIGEST, CN_DIGEST_THEMES } from '@katanaview/market/wire/cn/digest'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { adjustment, NEW_HIGH_DAYS, type Matrix, type Series } from './day-bars-calc.ts'

const DEFAULT_DAYS = 20
/** 三大指数在 cn.indices 里的编号（同 datasets.ts 的 INDICES、模拟的 SIM_INDICES）。 */
export const INDEX_SYMBOLS = { sh: '000001.XSHG', sz: '399001.XSHE', cyb: '399006.XSHE' } as const

const ORIGIN = {
  provider: 'local-archive',
  official: false,
  note: 'Built from this machine’s daily archives (sentiment history, daily bars, index and sentiment snapshots, limit-up reasons); days that were never stored are empty, except index changes, which are read from daily bars',
}

export const dailyDigestSpecs = (): DatasetSpec[] =>
  [CN_DAILY_DIGEST, CN_CLOSE_COMPARE].map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 600 }, origin: ORIGIN }),
  )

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

export type Extras = {
  newLow100: number | null
  indices: { sh: number | null; sz: number | null; cyb: number | null } | null
  emotionScore: number | null
  themes: readonly DatasetRow[] | null
  missing: string[]
}

const quietly = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try {
    return await work()
  } catch {
    return null
  }
}

export function createDailyDigest(options: DailyDigestOptions) {
  async function extrasOf(date: string): Promise<Extras> {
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
    if (!indices) missing.push('当天没有指数存档（存档从首次运行那天开始）')
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    if (emotionScore === null) missing.push('当天没有情绪总分存档（存档从首次运行那天开始）')
    if (!themes)
      missing.push(
        options.inUpstream(date)
          ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            '当天没有涨停原因，无法按题材排列'
          : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
            '那天超出同花顺的保留期，本机也没有存档，排不出题材',
      )
    return { newLow100, indices, emotionScore, themes, missing }
  }

  /** 情绪走势到 end 为止 days + 1 行（多一天算「较前日」）加派生，交给引擎的输入。 */
  async function inputs(days: number, end: string | undefined) {
    const history = await options.history(days + 1, end)
    const input = await Promise.all(history.rows.map(async (row) => digestDayOf(row, await extrasOf(String(row.date)))))
    return { history, input, last: input.at(-1)?.date }
  }

  return {
    /** 到 end 为止 days 个交易日（end 不写是最近一个已收盘的交易日），从早到晚；终点之后的日子不出现（PIT）。 */
    async query(days = DEFAULT_DAYS, end?: string): Promise<DatasetTable> {
      const { history, input, last } = await inputs(days, end)
      return {
        dataset: CN_DAILY_DIGEST.id,
        asOf: history.asOf,
        availableAt: history.availableAt,
        source: { provider: 'local-archive', fallback: false },
        rows: last ? ashareDailyDigest(input, last, days).map(digestRowOf) : [],
      }
    },
    /** 今昨对比：end 那天与上一交易日。 */
    async compare(end?: string): Promise<DatasetTable> {
      const { history, input, last } = await inputs(1, end)
      return {
        dataset: CN_CLOSE_COMPARE.id,
        asOf: history.asOf,
        availableAt: history.availableAt,
        source: { provider: 'local-archive', fallback: false },
        rows: last ? compareRowsOf(input, last) : [],
      }
    },
  }
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 情绪走势的一行加派生 → 引擎的一天。 */
export function digestDayOf(row: DatasetRow, extra: Extras | null): AshareDigestDay {
  const missing: string[] = []
  if (typeof row.missing === 'string' && row.missing) missing.push(row.missing)
  if (extra) missing.push(...extra.missing)
  return {
    date: String(row.date),
    rising: num(row.rising),
    unchanged: num(row.unchanged),
    falling: num(row.falling),
    limitUp: num(row.limitUp),
    limitDown: num(row.limitDown),
    broken: num(row.broken),
    sealRate: num(row.sealRate),
    maxStreak: num(row.maxStreak),
    prevLimitUpChange: num(row.prevLimitUpChange),
    amount: num(row.amount),
    newHigh100: num(row.newHigh100),
    newLow100: extra?.newLow100 ?? null,
    shChange: extra?.indices?.sh ?? null,
    szChange: extra?.indices?.sz ?? null,
    cybChange: extra?.indices?.cyb ?? null,
    emotionScore: extra?.emotionScore ?? null,
    themes: (extra?.themes ?? []).flatMap((theme) =>
      typeof theme.theme === 'string' && theme.theme ? [{ name: theme.theme, count: num(theme.count) }] : [],
    ),
    missing,
  }
}

/** 引擎的一天 → cn.dailyDigest 的一行（列见 wire/cn/digest.ts）。 */
export function digestRowOf(day: AshareDigestDay): DatasetRow {
  const row: DatasetRow = {
    date: day.date,
    rising: day.rising ?? null,
    unchanged: day.unchanged ?? null,
    falling: day.falling ?? null,
    limitUp: day.limitUp ?? null,
    limitDown: day.limitDown ?? null,
    broken: day.broken ?? null,
    brokenRate: day.brokenRate ?? null,
    sealRate: day.sealRate ?? null,
    maxStreak: day.maxStreak ?? null,
    prevLimitUpChange: day.prevLimitUpChange ?? null,
    amount: day.amount ?? null,
    amountChange: day.amountChange ?? null,
    newHigh100: day.newHigh100 ?? null,
    newLow100: day.newLow100 ?? null,
    shChange: day.shChange ?? null,
    szChange: day.szChange ?? null,
    cybChange: day.cybChange ?? null,
    emotionScore: day.emotionScore ?? null,
    missing: day.missing.length > 0 ? day.missing.join('; ') : null,
  }
  for (let k = 0; k < CN_DIGEST_THEMES; k++) {
    row[`theme${k + 1}`] = day.themes[k]?.name ?? null
    row[`theme${k + 1}Count`] = day.themes[k]?.count ?? null
  }
  return row
}

/** cn.closeCompare 的行：引擎比出的 12 项，带比的两天与缺什么。 */
export function compareRowsOf(input: readonly AshareDigestDay[], end: string): DatasetRow[] {
  const days = input.filter((day) => day.date <= end).sort((a, b) => (a.date < b.date ? -1 : 1))
  const today = days.at(-1)
  const before = days.length >= 2 ? days.at(-2) : undefined
  const missing = [today, before].flatMap((day) =>
    day && day.missing.length > 0 ? [`${day.date}: ${day.missing.join('; ')}`] : [],
  )
  return ashareCloseCompare(input, end).map((item) => ({
    key: item.key,
    kind: item.kind,
    higher: item.higher,
    today: item.today ?? null,
    before: item.before ?? null,
    delta: item.delta ?? null,
    ratio: item.ratio ?? null,
    verdict: item.verdict ?? null,
    date: today?.date ?? null,
    beforeDate: before?.date ?? null,
    missing: missing.length > 0 ? missing.join(' | ') : null,
  }))
}
