// SPDX-License-Identifier: AGPL-3.0-only
import { computeStudy, studyDef, type Bar, type StudyInputs } from '@katanaview/chart'

// 综合技术评级（复盘吧 Z69、TSP K01，#2665）：K 线 → 每项指标的读数、判定（+1 偏多 / 0 中性 / −1 偏空）、对综合分的贡献，组分与综合分。
// 口径照 TradingView 帮助中心「Technical Ratings」（https://in.tradingview.com/support/solutions/43000614331 ，2026-12-05 读）：
// 均线组 15 项、震荡组 11 项，每项 +1 / 0 / −1，组内平均，综合 = 两组平均，−1 到 +1。
// TradingView 自己的开源脚本「Technical Ratings」（tradingview.com/script/Jdw7wW2g，MPL-2.0）源码页 2026-12-05 读不到正文，
// 只读到它的说明：组内用 array.avg（数据不够的项是 na，不计入平均），两组默认各占一半。帮助中心没写、要看脚本才知道的细节标「待核对」。
// 各项指标不在这里重写，全部用图表包已有的实现（computeStudy）；这里只做判定与合成。
// 这是技术指标的机械读数，不是买卖建议：界面上用「偏多 / 偏空」，不用「买 / 卖」（#2665 替用户定）。

export type RatingGroupKey = 'ma' | 'osc'
export type Verdict = -1 | 0 | 1

/** 判定规则的种类：界面按它写悬停里的规则说明（文案在适配层，这里不带语言）。 */
export type RuleKind =
  | 'ma'
  | 'ichimoku'
  | 'rsi'
  | 'stoch'
  | 'cci'
  | 'adx'
  | 'ao'
  | 'momentum'
  | 'macd'
  | 'stochRsi'
  | 'williamsR'
  | 'bbp'
  | 'uo'

export type RatingItem = {
  key: string
  group: RatingGroupKey
  /** 指标名带参数（「SMA (10)」），照 TradingView 技术页的写法，不翻译。 */
  name: string
  rule: RuleKind
  /** 当前读数（均线是均线值，Ichimoku 是基准线，Bull Bear Power 是多头力量 + 空头力量）；数据不够是 null。 */
  value: number | null
  /** 数据不够是 null：不计入平均。 */
  verdict: Verdict | null
  /** 对综合分的贡献 = 判定 ÷ 组内参与项数 ÷ 参与组数；所有项加起来就是综合分。数据不够是 null。 */
  contribution: number | null
  /** 这一项至少要几根 K 线。 */
  need: number
}

export type GroupScore = {
  /** −1 到 +1；一项都没参与是 null。 */
  score: number | null
  buy: number
  neutral: number
  sell: number
  /** 参与了几项（数据够的）。 */
  used: number
  /** 这一组一共几项。 */
  total: number
}

export type TechnicalRatingResult = {
  all: GroupScore
  ma: GroupScore
  osc: GroupScore
  items: RatingItem[]
  /** 算的时候用了几根 K 线。 */
  bars: number
}

/**
 * 五档的界：强偏空 < −0.5 ≤ 偏空 < −0.1 ≤ 中性 ≤ 0.1 < 偏多 ≤ 0.5 < 强偏多。
 * 依据：TradingView 帮助中心「Technical Ratings」的 Strong Sell / Sell / Neutral / Buy / Strong Buy 分界（2026-12-05 读）。
 */
export const ZONE_BOUNDS = { strong: 0.5, weak: 0.1 } as const

/** 分数落在哪一档：0 强偏空、1 偏空、2 中性、3 偏多、4 强偏多。 */
export function ratingZone(score: number): 0 | 1 | 2 | 3 | 4 {
  if (score < -ZONE_BOUNDS.strong) return 0
  if (score < -ZONE_BOUNDS.weak) return 1
  if (score <= ZONE_BOUNDS.weak) return 2
  if (score <= ZONE_BOUNDS.strong) return 3
  return 4
}

