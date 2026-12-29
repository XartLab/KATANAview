// SPDX-License-Identifier: AGPL-3.0-only

// A 股选股公式库（#2733，复盘吧 Z94「公式库」、tick-stock-panel S03 / S09）：第一批 18 条公式，只用日线开高低收、量、交易所昨收与涨跌停价。
// 纯函数：输入一只票按日排好的日 K，输出每条公式命中没有、每个条件的实际值与阈值（界面的「为什么命中」）。本机服务（packages/service 的 ashare）
// 与模拟源跑同一份；金样例由 scripts/vectors/cn_formulas.py 独立算出（cn-formulas.vectors.json）。
//
// 口径（PIT 与复权）：
// - 价格按交易所昨收「后复权」：第一根是 1，往后每根的系数 = 前一根的系数 × 前一根收盘 ÷ 今天的昨收（没有除权时昨收就是前一根收盘，系数不变）。
//   系数只看到这一根为止的数，所以每个指标在第 i 根的值只依赖 ≤ i 的日线：算到最后一根再取第 i 根，跟截断到第 i 根再算逐位相同（回放 PIT）。
//   量按同一个系数反向换算（10 送 10 之后的量除以 2），量比不会在除权日被当成放量。界面上的价格类读数换回「当天」的口径（除以当天的系数），跟当天的行情对得上。
// - 涨停：不复权收盘 ≥ 涨停价 − 半分钱（存档里是浮点，同 day-bars-calc.ts 的 limitStates）；涨跌停价由调用方按规则表给（rules.ts 的 rulesFor 与 limitPrices）。
// - 从最后一个「不设涨跌幅」（新股上市初期，涨停价是 null）或数据不对的日子之后才算：上市头几天的暴涨不进均线与量比（同历史牛股不算这几天的窗口）。
// - 指标的写法照 tick-stock-panel（MIT，backend/app/indicators/pipeline.py@2fcd397，2026-12-06 读）：均线是简单平均；EMA 是 α = 2 / (n + 1)、
//   以第一根为起点的递推（polars ewm_mean adjust=False）；RSI 是 Wilder 平滑（α = 1 / n）；KDJ 的 RSV 用 9 日最高最低、K 与 D 是 α = 1/3 的递推，
//   9 日最高 = 最低那天 RSV 空着、K 与 D 照上一根；量比 = 今天的量 ÷ 前 5 日（不含今天）的均量；BOLL 是 20 日均线 ± 2 倍样本标准差（ddof = 1）。
//   代码是我们照口径自己写的，没有搬它的代码。
// - 提交号：2026-12-06 读的是 51f0929；2026-12-22 对它的 2fcd397 逐条复核了所引种子（strategy/seeds/*.py 的 compute_signals、默认阈值、
//   required_warmup_bars）与 pipeline.py 的 high_60d（收盘的 60 日滚动最高）、vol_ratio_5d（分母 volume.shift(1).rolling_mean(5)）、RSI，口径没变，
//   注释里的出处改记 2fcd397。它新加了盘中量比按已交易分钟折算全天（pipeline.py 的 240 / elapsed），我们这里只算收盘后的日线存档，用不上。
// - 参数的声明（默认、范围、步长各一份，界面照它出数字框）跟 QuantDinger（Apache-2.0，library/indicators/*.py@3a8289f 的
//   「@param 名 类型 默认 说明 range=min:max:step」）是同一个思路；只看了思路，没有搬代码。
// - 条件凑不齐数（日线不够这条公式要的根数）时整条公式是 null（判不了），不当成没命中；够了但找不到（近 10 日没有涨停）是没命中。

export type CnFormulaBar = {
  /** 交易日 YYYY-MM-DD。 */
  date: string
  /** 不复权的开高低收（元）。 */
  open: number
  high: number
  low: number
  close: number
  /** 交易所口径的昨收（除权除息后的参考价）。 */
  prevClose: number
  /** 成交量（股）。 */
  volume: number
  /** 当天的涨停价、跌停价；不设涨跌幅（新股上市初期）是 null。 */
  limitUp: number | null
  limitDown: number | null
}

export type CnFormulaGroup = 'trend' | 'swing' | 'range'
export type CnFormulaOp = '>' | '>=' | '<' | '<='
/** 条件读数的种类：price 是价格类（界面换回当天的口径），volume 是量类，其余（百分比、比值、天数、指标值）不换算。 */
export type CnFormulaKind = 'price' | 'volume' | 'value'

/** 一个可调的阈值：默认值、界面上能调的范围与步长。依据写在各公式的注释里。 */
export type CnFormulaParam = { key: string; default: number; min: number; max: number; step: number }

export type CnFormulaCondition = {
  /** 条件编号（界面按它写文字）。 */
  id: string
  /** 实际值；没有（找不到、凑不齐）是 null。 */
  left: number | null
  op: CnFormulaOp
  /** 比的对象：阈值或另一个读数（如 DEA、MA20）。 */
  right: number | null
  /** 过没过；凑不齐数是 null。 */
  pass: boolean | null
  /** 右边来自哪个可调阈值（有的话）。 */
  param?: string
}

export type CnFormulaResult = { id: string; hit: boolean | null; conditions: CnFormulaCondition[] }
/** 本机改过的阈值：公式编号 → 阈值名 → 值。没写的用默认。 */
export type CnFormulaSettings = Readonly<Record<string, Readonly<Record<string, number>> | undefined>>

