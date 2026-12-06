// SPDX-License-Identifier: AGPL-3.0-only
import type { CnFormulaGroup } from '@katanaview/market/cn-formulas'
import { t } from '@lingui/core/macro'

// 「选股公式」的文字（#2733）：公式名、分组、口径一句话、每个条件与阈值的名字。编号与阈值的数在市场包 cn-formulas.ts（依据写在那里），
// 这里只管说给人听；口径句跟 cn-formulas.ts 的注释是同一套，改了一边要改另一边。

export type FormulaTexts = {
  name: string
  /** 一句话口径：命中要满足什么（卡片设置与「为什么命中」上面写）。 */
  basis: string
  /** 条件编号 → 名字。 */
  conditions: Readonly<Record<string, string>>
  /** 阈值名 → 名字。 */
  params: Readonly<Record<string, string>>
}

/** 条件读数的写法：price 两位小数、pct 百分数、ratio 两位小数（倍）、count 整数、volume 紧凑（万 / 亿）、index 两位小数（指标值）、diff 三位小数（MACD 的 DIF、DEA，价格的差，常在零点几）。 */
export type ConditionUnit = 'price' | 'pct' | 'ratio' | 'count' | 'volume' | 'index' | 'diff'

/**
 * 口径从哪来（界面上公式名旁的小标签）：tsp 是照 tick-stock-panel 同名策略种子原样搬的，tsp-plus 是照它搬再补了条件，
 * classic 是公开的经典规则（海龟），ours 是我们定的（复盘吧没公开口径）。出处细节写在 cn-formulas.ts 的注释。
 */
export const FORMULA_SOURCES: Readonly<Record<string, 'tsp' | 'tsp-plus' | 'classic' | 'ours'>> = {
  'ma20-slope': 'ours',
  'macd-golden': 'tsp',
  'kdj-golden': 'ours',
  'boll-squeeze': 'ours',
  'rsi-rebound': 'tsp',
  'obv-high': 'ours',
  'breakout-60d': 'tsp',
  'turtle-20': 'classic',
  'volume-surge': 'tsp',
  'limit-pullback': 'ours',
  'shrink-pullback': 'tsp',
  'first-negative': 'ours',
  'low-first-board': 'ours',
  'broken-recovery': 'tsp-plus',
  'oversold-bounce': 'tsp',
  'limit-gene': 'tsp',
  'box-ready': 'tsp-plus',
  'range-bottom': 'ours',
}

export const sourceName = (source: (typeof FORMULA_SOURCES)[string] | undefined): string =>
  source === 'tsp'
    ? t`口径照 TSP`
    : source === 'tsp-plus'
      ? t`照 TSP 补了条件`
      : source === 'classic'
        ? t`经典规则`
        : t`我们定的口径`

export const groupName = (group: CnFormulaGroup): string =>
  group === 'trend' ? t`趋势` : group === 'swing' ? t`波段` : t`区间`

/** 每条公式的条件读数怎么写（没列的按 price）。 */
export const CONDITION_UNITS: Readonly<Record<string, Readonly<Record<string, ConditionUnit>>>> = {
  'ma20-slope': { slope: 'pct', slopeCap: 'pct', band: 'pct' },
  'macd-golden': { cross: 'diff', crossPrev: 'diff', volume: 'ratio' },
  'kdj-golden': { cross: 'index', crossPrev: 'index', low: 'index' },
  'boll-squeeze': { width: 'pct', shrink: 'ratio' },
  'rsi-rebound': { rsi: 'index', change: 'pct' },
  'obv-high': { obv: 'volume', up: 'pct' },
  'breakout-60d': { change: 'pct', volume: 'ratio' },
  'volume-surge': { volume: 'ratio' },
  'limit-pullback': { recent: 'count', gap: 'count' },
  'shrink-pullback': { volume: 'ratio', momentum: 'pct' },
  'low-first-board': { low: 'pct' },
  'broken-recovery': { volume: 'ratio', change: 'pct', broken: 'count', brokenCap: 'count', streak: 'count' },
  'oversold-bounce': { rsi: 'index', volume: 'ratio' },
  'limit-gene': { count: 'count', change: 'pct', volume: 'ratio' },
  'box-ready': { range: 'pct' },
  'range-bottom': { range: 'pct' },
}

/** 阈值的单位（界面数字框后面写的）：% 或倍、天、次；没列的不写单位。 */
export const PARAM_UNITS: Readonly<Record<string, '%' | 'x' | 'days' | 'times'>> = {
  slopeMin: '%',
  slopeMax: '%',
  bandMax: '%',
  widthMax: '%',
  changeMin: '%',
  changeMax: '%',
  nearPct: '%',
  lowMax: '%',
  rangeMax: '%',
  volumeRatioMin: 'x',
  volumeRatioMax: 'x',
  shrinkMax: 'x',
  lookback: 'days',
  gapMin: 'days',
  brokenMax: 'days',
  streakMin: 'times',
  countMin: 'times',
}

