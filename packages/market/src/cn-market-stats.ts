// SPDX-License-Identifier: AGPL-3.0-only
// 大盘指标与趋势强度（#2654，TSP 对齐表 D04、D05、D07；复盘吧 Z01 的涨跌中位与 ±5% 家数）：一个交易日里全市场每只票 → 一行读数。
// 纯函数，本机服务（当天的全市场快照、快照存档、全市场日线存档）与模拟源跑同一份，口径只有这一处。
// main 的 data-engine（packages/data-engine/src/ashare/*.rs）没有这几个量（只有涨跌分布 sim::breadth），所以写在这里；有 Rust 版以后换成绑定。
// 口径照 tick-stock-panel（MIT）`backend/app/services/market_overview_builder.py` 的 build_overview 与 `backend/app/indicators/pipeline.py`
// （提交 28c6fcb，2026-12-20 读），只搬口径，不搬代码；那边的涨跌幅是小数（0.03 = 3%），这里是百分数。各阈值的出处写在常量上。
// 金样例 cn-market-stats.vectors.json 由 scripts/cn_market_stats_reference.py（照 TSP 那几行另写的 Python）跑出，单测对上；跟 TSP 有意不同的几处写在样例的 why 里。

/** 一只票一天：涨跌幅（%）、换手率（%）、量比；拿不到的是 null。traded 为假是真停牌，不计入任何一项。 */
export type StockDay = {
  change: number | null
  turnover: number | null
  volumeRatio: number | null
  traded: boolean
}

/**
 * 强势 / 弱势：涨跌幅 ≥ +3% / ≤ −3%。
 * 依据: 出处 tick-stock-panel market_overview_builder.py:470-471（strong_up = v >= 0.03，strong_down = v <= -0.03）@28c6fcb；
 * 界面写法 frontend/src/components/dashboard/registry.tsx:125（「强势 / 弱势」，副标「涨跌 ≥3%」）。
 */
export const STRONG_MOVE = 3
/**
 * 大涨 / 大跌：涨跌幅 > +5% / < −5%（严格大于）。
 * 依据: 出处 复盘吧（84x.cn）市场全景的「涨 >5%」「跌 >5%」两格（对齐表 docs/parity/fupanba.md Z01，2026-11-12 读页面）；
 * 它没公开边界取不取等，按字面取严格大于（待核对）。
 */
export const BIG_MOVE = 5
/** 高换手：换手率 ≥ 5%。依据: 出处 tick-stock-panel market_overview_builder.py:508（high_turnover = v >= 5）@28c6fcb。 */
export const HIGH_TURNOVER = 5
/** 放量：量比 ≥ 1.5。依据: 出处 tick-stock-panel market_overview_builder.py:554（high_vol_ratio = v >= 1.5）@28c6fcb。 */
export const HIGH_VOLUME_RATIO = 1.5
/** 站上均线的几个窗口（简单均线，含当天）。依据: 出处 tick-stock-panel market_overview_builder.py:499-501 与 pipeline.py:404-409（close.rolling_mean(n)）@28c6fcb。 */
export const MA_WINDOWS = [5, 20, 60] as const
/**
 * 新高新低的回看天数（含当天）。依据: 出处 tick-stock-panel pipeline.py:449-452（high_60d = close.rolling_max(60)，low_60d = close.rolling_min(60)）
 * 与 market_overview_builder.py:502-503（close >= high_60d 是新高，close <= low_60d 是新低）@28c6fcb。
 */
export const EXTREME_DAYS = 60
/**
 * 日线量比 = 当日量 ÷ 前 5 个交易日的平均量（不含当天）。依据: 出处 tick-stock-panel pipeline.py:446-448、512
 * （volume.shift(1).rolling_mean(5)，注释「标准量比分母」；vol_ratio_5d = volume / _vol_ma5_prev）@28c6fcb。
 */
export const VOLUME_RATIO_DAYS = 5

export type MarketStats = {
  /** 当天有成交的只数（真停牌不算）：下面各项占比的分母。 */
  total: number
  rising: number
  unchanged: number
  falling: number
  strongUp: number
  strongDown: number
  up5: number
  down5: number
  /** 平均 / 中位涨跌（%）；没有一只有涨跌幅是 null。 */
  avgChange: number | null
  medianChange: number | null
  /** 平均换手（%）与高换手只数；没有一只有换手率是 null（不是 0）。 */
  avgTurnover: number | null
  highTurnover: number | null
  /** 平均 / 中位量比与放量占比（%，分母是 total）；没有一只有量比是 null。 */
  avgVolumeRatio: number | null
  medianVolumeRatio: number | null
  highVolumeShare: number | null
}