/** 半分钱：涨停价四舍五入到分，存档里的收盘是浮点。同 day-bars-calc.ts。 */
const HALF_TICK = 0.005
/** 读数取 4 位小数（界面最多写 2 位；4 位够分开真不同、又让 TS 与 Python 的浮点尾数不影响比对）。 */
const DIGITS = 1e4
/** RSI 分母为 0 时的替代。出处：tick-stock-panel pipeline.py@2fcd397 的 RSI（avg_loss == 0 时换成 1e-12）。 */
const RSI_EPSILON = 1e-12

/** 列式的一只票：已经去掉不能算的头部，下标 0 是第一根能算的。价格是后复权的。 */
type Series = {
  n: number
  open: Float64Array
  high: Float64Array
  low: Float64Array
  close: Float64Array
  volume: Float64Array
  /** 不复权收盘、涨停价（判涨停用）。 */
  rawClose: Float64Array
  limitUp: Float64Array
  /** 后复权系数。 */
  factor: Float64Array
  /** 当天涨跌幅（%）= 不复权收盘 ÷ 昨收 − 1。 */
  change: Float64Array
}

type Indicators = {
  ema12: Float64Array
  ema26: Float64Array
  dif: Float64Array
  dea: Float64Array
  rsi14: Float64Array
  k: Float64Array
  d: Float64Array
  obv: Float64Array
}

const sum = (values: Float64Array, from: number, to: number) => {
  let total = 0
  for (let at = from; at <= to; at++) total += values[at]
  return total
}
const maxOf = (values: Float64Array, from: number, to: number) => {
  let best = -Infinity
  for (let at = from; at <= to; at++) if (values[at] > best) best = values[at]
  return best
}
const minOf = (values: Float64Array, from: number, to: number) => {
  let best = Infinity
  for (let at = from; at <= to; at++) if (values[at] < best) best = values[at]
  return best
}
/** 第 i 根的 n 日简单均线；不够 n 根是 NaN。 */
const sma = (values: Float64Array, i: number, n: number) => (i - n + 1 < 0 ? Number.NaN : sum(values, i - n + 1, i) / n)
/** 第 i 根的 n 日样本标准差（ddof = 1）。 */
function std(values: Float64Array, i: number, n: number): number {
  if (i - n + 1 < 0) return Number.NaN
  const mean = sum(values, i - n + 1, i) / n
  let total = 0
  for (let at = i - n + 1; at <= i; at++) total += (values[at] - mean) * (values[at] - mean)
  return Math.sqrt(total / (n - 1))
}
/** 量比：今天的量 ÷ 前 5 日（不含今天）的均量；前面不够 5 根或均量是 0 时 NaN。 */
function volumeRatio(s: Series, i: number): number {
  if (i < 5) return Number.NaN
  const base = sum(s.volume, i - 5, i - 1) / 5
  return base > 0 ? s.volume[i] / base : Number.NaN
}
/** 以第一根为起点的 EMA 递推：y0 = x0，yt = (1 − α)·y(t−1) + α·xt。 */
function ewm(values: Float64Array, alpha: number): Float64Array {
  const out = new Float64Array(values.length)
  for (let at = 0; at < values.length; at++)
    out[at] = at === 0 ? values[0] : (1 - alpha) * out[at - 1] + alpha * values[at]
  return out
}

function indicators(s: Series): Indicators {
  const ema12 = ewm(s.close, 2 / 13)
  const ema26 = ewm(s.close, 2 / 27)
  const dif = new Float64Array(s.n)
  for (let at = 0; at < s.n; at++) dif[at] = ema12[at] - ema26[at]
  const dea = ewm(dif, 2 / 10)
  // RSI：第一根没有前一根，涨跌都记 0（同 TSP：diff 为空时 otherwise(0.0)）。
  const gain = new Float64Array(s.n)
  const loss = new Float64Array(s.n)
  for (let at = 1; at < s.n; at++) {
    const delta = s.close[at] - s.close[at - 1]
    gain[at] = delta > 0 ? delta : 0
    loss[at] = delta < 0 ? -delta : 0
  }
  const avgGain = ewm(gain, 1 / 14)
  const avgLoss = ewm(loss, 1 / 14)
  const rsi14 = new Float64Array(s.n)
  for (let at = 0; at < s.n; at++)
    rsi14[at] = 100 - 100 / (1 + avgGain[at] / (avgLoss[at] === 0 ? RSI_EPSILON : avgLoss[at]))
  // KDJ（9, 3, 3）：前 8 根没有 RSV，K、D 从第一个 RSV 起递推；9 日最高 = 最低（一字、停牌复牌）那天 RSV 空着，K、D 照上一根。
  const k = new Float64Array(s.n).fill(Number.NaN)
  const d = new Float64Array(s.n).fill(Number.NaN)
  for (let at = 8; at < s.n; at++) {
    const low = minOf(s.low, at - 8, at)
    const range = maxOf(s.high, at - 8, at) - low
    const before = at > 0 ? k[at - 1] : Number.NaN
    if (!(range > 0)) {
      k[at] = before
      d[at] = at > 0 ? d[at - 1] : Number.NaN
      continue
    }
    const rsv = (100 * (s.close[at] - low)) / range
    k[at] = Number.isNaN(before) ? rsv : (1 - 1 / 3) * before + (1 / 3) * rsv
    d[at] = Number.isNaN(d[at - 1]) ? k[at] : (1 - 1 / 3) * d[at - 1] + (1 / 3) * k[at]
  }
  // OBV：第一根是 0，收涨加当天的量、收跌减、平的不变（量是按系数换算过的）。
  const obv = new Float64Array(s.n)
  for (let at = 1; at < s.n; at++)
    obv[at] =
      obv[at - 1] + (s.close[at] > s.close[at - 1] ? s.volume[at] : s.close[at] < s.close[at - 1] ? -s.volume[at] : 0)
  return { ema12, ema26, dif, dea, rsi14, k, d, obv }
}