export function formulaTexts(id: string): FormulaTexts {
  const volume = t`量比（今天 ÷ 前 5 日均量）`
  const bullish = t`收阳：收盘 > 开盘`
  const limitToday = t`今天涨停：收盘 ≥ 涨停价`
  switch (id) {
    case 'ma20-slope':
      return {
        name: t`MA20 斜率带`,
        basis: t`20 日均线一周（5 个交易日）涨了 1%–6%，收盘站在均线上方、离均线不超过 5%：稳步上行，不追加速段。`,
        conditions: {
          slope: t`MA20 五日斜率（%）不低于`,
          slopeCap: t`MA20 五日斜率（%）不高于`,
          above: t`收盘 ≥ MA20`,
          band: t`收盘离 MA20（%）不超过`,
        },
        params: { slopeMin: t`斜率下限`, slopeMax: t`斜率上限`, bandMax: t`离均线上限` },
      }
    case 'macd-golden':
      return {
        name: t`MACD 金叉`,
        basis: t`DIF 当天上穿 DEA（昨天还在下方），量比 ≥ 1.5。口径照 tick-stock-panel 的「MACD 金叉放量」。`,
        conditions: { cross: t`今天 DIF > DEA`, crossPrev: t`昨天 DIF ≤ DEA`, volume },
        params: { volumeRatioMin: t`最低量比` },
      }
    case 'kdj-golden':
      return {
        name: t`KDJ 低位金叉`,
        basis: t`K 当天上穿 D（9-3-3），且 D 在 30 以下的低位。`,
        conditions: { cross: t`今天 K > D`, crossPrev: t`昨天 K ≤ D`, low: t`D 不高于` },
        params: { dMax: t`D 的上限` },
      }
    case 'boll-squeeze':
      return {
        name: t`BOLL 收口`,
        basis: t`20 日布林带宽 ≤ 10%，且比 10 个交易日前缩到八成以下，收盘在中轨上方：带子在收、价格偏强。`,
        conditions: {
          width: t`带宽（上轨 − 下轨）÷ 中轨（%）不超过`,
          shrink: t`带宽 ÷ 10 日前带宽 不超过`,
          mid: t`收盘 ≥ 中轨`,
        },
        params: { widthMax: t`带宽上限`, shrinkMax: t`收窄比例上限` },
      }
    case 'rsi-rebound':
      return {
        name: t`RSI 超卖回升`,
        basis: t`RSI14 < 30 的超卖区里，当天涨超 1% 并站上 5 日线。口径照 tick-stock-panel 的「超跌反转」。`,
        conditions: { rsi: t`RSI14 低于`, change: t`当天涨幅（%）高于`, ma5: t`收盘 > MA5` },
        params: { rsiMax: t`RSI 上限`, changeMin: t`最低涨幅` },
      }
    case 'obv-high':
      return {
        name: t`OBV 新高`,
        basis: t`能量潮（收涨加量、收跌减量的累计）创 60 日新高，当天收涨：量在价先。`,
        conditions: { obv: t`OBV ≥ 前 59 日最高`, up: t`当天涨幅（%）高于` },
        params: {},
      }
    case 'breakout-60d':
      return {
        name: t`60 日新高放量突破`,
        basis: t`收盘突破前 60 日最高收盘，当天涨 ≥ 2%、量比 ≥ 1.3。口径照 tick-stock-panel 的「放量创 60 日新高」。`,
        conditions: { high: t`收盘 > 前 60 日最高收盘`, change: t`当天涨幅（%）不低于`, volume },
        params: { changeMin: t`最低涨幅`, volumeRatioMin: t`最低量比` },
      }
    case 'turtle-20':
      return {
        name: t`海龟 20 日突破`,
        basis: t`收盘突破前 20 个交易日的最高价（海龟交易法则系统一的入市规则，用收盘判）。`,
        conditions: { high: t`收盘 > 前 20 日最高价` },
        params: {},
      }
    case 'volume-surge':
      return {
        name: t`量价齐升`,
        basis: t`收盘当天上穿 20 日线，量比 ≥ 2，收阳。口径照 tick-stock-panel 的「量价齐升」。`,
        conditions: { cross: t`今天收盘 > MA20`, crossPrev: t`昨天收盘 ≤ MA20`, volume, bullish },
        params: { volumeRatioMin: t`最低量比` },
      }
    case 'limit-pullback':
      return {
        name: t`涨停回马枪`,
        basis: t`10 个交易日内涨停过，之后至少回调两根、收盘没跌破涨停那天的开盘价，今天收阳。`,
        conditions: {
          recent: t`距最近一次涨停（交易日）不超过`,
          gap: t`距最近一次涨停（交易日）不少于`,
          hold: t`涨停后最低收盘 ≥ 涨停日开盘`,
          bullish,
        },
        params: { lookback: t`回看天数`, gapMin: t`至少隔几天` },
      }
    case 'shrink-pullback':
      return {
        name: t`缩量回踩`,
        basis: t`收盘回到 20 日线 ±2% 以内，量比 < 0.8，收盘在 60 日线上方、20 日涨幅为正。口径照 tick-stock-panel 的「缩量回踩」。`,
        conditions: {
          nearLow: t`收盘 > MA20 ×（1 − 偏离）`,
          nearHigh: t`收盘 < MA20 ×（1 + 偏离）`,
          volume: t`量比低于`,
          ma60: t`收盘 > MA60`,
          momentum: t`20 日涨幅（%）高于`,
        },
        params: { nearPct: t`离 MA20 的偏离`, volumeRatioMax: t`最大量比` },
      }
    case 'first-negative':
      return {
        name: t`首阴反包`,
        basis: t`前天涨停、昨天收阴（涨停后第一根阴线），今天收阳且收盘高过昨天的开盘。`,
        conditions: {
          limit: t`前天涨停：收盘 ≥ 涨停价`,
          negative: t`昨天收阴：收盘 < 开盘`,
          engulf: t`今天收盘 > 昨天开盘`,
          bullish,
        },
        params: {},
      }
    case 'low-first-board':
      return {
        name: t`低位首板`,
        basis: t`今天涨停、昨天没涨停，涨停前的收盘离前 60 日最低收盘不超过 20%。`,
        conditions: {
          limit: limitToday,
          first: t`昨天没涨停：收盘 < 涨停价`,
          low: t`昨收离 60 日最低收盘（%）不超过`,
        },
        params: { lowMax: t`离低点上限` },
      }
    case 'broken-recovery':
      return {
        name: t`断板反包`,
        basis: t`连板 ≥ 2 后断板 1–2 天，今天放量（量比 ≥ 1.5）再封涨停、涨幅 > 3%。前三条照 tick-stock-panel 的「断板反包」，断板天数与连板数是我们补的。`,
        conditions: {
          limit: limitToday,
          volume,
          change: t`当天涨幅（%）高于`,
          broken: t`断板天数不少于`,
          brokenCap: t`断板天数不超过`,
          streak: t`断板前连板数不少于`,
        },
        params: {
          volumeRatioMin: t`最低量比`,
          changeMin: t`最低涨幅`,
          brokenMax: t`最多断几天`,
          streakMin: t`至少几连板`,
        },
      }
    case 'oversold-bounce':
      return {
        name: t`超跌反弹`,
        basis: t`RSI14 < 30 的超卖区里收阳放量（量比 ≥ 1.2）。口径照 tick-stock-panel 的「超跌反弹」。`,
        conditions: { rsi: t`RSI14 低于`, bullish, volume },
        params: { rsiMax: t`RSI 上限`, volumeRatioMin: t`最低量比` },
      }
    case 'limit-gene':
      return {
        name: t`涨停基因`,
        basis: t`近 60 个交易日涨停 ≥ 3 次的活跃股，今天没大涨（< 7%）、缩量休整（量比 ≤ 1.2）。口径照 tick-stock-panel 的「涨停基因活跃股」。`,
        conditions: { count: t`近 60 日涨停次数不少于`, change: t`当天涨幅（%）低于`, volume },
        params: { countMin: t`最少涨停次数`, changeMax: t`涨幅上限`, volumeRatioMax: t`量比上限` },
      }
    case 'box-ready':
      return {
        name: t`箱体突破预备`,
        basis: t`前 10 日窄幅横盘（最高 − 最低不超过收盘的 8%），收盘贴近箱顶（2% 以内）但还没突破。箱体口径照 tick-stock-panel 的「平台整理突破」。`,
        conditions: {
          range: t`箱体高度 ÷ 收盘（%）不超过`,
          near: t`收盘 ≥ 箱顶 ×（1 − 贴近）`,
          inside: t`收盘 ≤ 箱顶（还没突破）`,
        },
        params: { rangeMax: t`箱体高度上限`, nearPct: t`贴近箱顶` },
      }
    case 'range-bottom':
      return {
        name: t`区间下沿`,
        basis: t`前 20 日在不太宽的区间里（最高 − 最低不超过收盘的 15%），收盘回到下沿上方 2% 以内、没跌破。`,
        conditions: {
          range: t`区间高度 ÷ 收盘（%）不超过`,
          near: t`收盘 ≤ 下沿 ×（1 + 贴近）`,
          hold: t`收盘 ≥ 下沿（没跌破）`,
        },
        params: { rangeMax: t`区间高度上限`, nearPct: t`贴近下沿` },
      }
    default:
      return { name: id, basis: '', conditions: {}, params: {} }
  }
}
