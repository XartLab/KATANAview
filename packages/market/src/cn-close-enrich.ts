// SPDX-License-Identifier: AGPL-3.0-only

// A 股盘后增强表（#2998，TSP I07）：一只票的日线 → 每一天的技术指标列。盘后管道（本机服务 close-pipeline）对全市场每只票跑一次，
// 存那天的一行。纯函数，不碰时钟、网络与文件。
// 口径照 tick-stock-panel（MIT）提交 2fcd397 的 backend/app/indicators/pipeline.py compute_indicators（2026-12-22 读源码），
// 按我们的写法重写，没有搬代码；金样例 cn-close-enrich.golden.json 是用 TSP 的原函数跑出来的（生成脚本 scripts/cn_close_enrich_reference.py），
// cn-close-enrich.test.ts 逐列对。polars 的语义照着补齐：
// - rolling_*（窗口 n）：不满 n 根、或窗口里有空值，是空值；rolling_std 是样本标准差（ddof = 1）。
// - ewm_mean(adjust=False)：从第一个非空值起 y = x，之后 y = (1 − α)·y + α·x；ignore_nulls 时空值那一位输出空、状态不动。
// - max_horizontal 跳过空值（真实波幅第一根只有 高 − 低）。
// 跟 TSP 不同的一处：量比。TSP 盘中按已交易分钟把当日量折算到全天；管道只在收盘后跑，所以就是 当日量 ÷ 前 5 日均量（不含当日），同 TSP 盘后口径。
// 复权：TSP 用除权因子做前复权；我们没有因子，用交易所昨收逐日换算到最新一天的口径（adjustToLatest），同 day-bars-calc.ts 的做法。

/** 一根复权后的日线（同一只票，从早到晚）。 */
export type EnrichBar = { open: number; high: number; low: number; close: number; volume: number }

/** 增强表的列（TSP compute_indicators 的非临时列，按名字排）。 */
export const ENRICH_COLUMNS = [
  'amplitude',
  'annual_vol_20d',
  'atr_14',
  'boll_lower',
  'boll_upper',
  'change_amount',
  'change_pct',
  'ema10',
  'ema20',
  'ema30',
  'ema5',
  'ema60',
  'high_60d',
  'kdj_d',
  'kdj_j',
  'kdj_k',
  'low_60d',
  'ma10',
  'ma20',
  'ma30',
  'ma5',
  'ma60',
  'macd_dea',
  'macd_dif',
  'macd_hist',
  'momentum_10d',
  'momentum_20d',
  'momentum_30d',
  'momentum_5d',
  'momentum_60d',
  'prev_close',
  'rsi_14',
  'rsi_24',
  'rsi_6',
  'vol_ma10',
  'vol_ma5',
  'vol_ratio_5d',
] as const
export type EnrichColumn = (typeof ENRICH_COLUMNS)[number]
export type EnrichSeries = Record<EnrichColumn, (number | null)[]>
export type EnrichRow = Record<EnrichColumn, number | null>

/** 指标要的最长窗口（ma60、high_60d、momentum_60d 要 61 根）：盘后管道至少取这么多根，取多了 EMA 类更接近长期值。 */
export const LONGEST_WINDOW = 61

type Col = (number | null)[]

const shift = (values: readonly (number | null)[], n: number): Col =>
  values.map((_, i) => (i - n >= 0 ? values[i - n]! : null))

function rolling(values: readonly (number | null)[], n: number, reduce: (window: number[]) => number): Col {
  const out: Col = []
  for (let i = 0; i < values.length; i++) {
    if (i + 1 < n) {
      out.push(null)
      continue
    }
    const window: number[] = []
    for (let k = i - n + 1; k <= i; k++) {
      const value = values[k]
      if (value === null || value === undefined) break
      window.push(value)
    }
    out.push(window.length === n ? reduce(window) : null)
  }
  return out
}

const sum = (window: number[]) => window.reduce((a, b) => a + b, 0)
const mean = (window: number[]) => sum(window) / window.length
const std = (window: number[]) => {
  const m = mean(window)
  return Math.sqrt(window.reduce((acc, value) => acc + (value - m) ** 2, 0) / (window.length - 1))
}
const max = (window: number[]) => Math.max(...window)
const min = (window: number[]) => Math.min(...window)

/** polars ewm_mean(adjust=False)：前导空值输出空；ignoreNulls 时中间的空值输出空、不动状态（我们的输入只在这两种情况下有空值）。 */
function ewm(values: readonly (number | null)[], alpha: number): Col {
  const out: Col = []
  let state: number | null = null
  for (const value of values) {
    if (value === null) {
      out.push(null)
      continue
    }
    state = state === null ? value : (1 - alpha) * state + alpha * value
    out.push(state)
  }
  return out
}

const span = (n: number) => 2 / (n + 1)
const zip = (a: Col, b: Col, f: (x: number, y: number) => number | null): Col =>
  a.map((x, i) => (x === null || b[i] === null ? null : f(x, b[i]!)))