const isLimitUp = (s: Series, i: number) => i >= 0 && s.rawClose[i] >= s.limitUp[i] - HALF_TICK

/** 第 i 根以前（不含 i、最多往回 back 根）最近一次涨停的下标；没有是 −1。 */
function lastLimitUp(s: Series, i: number, back: number): number {
  for (let at = i - 1; at >= Math.max(0, i - back); at--) if (isLimitUp(s, at)) return at
  return -1
}

/** 一条公式在第 i 根上算出的条件（还没换算口径、没取整）。kind 决定界面口径。 */
type Raw = {
  id: string
  left: number
  op: CnFormulaOp
  right: number
  kind: CnFormulaKind
  param?: string
  /** 界面上写的右边（涨停判定比的是「涨停价 − 半分钱」，界面写涨停价本身）。 */
  shown?: number
}
type Ctx = { s: Series; x: Indicators; i: number; p: Readonly<Record<string, number>> }

export type CnFormulaDefinition = {
  id: string
  group: CnFormulaGroup
  params: readonly CnFormulaParam[]
  /** 至少要几根日线才判（不够是 null）。 */
  warmup: number
  /** 条件编号，按显示次序（界面按它写文字、排「为什么命中」）。 */
  conditions: readonly string[]
  evaluate: (ctx: Ctx) => Raw[]
}

const param = (key: string, value: number, min: number, max: number, step: number): CnFormulaParam => ({
  key,
  default: value,
  min,
  max,
  step,
})
const raw = (id: string, left: number, op: CnFormulaOp, right: number, kind: CnFormulaKind, key?: string): Raw => ({
  id,
  left,
  op,
  right,
  kind,
  ...(key ? { param: key } : {}),
})
const NONE = Number.NaN
/** 第 j 根收没收在涨停价上：左边是不复权收盘，右边比「涨停价 − 半分钱」、界面写涨停价。 */
const limitCondition = (id: string, s: Series, j: number, op: '>=' | '<'): Raw => ({
  id,
  left: s.rawClose[j],
  op,
  right: s.limitUp[j] - HALF_TICK,
  kind: 'value',
  shown: s.limitUp[j],
})

/**
 * 第一批 18 条公式（#2733 实现决定 1）：趋势 9、波段 7、区间 2。每个阈值都写「依据:」——有 tick-stock-panel 同名策略种子的照它的默认值
 * （backend/app/strategy/seeds/<文件>@2fcd397），没有的是我们定的起始值（「配置」），在卡片设置里可以改，改了只影响本机。
 */