/** 依据：TradingView 帮助中心「Technical Ratings」均线组的周期（SMA、EMA 各 10、20、30、50、100、200）。 */
export const MA_LENGTHS = [10, 20, 30, 50, 100, 200] as const

/**
 * 各项的参数。依据：TradingView 帮助中心「Technical Ratings」每项后面括号里的参数（2026-12-05 读）：
 * Hull MA (9)、VWMA (20)、Ichimoku Cloud (9, 26, 52)（位移 26：一目均衡表的标准值，帮助中心没写，同 TradingView 内置 Ichimoku 的默认，图表包 ichimoku 也是 26）、RSI (14)、Stochastic (14, 3, 3)、CCI (20)、ADX (14, 14)、Momentum (10)、
 * MACD (12, 26, 9)、Stochastic RSI (3, 3, 14, 14)、Williams %R (14)、Bull Bear Power (13)、Ultimate Oscillator (7, 14, 28)。
 * AO 没有参数（5 与 34 的中价 SMA 差，图表包 awesome-oscillator 的写法）。
 */
export const PARAMS = {
  hma: 9,
  vwma: 20,
  ichimoku: { conversion: 9, base: 26, spanB: 52, displacement: 26 },
  rsi: 14,
  stoch: { k: 14, smooth: 3, d: 3 },
  cci: 20,
  adx: { length: 14, smoothing: 14 },
  momentum: 10,
  macd: { fast: 12, slow: 26, signal: 9 },
  stochRsi: { smoothK: 3, smoothD: 3, lengthRSI: 14, lengthStoch: 14 },
  williamsR: 14,
  bbp: 13,
  uo: { length1: 7, length2: 14, length3: 28 },
} as const

/**
 * 超买超卖与强弱的线。依据：TradingView 帮助中心「Technical Ratings」各项的判定规则（2026-12-05 读）：
 * RSI 30 / 70，Stochastic 与 Stochastic RSI 20 / 80，CCI −100 / 100，ADX 20，Williams %R −80 / −20，Ultimate Oscillator 30 / 70。
 */
export const LEVELS = {
  rsi: { low: 30, high: 70 },
  stoch: { low: 20, high: 80 },
  cci: { low: -100, high: 100 },
  adx: 20,
  williamsR: { low: -80, high: -20 },
  uo: { low: 30, high: 70 },
} as const

/**
 * Stochastic RSI 与 Bull Bear Power 要的「上升 / 下降趋势」：帮助中心没写怎么判（2026-12-05 读）。
 * 待核对（TradingView 脚本源码读不到）：取收盘价在 SMA 50 之上为上升、之下为下降，SMA 50 是均线组里的中期线。
 */
export const TREND_LENGTH = 50

/** Ichimoku 要几根：先行 B 要 52 根算出第一个值，再往前位移 25 根才落到当前这根上。依据：推导（52 + 26 − 1）。 */
const ICHIMOKU_NEED = PARAMS.ichimoku.spanB + PARAMS.ichimoku.displacement - 1

/** 计算一次要的 K 线根数。依据：推导：SMA 200 要 200 根；EMA 200 以首值起算，再往前多取 400 根让首值的权重降到 (1 − 2/201)^400 ≈ 0.02% 以下。 */
export const RATING_BARS = 600

type Series = readonly (number | null)[]
type Plots = Record<string, Series>

function study(id: string, bars: readonly Bar[], inputs: StudyInputs): Plots {
  const def = studyDef(id)
  if (!def) return {}
  return Object.fromEntries(computeStudy(def, bars, inputs).plots.map((plot) => [plot.key, plot.values]))
}