const finite = (value: number | null): value is number => value !== null && Number.isFinite(value)
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
/** 中位数取排序后第 n // 2 个，不取两数平均。依据: 出处 tick-stock-panel market_overview_builder.py:469（sorted(pct)[len // 2]）@28c6fcb。 */
const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** 全市场一天 → 读数。没有一只有成交时返回 null（不给一行全是 0 的读数；TSP 这时给 0）。 */
export function cnMarketStats(stocks: readonly StockDay[]): MarketStats | null {
  const traded = stocks.filter((stock) => stock.traded)
  const total = traded.length
  if (total === 0) return null
  const changes = traded.map((stock) => stock.change).filter(finite)
  const turnovers = traded.map((stock) => stock.turnover).filter(finite)
  const ratios = traded.map((stock) => stock.volumeRatio).filter(finite)
  const count = (values: readonly number[], test: (value: number) => boolean) => values.filter(test).length
  const rising = count(changes, (value) => value > 0)
  const falling = count(changes, (value) => value < 0)
  return {
    total,
    rising,
    // 平盘 = 总数 − 涨 − 跌（TSP market_overview_builder.py:458 同）：没有涨跌幅的有成交票算平盘。
    unchanged: total - rising - falling,
    falling,
    strongUp: count(changes, (value) => value >= STRONG_MOVE),
    strongDown: count(changes, (value) => value <= -STRONG_MOVE),
    up5: count(changes, (value) => value > BIG_MOVE),
    down5: count(changes, (value) => value < -BIG_MOVE),
    avgChange: changes.length > 0 ? round(mean(changes), 4) : null,
    medianChange: changes.length > 0 ? round(median(changes), 4) : null,
    // TSP 没有换手、量比时写 0 与 1（:507、:553），这里写 null：没有数不是「平均换手 0%」。
    avgTurnover: turnovers.length > 0 ? round(mean(turnovers), 4) : null,
    highTurnover: turnovers.length > 0 ? count(turnovers, (value) => value >= HIGH_TURNOVER) : null,
    avgVolumeRatio: ratios.length > 0 ? round(mean(ratios), 4) : null,
    medianVolumeRatio: ratios.length > 0 ? round(median(ratios), 4) : null,
    // 分母是有成交的只数（TSP :560，high_vol_ratio / total），没有量比的票算进分母。
    highVolumeShare:
      ratios.length > 0 ? round((count(ratios, (value) => value >= HIGH_VOLUME_RATIO) / total) * 100, 4) : null,
  }
}

type SnapshotRow = Readonly<Record<string, unknown>>
const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 全市场快照（cn.snapshot 的行，涨跌幅、换手率是百分数）→ 每只票一天。
 * 真停牌 = 没有成交量、涨跌幅也是 0 或没有。依据: 出处 tick-stock-panel market_overview_builder.py:449-453（volume > 0 or change_pct != 0 才留）@28c6fcb。
 */
export function snapshotStocks(rows: readonly SnapshotRow[]): StockDay[] {
  return rows.map((row) => {
    const change = numberOf(row.changePercent)
    return {
      change,
      turnover: numberOf(row.turnoverRate),
      volumeRatio: numberOf(row.volumeRatio),
      traded: (numberOf(row.volume) ?? 0) > 0 || (change ?? 0) !== 0,
    }
  })
}

const positive = (value: number) => Number.isFinite(value) && value > 0

/**
 * 由收盘价与昨收算的日涨跌幅（%），四舍五入到两位小数再拿去跟阈值比。
 * 依据: 腾讯全市场快照（cn.snapshot 的 changePercent，wire/cn/market.ts）给的涨跌幅就是两位小数，日线算出来的跟它对齐，
 * 同一天由快照算和由日线算的「涨 >5%」「强势 ≥3%」才是一个口径；不取整时浮点误差会把边界上的票判错
 * （昨收 10、收 10.5 得 5.000000000000004，被算进涨 >5%；#2956 评审）。两位小数也远细于 A 股最小涨跌（0.01 元 ÷ 价）以外的噪声。
 * 收盘或昨收不是正数是 null。
 */
export function dayChangePercent(close: number, prev: number): number | null {
  if (!positive(close) || !positive(prev)) return null
  return Math.round((close / prev - 1) * 10_000) / 100
}

/**
 * 均线、新高新低比较时的相对容差：收盘跟均线（或窗口最高 / 最低）相等时，浮点累加与除权换算的误差不该把「站上」「新高」判成否
 * （60 个 10.1 加起来除以 60 得 10.100000000000012，收盘 10.1 会被判没站上；#2956 评审）。
 * 依据: 推导：60 个数逐个相加的相对误差上界约 60 × 2⁻⁵³ ≈ 7e-15，复权系数再乘一次同量级；1e-9 比它大五个数量级，
 * 又远小于一跳价的相对大小（0.01 元 ÷ 1000 元 = 1e-5），所以只吸收误差，不会把差一跳的价判成相等。
 */