export const CN_FORMULAS: readonly CnFormulaDefinition[] = [
  // ---- 趋势 ----
  {
    // MA20 斜率带：20 日均线稳步向上、收盘站在均线上方又没离太远（复盘吧 Z94 有这个名字，口径没公开，我们定）。
    id: 'ma20-slope',
    group: 'trend',
    params: [
      // 依据: 配置——起始 1%：MA20 一周（5 个交易日）至少涨 1% 才算「向上」，比平走（±0.5% 的抖动）高一档。
      param('slopeMin', 1, 0, 10, 0.5),
      // 依据: 配置——起始 6%：一周涨 6% 以上是加速、不是「带」里的稳步上行，排除掉。
      param('slopeMax', 6, 1, 20, 0.5),
      // 依据: 配置——起始 5%：收盘离 MA20 超过 5% 算追高，不在斜率带里。
      param('bandMax', 5, 1, 20, 0.5),
    ],
    // MA20 要 20 根，再往回 5 根比斜率：25 根。
    warmup: 25,
    conditions: ['slope', 'slopeCap', 'above', 'band'],
    evaluate: ({ s, i, p }) => {
      const ma = sma(s.close, i, 20)
      const slope = (ma / sma(s.close, i - 5, 20) - 1) * 100
      const band = (s.close[i] / ma - 1) * 100
      return [
        raw('slope', slope, '>=', p.slopeMin, 'value', 'slopeMin'),
        raw('slopeCap', slope, '<=', p.slopeMax, 'value', 'slopeMax'),
        raw('above', s.close[i], '>=', ma, 'price'),
        raw('band', band, '<=', p.bandMax, 'value', 'bandMax'),
      ]
    },
  },
  {
    // MACD 金叉：出处 tick-stock-panel seeds/macd_golden.py@2fcd397（DIF 上穿 DEA 当天 + 量比）。
    id: 'macd-golden',
    group: 'trend',
    // 依据: 出处 TSP seeds/macd_golden.py@2fcd397 的 vol_ratio_min 默认 1.5。
    params: [param('volumeRatioMin', 1.5, 0.5, 5, 0.1)],
    // 依据: 出处 TSP seeds/macd_golden.py@2fcd397 的 required_warmup_bars 60（EMA 递推要收敛）。
    warmup: 60,
    conditions: ['cross', 'crossPrev', 'volume'],
    evaluate: ({ s, x, i, p }) => [
      raw('cross', x.dif[i], '>', x.dea[i], 'price'),
      raw('crossPrev', x.dif[i - 1], '<=', x.dea[i - 1], 'price'),
      raw('volume', volumeRatio(s, i), '>=', p.volumeRatioMin, 'value', 'volumeRatioMin'),
    ],
  },
  {
    // KDJ 低位金叉：K 上穿 D 当天，D 在低位（TSP 有 KDJ 指标、没有这条策略；口径我们定）。
    id: 'kdj-golden',
    group: 'trend',
    // 依据: 配置——起始 30：KDJ 的常规读法是 D 在 20 以下超卖、80 以上超买，20 太严（金叉往往发生在 20–30），取 30。
    params: [param('dMax', 30, 10, 50, 1)],
    // 依据: 配置——RSV 要 9 根，K、D 的递推再跑 20 根左右才不受起点影响，起始 30 根。
    warmup: 30,
    conditions: ['cross', 'crossPrev', 'low'],
    evaluate: ({ x, i, p }) => [
      raw('cross', x.k[i], '>', x.d[i], 'value'),
      raw('crossPrev', x.k[i - 1], '<=', x.d[i - 1], 'value'),
      raw('low', x.d[i], '<=', p.dMax, 'value', 'dMax'),
    ],
  },
  {
    // BOLL 收口：布林带收窄（带宽小、比 10 日前又窄了一截），收盘在中轨上方（TSP 只有布林突破 boll_breakout，收口我们定）。
    id: 'boll-squeeze',
    group: 'trend',
    params: [
      // 依据: 配置——起始 10%：A 股 20 日布林带宽（上轨 − 下轨）÷ 中轨 常见在 15%–30%，10% 以下算收紧。
      param('widthMax', 10, 3, 30, 0.5),
      // 依据: 配置——起始 0.8：带宽比 10 个交易日前缩到八成以下才算「在收口」，不是一直很窄。
      param('shrinkMax', 0.8, 0.3, 1, 0.05),
    ],
    // 带宽要 20 根，往回 10 根比：30 根。
    warmup: 30,
    conditions: ['width', 'shrink', 'mid'],
    evaluate: ({ s, i, p }) => {
      const width = (j: number) => ((4 * std(s.close, j, 20)) / sma(s.close, j, 20)) * 100
      const now = width(i)
      return [
        raw('width', now, '<=', p.widthMax, 'value', 'widthMax'),
        raw('shrink', now / width(i - 10), '<=', p.shrinkMax, 'value', 'shrinkMax'),
        raw('mid', s.close[i], '>=', sma(s.close, i, 20), 'price'),
      ]
    },
  },
  {
    // RSI 超卖回升：出处 TSP seeds/oversold_reversal.py@2fcd397（RSI14 < 30 + 涨幅 > 1% + 站上 MA5，原样）。
    id: 'rsi-rebound',
    group: 'trend',
    params: [
      // 依据: 出处 TSP seeds/oversold_reversal.py@2fcd397 的 rsi_max 默认 30。
      param('rsiMax', 30, 10, 50, 1),
      // 依据: 出处 TSP seeds/oversold_reversal.py@2fcd397 的 min_change 默认 1.0（%）。
      param('changeMin', 1, 0, 5, 0.5),
    ],
    // 依据: 出处 TSP seeds/oversold_reversal.py@2fcd397 的 required_warmup_bars 60。
    warmup: 60,
    conditions: ['rsi', 'change', 'ma5'],
    evaluate: ({ s, x, i, p }) => [
      raw('rsi', x.rsi14[i], '<', p.rsiMax, 'value', 'rsiMax'),
      raw('change', s.change[i], '>', p.changeMin, 'value', 'changeMin'),
      raw('ma5', s.close[i], '>', sma(s.close, i, 5), 'price'),
    ],
  },
  {
    // OBV 新高：能量潮创 60 日新高、当天收涨（TSP 没有 OBV 策略；窗口取它「60 日新高」信号 signal_seeds.py n_day_high@2fcd397 的 60 日）。
    id: 'obv-high',
    group: 'trend',
    params: [],
    // 60 日窗口：60 根。
    warmup: 60,
    conditions: ['obv', 'up'],
    evaluate: ({ s, x, i }) => [
      raw('obv', x.obv[i], '>=', maxOf(x.obv, i - 59, i - 1), 'volume'),
      raw('up', s.change[i], '>', 0, 'value'),
    ],
  },
  {
    // 60 日新高放量突破：出处 TSP seeds/breakout_new_high_60d.py@2fcd397（收盘 > 前 60 日最高收盘 + 涨幅 + 量比，原样）。
    id: 'breakout-60d',
    group: 'trend',
    params: [
      // 依据: 出处 TSP seeds/breakout_new_high_60d.py@2fcd397 的 min_change_pct 默认 2.0（%）。
      param('changeMin', 2, 0, 10, 0.5),
      // 依据: 出处 TSP seeds/breakout_new_high_60d.py@2fcd397 的 vol_ratio_min 默认 1.3。
      param('volumeRatioMin', 1.3, 0.5, 5, 0.1),
    ],
    // 依据: 出处 TSP seeds/breakout_new_high_60d.py@2fcd397 的 required_warmup_bars 70。
    warmup: 70,
    conditions: ['high', 'change', 'volume'],
    evaluate: ({ s, i, p }) => [
      raw('high', s.close[i], '>', maxOf(s.close, i - 60, i - 1), 'price'),
      raw('change', s.change[i], '>=', p.changeMin, 'value', 'changeMin'),
      raw('volume', volumeRatio(s, i), '>=', p.volumeRatioMin, 'value', 'volumeRatioMin'),
    ],
  },
  {
    // 海龟 20 日突破：收盘突破前 20 个交易日的最高价。依据: 出处——海龟交易法则的系统一入市规则「价格突破前 20 日最高价」
    // （Curtis Faith《Way of the Turtle》，2007，第 5 章；原版海龟规则 System 1 的 20-day breakout）；用收盘判，免得盘中刺破就算。
    id: 'turtle-20',
    group: 'trend',
    params: [],
    warmup: 21,
    conditions: ['high'],
    evaluate: ({ s, i }) => [raw('high', s.close[i], '>', maxOf(s.high, i - 20, i - 1), 'price')],
  },
  {
    // 量价齐升：出处 TSP seeds/volume_price_surge.py@2fcd397（收盘上穿 MA20 + 量比 + 收阳，原样）。
    id: 'volume-surge',
    group: 'trend',
    // 依据: 出处 TSP seeds/volume_price_surge.py@2fcd397 的 vol_ratio_min 默认 2.0。
    params: [param('volumeRatioMin', 2, 0.5, 10, 0.1)],
    // 依据: 出处 TSP seeds/volume_price_surge.py@2fcd397 的 required_warmup_bars 60。
    warmup: 60,
    conditions: ['cross', 'crossPrev', 'volume', 'bullish'],
    evaluate: ({ s, i, p }) => [
      raw('cross', s.close[i], '>', sma(s.close, i, 20), 'price'),
      raw('crossPrev', s.close[i - 1], '<=', sma(s.close, i - 1, 20), 'price'),
      raw('volume', volumeRatio(s, i), '>=', p.volumeRatioMin, 'value', 'volumeRatioMin'),
      raw('bullish', s.close[i], '>', s.open[i], 'price'),
    ],
  },
  // ---- 波段 ----
  {
    // 涨停回马枪：近几日有过涨停，之后回调没跌破涨停那天的开盘价，今天收阳（TSP 没有这条，口径我们定）。
    id: 'limit-pullback',
    group: 'swing',
    params: [
      // 依据: 配置——起始 10 个交易日：两周内的涨停才算「回马」，再早的走势已经换了。
      param('lookback', 10, 3, 30, 1),
      // 依据: 配置——起始 3：涨停后至少回调两根（涨停日与今天之间隔两根以上）才叫回马枪，隔一根是首阴反包。
      param('gapMin', 3, 2, 10, 1),
    ],
    // 依据: 配置——回看 10 日加几根余量，起始 15 根。
    warmup: 15,
    conditions: ['recent', 'gap', 'hold', 'bullish'],
    evaluate: ({ s, i, p }) => {
      const at = lastLimitUp(s, i, p.lookback)
      const days = at < 0 ? NONE : i - at
      return [
        raw('recent', days, '<=', p.lookback, 'value', 'lookback'),
        raw('gap', days, '>=', p.gapMin, 'value', 'gapMin'),
        raw('hold', at < 0 ? NONE : minOf(s.close, at + 1, i), '>=', at < 0 ? NONE : s.open[at], 'price'),
        raw('bullish', s.close[i], '>', s.open[i], 'price'),
      ]
    },
  },
  {
    // 缩量回踩：出处 TSP seeds/pullback_to_support.py@2fcd397（收盘在 MA20 ± 2% 里 + 量比 < 0.8 + 收盘 > MA60 + 20 日动量 > 0，原样）。
    id: 'shrink-pullback',
    group: 'swing',
    params: [
      // 依据: 出处 TSP seeds/pullback_to_support.py@2fcd397 的 ma_proximity 默认 0.02（这里写成 2%）。
      param('nearPct', 2, 0.5, 5, 0.5),
      // 依据: 出处 TSP seeds/pullback_to_support.py@2fcd397 的 vol_ratio_max 默认 0.8。
      param('volumeRatioMax', 0.8, 0.2, 1.5, 0.1),
    ],
    // 依据: 出处 TSP seeds/pullback_to_support.py@2fcd397 的 required_warmup_bars 60。
    warmup: 60,
    conditions: ['nearLow', 'nearHigh', 'volume', 'ma60', 'momentum'],
    evaluate: ({ s, i, p }) => {
      const ma20 = sma(s.close, i, 20)
      return [
        raw('nearLow', s.close[i], '>', ma20 * (1 - p.nearPct / 100), 'price', 'nearPct'),
        raw('nearHigh', s.close[i], '<', ma20 * (1 + p.nearPct / 100), 'price', 'nearPct'),
        raw('volume', volumeRatio(s, i), '<', p.volumeRatioMax, 'value', 'volumeRatioMax'),
        raw('ma60', s.close[i], '>', sma(s.close, i, 60), 'price'),
        raw('momentum', (s.close[i] / s.close[i - 20] - 1) * 100, '>', 0, 'value'),
      ]
    },
  },
  {
    // 首阴反包：前天涨停、昨天收阴（涨停后的第一根阴线）、今天收盘高过昨天开盘且收阳（TSP 没有这条，口径我们定）。
    id: 'first-negative',
    group: 'swing',
    params: [],
    warmup: 3,
    conditions: ['limit', 'negative', 'engulf', 'bullish'],
    evaluate: ({ s, i }) => [
      limitCondition('limit', s, i - 2, '>='),
      raw('negative', s.close[i - 1], '<', s.open[i - 1], 'price'),
      raw('engulf', s.close[i], '>', s.open[i - 1], 'price'),
      raw('bullish', s.close[i], '>', s.open[i], 'price'),
    ],
  },
  {
    // 低位首板：今天涨停、昨天没涨停，涨停前的收盘离 60 日最低收盘不远（TSP 没有这条，口径我们定）。
    id: 'low-first-board',
    group: 'swing',
    // 依据: 配置——起始 20%：昨收比前 60 个交易日的最低收盘高不到 20% 才算「低位」，一波拉升后的涨停不算。
    params: [param('lowMax', 20, 5, 60, 1)],
    // 前 60 日最低收盘加今天：61 根。
    warmup: 61,
    conditions: ['limit', 'first', 'low'],
    evaluate: ({ s, i, p }) => [
      limitCondition('limit', s, i, '>='),
      limitCondition('first', s, i - 1, '<'),
      raw('low', (s.close[i - 1] / minOf(s.close, i - 60, i - 1) - 1) * 100, '<=', p.lowMax, 'value', 'lowMax'),
    ],
  },
  {
    // 断板反包：出处 TSP seeds/broken_board_recovery.py@2fcd397 的表达式（今天涨停 + 量比 + 涨幅，原样）；它的说明写「连板 ≥ 2 后断板 1–2 天」，
    // 代码里没判，我们补上这两条（断板天数、断板前连板数），名副其实。
    id: 'broken-recovery',
    group: 'swing',
    params: [
      // 依据: 出处 TSP seeds/broken_board_recovery.py@2fcd397 的 vol_ratio_min 默认 1.5。
      param('volumeRatioMin', 1.5, 0.5, 5, 0.1),
      // 依据: 出处 TSP seeds/broken_board_recovery.py@2fcd397 的 change_pct_min 默认 0.03（这里写成 3%）。
      param('changeMin', 3, 1, 10, 0.5),
      // 依据: 出处 TSP seeds/broken_board_recovery.py@2fcd397 的说明「断板 1-2 天」：最多断 2 天。
      param('brokenMax', 2, 1, 5, 1),
      // 依据: 出处 TSP seeds/broken_board_recovery.py@2fcd397 的说明「连板≥2」。
      param('streakMin', 2, 1, 5, 1),
    ],
    // 依据: 出处 TSP seeds/broken_board_recovery.py@2fcd397 的 required_warmup_bars 60。
    warmup: 60,
    conditions: ['limit', 'volume', 'change', 'broken', 'brokenCap', 'streak'],
    evaluate: ({ s, i, p }) => {
      const at = lastLimitUp(s, i, p.brokenMax + 1)
      let streak = 0
      for (let j = at; j >= 0 && isLimitUp(s, j); j--) streak++
      const broken = at < 0 ? NONE : i - at - 1
      return [
        limitCondition('limit', s, i, '>='),
        raw('volume', volumeRatio(s, i), '>=', p.volumeRatioMin, 'value', 'volumeRatioMin'),
        raw('change', s.change[i], '>', p.changeMin, 'value', 'changeMin'),
        raw('broken', broken, '>=', 1, 'value'),
        raw('brokenCap', broken, '<=', p.brokenMax, 'value', 'brokenMax'),
        raw('streak', at < 0 ? NONE : streak, '>=', p.streakMin, 'value', 'streakMin'),
      ]
    },
  },
  {
    // 超跌反弹：出处 TSP seeds/oversold_bounce.py@2fcd397（RSI14 < 30 + 收阳 + 量比，原样）。
    id: 'oversold-bounce',
    group: 'swing',
    params: [
      // 依据: 出处 TSP seeds/oversold_bounce.py@2fcd397 的 rsi_max 默认 30。
      param('rsiMax', 30, 10, 50, 1),
      // 依据: 出处 TSP seeds/oversold_bounce.py@2fcd397 的 vol_ratio_min 默认 1.2。
      param('volumeRatioMin', 1.2, 0.5, 5, 0.1),
    ],
    // 依据: 出处 TSP seeds/oversold_bounce.py@2fcd397 的 required_warmup_bars 60。
    warmup: 60,
    conditions: ['rsi', 'bullish', 'volume'],
    evaluate: ({ s, x, i, p }) => [
      raw('rsi', x.rsi14[i], '<', p.rsiMax, 'value', 'rsiMax'),
      raw('bullish', s.close[i], '>', s.open[i], 'price'),
      raw('volume', volumeRatio(s, i), '>=', p.volumeRatioMin, 'value', 'volumeRatioMin'),
    ],
  },
  {
    // 涨停基因：出处 TSP seeds/active_limit_gene.py@2fcd397（近 60 日涨停次数 + 当天没大涨 + 缩量休整，原样）。
    id: 'limit-gene',
    group: 'swing',
    params: [
      // 依据: 出处 TSP seeds/active_limit_gene.py@2fcd397 的 min_limit_count 默认 3。
      param('countMin', 3, 1, 10, 1),
      // 依据: 出处 TSP seeds/active_limit_gene.py@2fcd397 的 max_change_pct 默认 7.0（%）。
      param('changeMax', 7, 3, 15, 0.5),
      // 依据: 出处 TSP seeds/active_limit_gene.py@2fcd397 的 vol_ratio_max 默认 1.2。
      param('volumeRatioMax', 1.2, 0.5, 3, 0.1),
    ],
    // 依据: 出处 TSP seeds/active_limit_gene.py@2fcd397 的 required_warmup_bars 70。
    warmup: 70,
    conditions: ['count', 'change', 'volume'],
    evaluate: ({ s, i, p }) => {
      let count = 0
      for (let j = i - 59; j <= i; j++) if (isLimitUp(s, j)) count++
      return [
        raw('count', count, '>=', p.countMin, 'value', 'countMin'),
        raw('change', s.change[i], '<', p.changeMax, 'value', 'changeMax'),
        raw('volume', volumeRatio(s, i), '<=', p.volumeRatioMax, 'value', 'volumeRatioMax'),
      ]
    },
  },
  // ---- 区间 ----
  {
    // 箱体突破预备：前 10 日窄幅横盘（箱体用 TSP seeds/platform_consolidation_breakout.py@2fcd397 的平台口径），收盘贴近箱顶但还没突破
    // （TSP 那条是突破当天，「预备」是突破前一步，贴近与没突破两条是我们加的）。
    id: 'box-ready',
    group: 'range',
    params: [
      // 依据: 出处 TSP seeds/platform_consolidation_breakout.py@2fcd397 的 range_pct_max 默认 8.0（%）。
      param('rangeMax', 8, 3, 20, 0.5),
      // 依据: 配置——起始 2%：收盘在箱顶下方 2% 以内算「贴近」。
      param('nearPct', 2, 0.5, 5, 0.5),
    ],
    // 依据: 出处 TSP seeds/platform_consolidation_breakout.py@2fcd397 的 required_warmup_bars（platform_days 10 + 10 = 20）。
    warmup: 20,
    conditions: ['range', 'near', 'inside'],
    evaluate: ({ s, i, p }) => {
      // 箱体：前 10 日（不含今天）的最高与最低。依据: 出处 TSP 同上 platform_days 默认 10。
      const top = maxOf(s.high, i - 10, i - 1)
      const bottom = minOf(s.low, i - 10, i - 1)
      return [
        raw('range', ((top - bottom) / s.close[i]) * 100, '<=', p.rangeMax, 'value', 'rangeMax'),
        raw('near', s.close[i], '>=', top * (1 - p.nearPct / 100), 'price', 'nearPct'),
        raw('inside', s.close[i], '<=', top, 'price'),
      ]
    },
  },
  {
    // 区间下沿：前 20 日在一个不太宽的区间里，收盘回到区间下沿附近、没跌破（TSP 没有这条，口径我们定）。
    id: 'range-bottom',
    group: 'range',
    params: [
      // 依据: 配置——起始 15%：20 日区间（最高 − 最低）÷ 收盘不超过 15% 算横盘区间，再宽就是趋势了。
      param('rangeMax', 15, 5, 40, 1),
      // 依据: 配置——起始 2%：收盘在区间下沿上方 2% 以内算「到了下沿」，同箱体突破预备的贴近口径。
      param('nearPct', 2, 0.5, 5, 0.5),
    ],
    // 依据: 配置——20 日区间加几根余量，起始 30 根。
    warmup: 30,
    conditions: ['range', 'near', 'hold'],
    evaluate: ({ s, i, p }) => {
      // 依据: 配置——20 个交易日（约一个月）的区间。
      const top = maxOf(s.high, i - 20, i - 1)
      const bottom = minOf(s.low, i - 20, i - 1)
      return [
        raw('range', ((top - bottom) / s.close[i]) * 100, '<=', p.rangeMax, 'value', 'rangeMax'),
        raw('near', s.close[i], '<=', bottom * (1 + p.nearPct / 100), 'price', 'nearPct'),
        raw('hold', s.close[i], '>=', bottom, 'price'),
      ]
    },
  },
]