/** 一只票的整段日线 → 每一天的增强列（跟输入等长）。 */
export function enrichSeries(bars: readonly EnrichBar[]): EnrichSeries {
  const close = bars.map((bar) => bar.close)
  const high = bars.map((bar) => bar.high)
  const low = bars.map((bar) => bar.low)
  const volume = bars.map((bar) => bar.volume)
  const prev = shift(close, 1)

  const ma = (n: number) => rolling(close, n, mean)
  const ema = (n: number) => ewm(close, span(n))
  const ma20 = ma(20)
  const std20 = rolling(close, 20, std)
  const dif = zip(ema(12), ema(26), (a, b) => a - b)
  const dea = ewm(dif, span(9))

  const ln = rolling(low, 9, min)
  const hn = rolling(high, 9, max)
  const rsv = close.map((c, i) => {
    const l = ln[i]
    const h = hn[i]
    if (l === null || h === null) return null
    const range = h - l
    return range > 0 ? (100 * (c - l)) / range : null
  })
  const k = ewm(rsv, 1 / 3)
  const d = ewm(k, 1 / 3)

  const tr = bars.map((bar, i) => {
    const p = prev[i]
    const parts = [bar.high - bar.low]
    if (p !== null) parts.push(Math.abs(bar.high - p), Math.abs(bar.low - p))
    return Math.max(...parts)
  })

  const volPrev5 = rolling(shift(volume, 1), 5, mean)
  const momentum = (n: number) => zip(close, shift(close, n), (c, past) => c / past - 1)
  const pct = zip(close, prev, (c, p) => c / p - 1)

  const delta = zip(close, prev, (c, p) => c - p)
  const gain = delta.map((value) => (value !== null && value > 0 ? value : 0))
  const loss = delta.map((value) => (value !== null && value < 0 ? -value : 0))
  const rsi = (n: number) =>
    zip(ewm(gain, 1 / n), ewm(loss, 1 / n), (g, l) => 100 - 100 / (1 + g / (l === 0 ? 1e-12 : l)))

  return {
    amplitude: bars.map((bar, i) => {
      const p = prev[i]
      return p !== null && p > 0 ? (bar.high - bar.low) / p : null
    }),
    annual_vol_20d: rolling(pct, 20, std).map((value) => (value === null ? null : value * Math.sqrt(252))),
    atr_14: ewm(tr, 1 / 14),
    boll_lower: zip(ma20, std20, (m, s) => m - 2 * s),
    boll_upper: zip(ma20, std20, (m, s) => m + 2 * s),
    change_amount: zip(close, prev, (c, p) => c - p),
    change_pct: pct,
    ema10: ema(10),
    ema20: ema(20),
    ema30: ema(30),
    ema5: ema(5),
    ema60: ema(60),
    high_60d: rolling(close, 60, max),
    kdj_d: d,
    kdj_j: zip(k, d, (kk, dd) => 3 * kk - 2 * dd),
    kdj_k: k,
    low_60d: rolling(close, 60, min),
    ma10: ma(10),
    ma20,
    ma30: ma(30),
    ma5: ma(5),
    ma60: ma(60),
    macd_dea: dea,
    macd_dif: dif,
    macd_hist: zip(dif, dea, (a, b) => (a - b) * 2),
    momentum_10d: momentum(10),
    momentum_20d: momentum(20),
    momentum_30d: momentum(30),
    momentum_5d: momentum(5),
    momentum_60d: momentum(60),
    prev_close: prev,
    rsi_14: rsi(14),
    rsi_24: rsi(24),
    rsi_6: rsi(6),
    vol_ma10: rolling(volume, 10, mean),
    vol_ma5: rolling(volume, 5, mean),
    vol_ratio_5d: zip(volume, volPrev5, (v, m) => v / m),
  }
}

/** 最后一天的增强列（盘后管道只存目标日那一行）；没有日线是 null。 */
export function enrichLast(bars: readonly EnrichBar[]): EnrichRow | null {
  if (bars.length === 0) return null
  const series = enrichSeries(bars)
  const last = bars.length - 1
  const row = {} as EnrichRow
  for (const column of ENRICH_COLUMNS) {
    const value = series[column][last]
    row[column] = value !== null && Number.isFinite(value) ? value : null
  }
  return row
}

/** 不复权日线：昨收是交易所口径（除权除息日是参考价），没有是 null；gapBefore 是它与上一根之间缺了交易日。 */
export type RawDayBar = EnrichBar & { prevClose: number | null; gapBefore?: boolean }

/**
 * 把不复权日线换到最后一天的价格口径（前复权）：从最后一根往前，每跨过一天乘上 当天昨收 ÷ 前一天收盘（除权日这个比小于 1，别的日子等于 1）。
 * 碰到缺日（gapBefore）、或昨收缺失 / 不是正数，就从那里截断，只留之后的那段：缺了的日子里可能有除权，换算不了，不拿错的价去算指标。
 * 成交量不调（TSP 前复权也只调开高低收）。
 */
export function adjustToLatest(bars: readonly RawDayBar[]): EnrichBar[] {
  const out: EnrichBar[] = []
  let factor = 1
  for (let i = bars.length - 1; i >= 0; i--) {
    const bar = bars[i]!
    out.push({
      open: bar.open * factor,
      high: bar.high * factor,
      low: bar.low * factor,
      close: bar.close * factor,
      volume: bar.volume,
    })
    if (i === 0) break
    const before = bars[i - 1]!
    if (bar.gapBefore || bar.prevClose === null || !(bar.prevClose > 0) || !(before.close > 0)) break
    factor *= bar.prevClose / before.close
  }
  return out.reverse()
}