const SAME = 1e-9
const atLeast = (value: number, bound: number) => value >= bound - Math.abs(bound) * SAME
const atMost = (value: number, bound: number) => value <= bound + Math.abs(bound) * SAME

/**
 * 日线量比：volumes 从当天往回（[0] 是当天，[1..5] 是前 5 个交易日）。当天没量、或前 5 天有一天缺（没存档、停牌），是 null：
 * 窗口不满不判（TSP 的 rolling_mean(5) 窗口不满也是空）。
 */
export function dailyVolumeRatio(volumes: ArrayLike<number>): number | null {
  if (volumes.length < VOLUME_RATIO_DAYS + 1 || !positive(volumes[0])) return null
  let sum = 0
  for (let k = 1; k <= VOLUME_RATIO_DAYS; k++) {
    if (!positive(volumes[k])) return null
    sum += volumes[k]
  }
  return round(volumes[0] / (sum / VOLUME_RATIO_DAYS), 4)
}

/**
 * 趋势强度要的一只票：traded 是当天有成交；closes 是从当天往回的收盘价，已按交易所昨收调到当天的口径（除权日不当大跌，同 TSP 用前复权日线），
 * 遇到缺的一天（没存档、停牌）就到此为止，后面的不给（或给 NaN）。
 */
export type TrendStock = { traded: boolean; closes: ArrayLike<number> }

export type TrendReadings = {
  /** 站上 MA5 / MA20 / MA60 的占比（%）：收盘 ≥ N 日均线的只数 ÷ 当天有成交的只数。 */
  aboveMa5: number | null
  aboveMa20: number | null
  aboveMa60: number | null
  /** 60 日新高 / 新低只数。 */
  newHigh60: number | null
  newLow60: number | null
  /** 新高 ÷（新高 + 新低），%。 */
  highLowRatio: number | null
}

/**
 * 一天的站上均线占比与 60 日新高新低。分母照 TSP 是当天有成交的全部只数（market_overview_builder.py:618-620，above_ma5 / total），
 * 窗口不满（新股、窗口里缺日）的票算进分母、不算进分子（TSP 的 rolling 窗口不满是空，比较时不算站上）；
 * 跟 TSP 不同：一只都判不了的列是 null，不写 0。
 * 高低比 = 新高 ÷（新高 + 新低）× 100，依据: 出处 tick-stock-panel frontend/src/components/dashboard/registry.tsx:168 @28c6fcb；
 * 两者都是 0 时 TSP 写 50，这里写 null（没有新高新低，不是一半对一半）。
 */
export function cnTrendReadings(stocks: readonly TrendStock[]): TrendReadings {
  const longest = Math.max(EXTREME_DAYS, ...MA_WINDOWS)
  let total = 0
  const above = MA_WINDOWS.map(() => ({ count: 0, judged: 0 }))
  let highs = 0
  let lows = 0
  let judged = 0
  for (const stock of stocks) {
    if (!stock.traded || !positive(stock.closes[0])) continue
    total++
    const close = stock.closes[0]
    let sum = 0
    let best = -Infinity
    let worst = Infinity
    for (let k = 0; k < longest && k < stock.closes.length; k++) {
      const value = stock.closes[k]
      if (!positive(value)) break
      sum += value
      best = Math.max(best, value)
      worst = Math.min(worst, value)
      MA_WINDOWS.forEach((days, index) => {
        if (k + 1 !== days) return
        above[index].judged++
        if (atLeast(close, sum / days)) above[index].count++
      })
      if (k + 1 === EXTREME_DAYS) {
        judged++
        if (atLeast(close, best)) highs++
        if (atMost(close, worst)) lows++
      }
    }
  }
  const share = ({ count, judged: n }: { count: number; judged: number }) =>
    n > 0 ? round((count / total) * 100, 4) : null
  const newHigh60 = judged > 0 ? highs : null
  const newLow60 = judged > 0 ? lows : null
  return {
    aboveMa5: share(above[0]),
    aboveMa20: share(above[1]),
    aboveMa60: share(above[2]),
    newHigh60,
    newLow60,
    highLowRatio:
      newHigh60 !== null && newLow60 !== null && newHigh60 + newLow60 > 0
        ? round((newHigh60 / (newHigh60 + newLow60)) * 100, 4)
        : null,
  }
}