export const CN_FORMULA_IDS: readonly string[] = CN_FORMULAS.map((formula) => formula.id)
export const cnFormulaById = (id: string): CnFormulaDefinition | undefined =>
  CN_FORMULAS.find((formula) => formula.id === id)

/** 这条公式实际用的阈值：默认，叠本机改过的（越界的夹回范围，不是数的丢掉）。 */
export function cnFormulaParams(formula: CnFormulaDefinition, settings?: CnFormulaSettings): Record<string, number> {
  const given = settings?.[formula.id]
  return Object.fromEntries(
    formula.params.map((item) => {
      const value = given?.[item.key]
      return [
        item.key,
        typeof value === 'number' && Number.isFinite(value)
          ? Math.min(item.max, Math.max(item.min, value))
          : item.default,
      ]
    }),
  )
}

/** 一个条件的静态口径：比较符、右边来自哪个阈值；右边是固定的数（如「涨幅 > 0」「断板 ≥ 1 天」）时 fixed 是那个数。 */
export type CnFormulaRule = { id: string; op: CnFormulaOp; param?: string; fixed?: number }

const ruleCache = new Map<string, readonly CnFormulaRule[]>()
/**
 * 一条公式每个条件的比较符与阈值名（界面的「条件与阈值」写成「当天涨幅 > 3%」用），从 evaluate 本身读出来，不另抄一份：
 * 在一段刚够 warmup 根的平盘日线上跑一次（每根开高低收都是 10，量 1000，涨停价 11）。比较符与阈值名写死在每条公式的代码里，跟读数无关；
 * 右边在两段不同的平盘（价 10 与 20）上都一样的是固定的数（阈值与读数比的那种会随价变）。
 */