/** 倒数第 back 根的值（0 是最新一根）；没有或不是有限数是 null。 */
function at(series: Series | undefined, back = 0): number | null {
  const value = series?.[series.length - 1 - back]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const verdictOf = (buy: boolean, sell: boolean): Verdict => (buy ? 1 : sell ? -1 : 0)

type Draft = Omit<RatingItem, 'contribution'>

function item(
  key: string,
  group: RatingGroupKey,
  name: string,
  rule: RuleKind,
  need: number,
  count: number,
  read: () => { value: number | null; verdict: Verdict } | null,
): Draft {
  const result = count >= need ? read() : null
  return { key, group, name, rule, need, value: result?.value ?? null, verdict: result ? result.verdict : null }
}

/**
 * 每项的判定规则，照 TradingView 帮助中心「Technical Ratings」（2026-12-05 读）；只吃读数，单测逐条对规则。
 * up / down 是待核对的趋势过滤（见 TREND_LENGTH）。
 */
export const RULES = {
  /** 均线在价下偏多、在价上偏空、相等中性。 */
  ma: (ma: number, close: number): Verdict => verdictOf(ma < close, ma > close),
  /** 先行 A > 先行 B、基准线 > 先行 A、转换线 > 基准线、价 > 转换线为偏多，全反过来偏空。 */
  ichimoku: (o: { conv: number; base: number; a: number; b: number; close: number }): Verdict =>
    verdictOf(
      o.a > o.b && o.base > o.a && o.conv > o.base && o.close > o.conv,
      o.a < o.b && o.base < o.a && o.conv < o.base && o.close < o.conv,
    ),
  /** 低于 30 且回升偏多，高于 70 且回落偏空。 */
  rsi: (now: number, prev: number): Verdict =>
    verdictOf(now < LEVELS.rsi.low && now > prev, now > LEVELS.rsi.high && now < prev),
  /** %K、%D 都低于 20 且 %K > %D 偏多，都高于 80 且 %K < %D 偏空。 */
  stoch: (k: number, d: number): Verdict =>
    verdictOf(
      k < LEVELS.stoch.low && d < LEVELS.stoch.low && k > d,
      k > LEVELS.stoch.high && d > LEVELS.stoch.high && k < d,
    ),
  /** 低于 −100 且回升偏多，高于 100 且回落偏空。 */
  cci: (now: number, prev: number): Verdict =>
    verdictOf(now < LEVELS.cci.low && now > prev, now > LEVELS.cci.high && now < prev),
  /** +DI > −DI、ADX > 20 且在升偏多；+DI < −DI、ADX > 20 且在降偏空。 */
  adx: (o: { adx: number; prev: number; plus: number; minus: number }): Verdict =>
    verdictOf(
      o.plus > o.minus && o.adx > LEVELS.adx && o.adx > o.prev,
      o.plus < o.minus && o.adx > LEVELS.adx && o.adx < o.prev,
    ),
  /** 上穿 0，或连着两根在 0 之上并拐头向上（碟形）偏多；反过来偏空。 */
  ao: (now: number, prev: number, prev2: number): Verdict =>
    verdictOf(
      (prev <= 0 && now > 0) || (now > 0 && prev > 0 && prev2 > prev && now > prev),
      (prev >= 0 && now < 0) || (now < 0 && prev < 0 && prev2 < prev && now < prev),
    ),
  /** 比上一根高偏多、低偏空。 */
  momentum: (now: number, prev: number): Verdict => verdictOf(now > prev, now < prev),
  /** MACD 线在信号线之上偏多、之下偏空。 */
  macd: (macd: number, signal: number): Verdict => verdictOf(macd > signal, macd < signal),
  /** 下降趋势里 K、D 都低于 20 且 K > D 偏多；上升趋势里都高于 80 且 K < D 偏空。 */
  stochRsi: (o: { k: number; d: number; up: boolean; down: boolean }): Verdict =>
    verdictOf(
      o.down && o.k < LEVELS.stoch.low && o.d < LEVELS.stoch.low && o.k > o.d,
      o.up && o.k > LEVELS.stoch.high && o.d > LEVELS.stoch.high && o.k < o.d,
    ),
  /** 低于 −80 且回升偏多，高于 −20 且回落偏空。 */
  williamsR: (now: number, prev: number): Verdict =>
    verdictOf(now < LEVELS.williamsR.low && now > prev, now > LEVELS.williamsR.high && now < prev),
  /** 上升趋势里空头力量 < 0 且回升偏多；下降趋势里多头力量 > 0 且回落偏空。 */
  bbp: (o: { bull: number; bullPrev: number; bear: number; bearPrev: number; up: boolean; down: boolean }): Verdict =>
    verdictOf(o.up && o.bear < 0 && o.bear > o.bearPrev, o.down && o.bull > 0 && o.bull < o.bullPrev),
  /** 高于 70 偏多，低于 30 偏空。 */
  uo: (value: number): Verdict => verdictOf(value > LEVELS.uo.high, value < LEVELS.uo.low),
} as const satisfies Record<RuleKind, (...args: never[]) => Verdict>

const maVerdict = RULES.ma

function score(items: readonly Draft[]): GroupScore {
  const used = items.filter((one) => one.verdict !== null)
  const count = (v: Verdict) => used.filter((one) => one.verdict === v).length
  const sum = used.reduce((total, one) => total + one.verdict!, 0)
  return {
    score: used.length > 0 ? sum / used.length : null,
    buy: count(1),
    neutral: count(0),
    sell: count(-1),
    used: used.length,
    total: items.length,
  }
}

export function technicalRating(bars: readonly Bar[]): TechnicalRatingResult {
  const count = bars.length
  const close = bars.map((bar) => bar.close)
  const last = at(close)
  const trendMa = at(study('sma', bars, { length: TREND_LENGTH }).sma)
  // 待核对的趋势过滤，见 TREND_LENGTH。
  const up = last !== null && trendMa !== null && last > trendMa
  const down = last !== null && trendMa !== null && last < trendMa

  const maItem = (kind: 'sma' | 'ema', length: number): Draft =>
    item(`${kind}${length}`, 'ma', `${kind.toUpperCase()} (${length})`, 'ma', length, count, () => {
      const value = at(study(kind, bars, { length })[kind])
      return value === null || last === null ? null : { value, verdict: maVerdict(value, last) }
    })

  const drafts: Draft[] = [
    ...MA_LENGTHS.map((length) => maItem('sma', length)),
    ...MA_LENGTHS.map((length) => maItem('ema', length)),
    item(
      'ichimoku',
      'ma',
      `Ichimoku (${PARAMS.ichimoku.conversion}, ${PARAMS.ichimoku.base}, ${PARAMS.ichimoku.spanB})`,
      'ichimoku',
      ICHIMOKU_NEED,
      count,
      () => {
        // 当前这根 K 线上的云是 displacement − 1 根之前算出的先行 A / B（图表包 ichimoku 的 spanA / spanB 是当根算出的值，画的时候往右移 offset）。
        // 不能拿当根算出的先行 A 比：它就是 (转换线 + 基准线) / 2，「基准线 > 先行 A」与「转换线 > 基准线」同根时互斥，Ichimoku 会恒为中性（#2667 Codex 审查，实测 300 条随机序列全是 0）。
        const plots = study('ichimoku', bars, { ...PARAMS.ichimoku, displacement: PARAMS.ichimoku.displacement })
        const shift = PARAMS.ichimoku.displacement - 1
        const [conv, base] = [at(plots.conversion), at(plots.base)]
        const [a, b] = [at(plots.spanA, shift), at(plots.spanB, shift)]
        if (conv === null || base === null || a === null || b === null || last === null) return null
        return {
          value: base,
          verdict: RULES.ichimoku({ conv, base, a, b, close: last }),
        }
      },
    ),
    item('hma', 'ma', `Hull MA (${PARAMS.hma})`, 'ma', PARAMS.hma, count, () => {
      const value = at(study('hma', bars, { length: PARAMS.hma }).plot0)
      return value === null || last === null ? null : { value, verdict: maVerdict(value, last) }
    }),
    item('vwma', 'ma', `VWMA (${PARAMS.vwma})`, 'ma', PARAMS.vwma, count, () => {
      const value = at(study('vwma', bars, { length: PARAMS.vwma }).plot0)
      return value === null || last === null ? null : { value, verdict: maVerdict(value, last) }
    }),

    item('rsi', 'osc', `RSI (${PARAMS.rsi})`, 'rsi', PARAMS.rsi + 1, count, () => {
      const series = study('rsi', bars, { length: PARAMS.rsi }).rsi
      const [now, prev] = [at(series), at(series, 1)]
      if (now === null || prev === null) return null
      return { value: now, verdict: RULES.rsi(now, prev) }
    }),
    item(
      'stoch',
      'osc',
      `Stoch (${PARAMS.stoch.k}, ${PARAMS.stoch.smooth}, ${PARAMS.stoch.d})`,
      'stoch',
      PARAMS.stoch.k + PARAMS.stoch.smooth + PARAMS.stoch.d - 2,
      count,
      () => {
        const plots = study('stochastic', bars, PARAMS.stoch)
        const [k, d] = [at(plots.k), at(plots.d)]
        if (k === null || d === null) return null
        return { value: k, verdict: RULES.stoch(k, d) }
      },
    ),
    item('cci', 'osc', `CCI (${PARAMS.cci})`, 'cci', PARAMS.cci + 1, count, () => {
      const series = study('cci', bars, { length: PARAMS.cci }).cci
      const [now, prev] = [at(series), at(series, 1)]
      if (now === null || prev === null) return null
      return { value: now, verdict: RULES.cci(now, prev) }
    }),
    item('adx', 'osc', `ADX (${PARAMS.adx.length})`, 'adx', PARAMS.adx.length + PARAMS.adx.smoothing, count, () => {
      const plots = study('adx', bars, PARAMS.adx)
      const [adx, prev, plus, minus] = [at(plots.adx), at(plots.adx, 1), at(plots.plus), at(plots.minus)]
      if (adx === null || prev === null || plus === null || minus === null) return null
      return { value: adx, verdict: RULES.adx({ adx, prev, plus, minus }) }
    }),
    item('ao', 'osc', 'AO', 'ao', 36, count, () => {
      // 34 根算出第一个值，再要前两根判拐头。
      const series = study('awesome-oscillator', bars, {}).plot0
      const [now, prev, prev2] = [at(series), at(series, 1), at(series, 2)]
      if (now === null || prev === null || prev2 === null) return null
      return { value: now, verdict: RULES.ao(now, prev, prev2) }
    }),
    item('momentum', 'osc', `Momentum (${PARAMS.momentum})`, 'momentum', PARAMS.momentum + 2, count, () => {
      const series = study('momentum', bars, { length: PARAMS.momentum }).plot0
      const [now, prev] = [at(series), at(series, 1)]
      if (now === null || prev === null) return null
      return { value: now, verdict: RULES.momentum(now, prev) }
    }),
    item(
      'macd',
      'osc',
      `MACD (${PARAMS.macd.fast}, ${PARAMS.macd.slow}, ${PARAMS.macd.signal})`,
      'macd',
      PARAMS.macd.slow + PARAMS.macd.signal - 1,
      count,
      () => {
        // 根数：慢线 26 根后才有 MACD，信号线再要 9 根（TradingView ta.ema 以 SMA 起算时的预热）。
        const plots = study('macd', bars, PARAMS.macd)
        const [macd, signal] = [at(plots.macd), at(plots.signal)]
        if (macd === null || signal === null) return null
        return { value: macd, verdict: RULES.macd(macd, signal) }
      },
    ),
    item(
      'stochRsi',
      'osc',
      `Stoch RSI (${PARAMS.stochRsi.smoothK}, ${PARAMS.stochRsi.smoothD}, ${PARAMS.stochRsi.lengthRSI}, ${PARAMS.stochRsi.lengthStoch})`,
      'stochRsi',
      Math.max(
        TREND_LENGTH,
        PARAMS.stochRsi.lengthRSI + PARAMS.stochRsi.lengthStoch + PARAMS.stochRsi.smoothK + PARAMS.stochRsi.smoothD,
      ),
      count,
      () => {
        const plots = study('stoch-rsi', bars, PARAMS.stochRsi)
        const [k, d] = [at(plots.plot0), at(plots.plot1)]
        if (k === null || d === null) return null
        return { value: k, verdict: RULES.stochRsi({ k, d, up, down }) }
      },
    ),
    item('williamsR', 'osc', `Williams %R (${PARAMS.williamsR})`, 'williamsR', PARAMS.williamsR + 1, count, () => {
      const series = study('williams-r', bars, { length: PARAMS.williamsR }).plot0
      const [now, prev] = [at(series), at(series, 1)]
      if (now === null || prev === null) return null
      return { value: now, verdict: RULES.williamsR(now, prev) }
    }),
    item('bbp', 'osc', `Bull Bear Power (${PARAMS.bbp})`, 'bbp', Math.max(TREND_LENGTH, PARAMS.bbp + 1), count, () => {
      // 多头力量 = 高 − EMA 13，空头力量 = 低 − EMA 13（Elder 的写法，图表包 bull-bear-power 画的是两者之和）。
      const ema = study('ema', bars, { length: PARAMS.bbp }).ema
      const [e, e1] = [at(ema), at(ema, 1)]
      if (e === null || e1 === null) return null
      const [bar, prevBar] = [bars[count - 1]!, bars[count - 2]!]
      const bull = bar.high - e
      const bear = bar.low - e
      return {
        value: bull + bear,
        verdict: RULES.bbp({ bull, bullPrev: prevBar.high - e1, bear, bearPrev: prevBar.low - e1, up, down }),
      }
    }),
    item(
      'uo',
      'osc',
      `UO (${PARAMS.uo.length1}, ${PARAMS.uo.length2}, ${PARAMS.uo.length3})`,
      'uo',
      PARAMS.uo.length3 + 1,
      count,
      () => {
        const value = at(study('ultimate-osc', bars, PARAMS.uo).plot0)
        if (value === null) return null
        return { value, verdict: RULES.uo(value) }
      },
    ),
  ]

  const ma = score(drafts.filter((one) => one.group === 'ma'))
  const osc = score(drafts.filter((one) => one.group === 'osc'))
  // 综合 = 参与了的组的平均（两组各占一半；一组一项都没参与时只用另一组，照脚本 array.avg 跳过 na 的做法）。
  const groups = [ma, osc].filter((group) => group.score !== null)
  const allScore = groups.length > 0 ? groups.reduce((total, group) => total + group.score!, 0) / groups.length : null
  const items: RatingItem[] = drafts.map((one) => {
    const group = one.group === 'ma' ? ma : osc
    return {
      ...one,
      contribution: one.verdict === null ? null : one.verdict / group.used / groups.length,
    }
  })
  return {
    all: {
      score: allScore,
      buy: ma.buy + osc.buy,
      neutral: ma.neutral + osc.neutral,
      sell: ma.sell + osc.sell,
      used: ma.used + osc.used,
      total: ma.total + osc.total,
    },
    ma,
    osc,
    items,
    bars: count,
  }
}

/** 给分析组件的一行（平台函数 technicalRating 的返回）：三组的分数与个数平铺成列，每一项的明细放在 items 列。 */
export type RatingRow = {
  /** score、sell、neutral、buy、used、total，以及加 ma / osc 前缀的同名列（maScore、oscBuy…）。 */
  [column: string]: number | null | RatingItem[]
  bars: number
  items: RatingItem[]
}

const columns = (prefix: '' | 'ma' | 'osc', group: GroupScore) => {
  const name = (key: string) => (prefix ? `${prefix}${key[0]!.toUpperCase()}${key.slice(1)}` : key)
  return Object.fromEntries(
    (['score', 'sell', 'neutral', 'buy', 'used', 'total'] as const).map((key) => [name(key), group[key]]),
  )
}

export function ratingRow(result: TechnicalRatingResult): RatingRow {
  return {
    ...columns('', result.all),
    ...columns('ma', result.ma),
    ...columns('osc', result.osc),
    bars: result.bars,
    items: result.items,
  }
}