export function cnFormulaRules(formula: CnFormulaDefinition): readonly CnFormulaRule[] {
  const cached = ruleCache.get(formula.id)
  if (cached) return cached
  const flat = (price: number) => {
    const bars: CnFormulaBar[] = Array.from({ length: formula.warmup }, (_, at) => ({
      date: String(at),
      open: price,
      high: price,
      low: price,
      close: price,
      prevClose: price,
      volume: 1000,
      limitUp: price * 1.1,
      limitDown: price * 0.9,
    }))
    const s = seriesOf(bars)
    return formula.evaluate({ s, x: indicators(s), i: s.n - 1, p: cnFormulaParams(formula) })
  }
  const low = flat(10)
  const high = flat(20)
  const rules = low.map((item, at): CnFormulaRule => {
    const fixed = !item.param && item.kind === 'value' && item.right === high[at].right && Number.isFinite(item.right)
    return {
      id: item.id,
      op: item.op,
      ...(item.param ? { param: item.param } : {}),
      ...(fixed ? { fixed: item.right } : {}),
    }
  })
  ruleCache.set(formula.id, rules)
  return rules
}

const compare = (left: number, op: CnFormulaOp, right: number) =>
  op === '>' ? left > right : op === '>=' ? left >= right : op === '<' ? left < right : left <= right
const known = (value: number) => Number.isFinite(value)
const tidy = (value: number) => (known(value) ? Math.round(value * DIGITS) / DIGITS : null)

/** 一条公式在第 i 根上的结果；不够 warmup 根是 null（条件的读数都空着）。 */
function evaluateAt(formula: CnFormulaDefinition, ctx: Ctx): CnFormulaResult {
  if (ctx.i + 1 < formula.warmup)
    return {
      id: formula.id,
      hit: null,
      conditions: formula.conditions.map((id) => ({ id, left: null, op: '>=', right: null, pass: null })),
    }
  const factor = ctx.s.factor[ctx.i]
  const scale = (value: number, kind: CnFormulaKind) =>
    kind === 'price' ? value / factor : kind === 'volume' ? value * factor : value
  const conditions = formula.evaluate(ctx).map((item): CnFormulaCondition => {
    // 读数算不出来（NaN）：右边是阈值、左边找不到（近 10 日没有涨停）是没过；两边都是读数而凑不齐的不会到这里（warmup 已挡住）。
    const pass = known(item.left) && known(item.right) ? compare(item.left, item.op, item.right) : false
    return {
      id: item.id,
      left: tidy(scale(item.left, item.kind)),
      op: item.op,
      right: tidy(scale(item.shown ?? item.right, item.kind)),
      pass,
      ...(item.param ? { param: item.param } : {}),
    }
  })
  return { id: formula.id, hit: conditions.every((item) => item.pass === true), conditions }
}

const validBar = (bar: CnFormulaBar) =>
  [bar.open, bar.high, bar.low, bar.close, bar.prevClose].every((value) => Number.isFinite(value) && value > 0) &&
  Number.isFinite(bar.volume) &&
  bar.volume >= 0 &&
  bar.limitUp !== null &&
  Number.isFinite(bar.limitUp)

/** 一段全都能算的日 K → 列式（后复权，第一根的系数是 1）。 */
function seriesOf(used: readonly CnFormulaBar[]): Series {
  const n = used.length
  const column = () => new Float64Array(n)
  const s: Series = {
    n,
    open: column(),
    high: column(),
    low: column(),
    close: column(),
    volume: column(),
    rawClose: column(),
    limitUp: column(),
    factor: column(),
    change: column(),
  }
  for (const [at, bar] of used.entries()) {
    // 后复权系数：第一根 1，往后 × 前一根收盘 ÷ 今天的昨收。
    const factor = at === 0 ? 1 : s.factor[at - 1] * (used[at - 1].close / bar.prevClose)
    s.factor[at] = factor
    s.open[at] = bar.open * factor
    s.high[at] = bar.high * factor
    s.low[at] = bar.low * factor
    s.close[at] = bar.close * factor
    s.volume[at] = bar.volume / factor
    s.rawClose[at] = bar.close
    s.limitUp[at] = bar.limitUp!
    s.change[at] = (bar.close / bar.prevClose - 1) * 100
  }
  return s
}

export type CnFormulaDay = { date: string; results: CnFormulaResult[] }

/**
 * 一只票的公式结果。bars 按日从早到晚；end（回放日）给了只用 ≤ end 的日线（PIT，调用方截过也再截一次）。
 * dates 是要哪几天的结果（不给是最后一根那天）；这只票那天没有日线、或那天本身不能算（不设涨跌幅、数不对）的跳过。formulas 不给是全部 18 条。
 * 每个要看的日子各用「它所在的那一段」：从它以前（含它）最后一根不能算的日线之后起、到它为止。所以一批日子一起算，跟每天单独回放（end 设成那天）逐位相同，
 * 后面才出现的坏数据不会改掉前面日子的结果（#2738 评审：原来按整批里最后一根坏数据截断，把它之前的日子都删了）。同一段里的几天共用一次指标递推。
 */
export function cnFormulaScan(
  bars: readonly CnFormulaBar[],
  options: { end?: string; settings?: CnFormulaSettings; dates?: readonly string[]; formulas?: readonly string[] } = {},
): CnFormulaDay[] {
  const end = options.end
  const kept = end === undefined ? bars : bars.filter((bar) => bar.date <= end)
  if (kept.length === 0) return []
  const formulas = options.formulas
    ? CN_FORMULAS.filter((formula) => options.formulas!.includes(formula.id))
    : CN_FORMULAS
  const params = new Map(formulas.map((formula) => [formula.id, cnFormulaParams(formula, options.settings)]))
  // 每根日线所在段的起点：往前最后一根不能算的之后。
  const starts = new Int32Array(kept.length)
  let start = 0
  for (const [at, bar] of kept.entries()) {
    if (!validBar(bar)) start = at + 1
    starts[at] = start
  }
  const index = new Map(kept.map((bar, at) => [bar.date, at]))
  const wanted = options.dates ?? [kept[kept.length - 1].date]
  const picks = wanted.flatMap((date) => {
    const at = index.get(date)
    return at === undefined || !validBar(kept[at]) ? [] : [{ date, at }]
  })
  // 段起点 → 这一段要算到哪根（段里要看的最晚那天）；一段一次递推。
  const stops = new Map<number, number>()
  for (const { at } of picks) stops.set(starts[at], Math.max(stops.get(starts[at]) ?? -1, at))
  const segments = new Map(
    [...stops].map(([from, stop]) => {
      const series = seriesOf(kept.slice(from, stop + 1))
      return [from, { series, x: indicators(series) }] as const
    }),
  )
  return picks.map(({ date, at }) => {
    const { series, x } = segments.get(starts[at])!
    const i = at - starts[at]
    return {
      date,
      results: formulas.map((formula) => evaluateAt(formula, { s: series, x, i, p: params.get(formula.id)! })),
    }
  })
}
