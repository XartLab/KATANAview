// SPDX-License-Identifier: AGPL-3.0-only
//
// 日线的几个基础读数（#2846，TSP S08「基础过滤」）：N 日涨幅、5 日量比、RSI14。脚本扫描的结果表与数值范围用它们。纯函数，不带 DOM 与 Node。
// 口径照 tick-stock-panel ee36b0f（MIT，2026-12-15 读；只照口径，代码是自己写的）：
//   backend/app/factors/registry.py 的 momentum_5d「5 个交易日累计收益率」、vol_ratio_5d「当日成交量 / 前 5 日平均成交量」、rsi_14；
//   计算在 backend/app/indicators/pipeline.py 的 compute_indicators：
//   - momentum_Nd = close / close.shift(N) − 1（第 526–534 行）；
//   - vol_ratio_5d = volume / volume.shift(1).rolling_mean(5)，分母是前 5 天、不含当天（第 445–447、502–523 行；cache_mixin.py:624 的盘中递推同口径）；
//   - rsi_14：涨跌拆成 gain / loss，各自 ewm_mean(alpha = 1/14, adjust = False)，即 Wilder 平滑（不是 SMA）；第一根没有涨跌，记 0 当种子；
//     平均跌幅是 0 时分母取 1e-12（第 561–581 行）。
// 金样例 daily-basics.vectors.json 是拿 TSP 的 compute_indicators 实跑出来的（文件里 generatedBy 写了函数、提交与运行环境）：
//   每组收盘价与成交量装成单只股票的 polars DataFrame，needed 只要这四列，NaN 记成 null。生成脚本没进仓库：照上面的说明十几行就能重写。
//
// 跟 TSP 不同的地方（都是「缺了不当 0」，TSP 会给数）：
//   - 序列里的 null 是那天没有行情（停牌、存档缺日）：跨过 null 的窗口没有数，RSI 从 null 之后重新起算；
//   - RSI 不到 15 根（14 个涨跌）不给数（TSP 从第一根就给，前几根受种子 0 影响很大）；
//   - 当天成交量是 0（停牌挂着一根量为 0 的 K 线）没有量比（TSP 给 0）；前 5 天均量是 0 也没有；
//   - 价格不大于 0 的根当没有行情。
// 除权：给了 prevCloses（交易所口径的前收，除权除息日是参考价）就按「收 ÷ 前收」逐日连乘，除权那天不会算成大跌；
// 没给就用前一根收盘，跟 TSP 在已复权价上算的结果一样（连乘约掉中间项，浮点误差 1e-15 量级）。成交量不随送转调整（TSP 也不调）。

const valid = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** 第 i 根的前收：给了交易所口径的前收就用它，否则用前一根收盘；前一根没有就是 null。 */
function refAt(
  closes: readonly (number | null)[],
  prevCloses: readonly (number | null)[] | undefined,
  i: number,
): number | null {
  if (i <= 0 || !valid(closes[i - 1])) return null
  const given = prevCloses?.[i]
  return valid(given) ? given : (closes[i - 1] as number)
}

/**
 * N 日涨幅（小数，0.05 是 5%）：最后 N 个交易日逐日「收 ÷ 前收」的连乘 − 1。
 * 要有 N + 1 根连续的行情（第 i − N 根到第 i 根都不是 null），否则这一根是 null。
 */
export function momentumSeries(
  closes: readonly (number | null)[],
  days: number,
  prevCloses?: readonly (number | null)[],
): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < closes.length; i += 1) {
    if (i < days || !valid(closes[i])) {
      out.push(null)
      continue
    }
    let growth = 1
    for (let k = i - days + 1; k <= i; k += 1) {
      const ref = refAt(closes, prevCloses, k)
      if (ref === null || !valid(closes[k])) {
        growth = Number.NaN
        break
      }
      growth *= (closes[k] as number) / ref
    }
    out.push(Number.isNaN(growth) ? null : growth - 1)
  }
  return out
}

/** 量比的分母取前几天（TSP vol_ratio_5d 的 5，不含当天）。 */
export const VOLUME_RATIO_DAYS = 5

/**
 * 5 日量比：当天成交量 ÷ 前 5 天的平均成交量（不含当天）。前 5 天有一天是 null、当天量不大于 0（停牌）、或前 5 天均量是 0 时是 null。
 * 前 5 天里某天的量是 0 照常进平均（那天有行情、只是没成交）。
 */
export function volumeRatioSeries(volumes: readonly (number | null)[], days = VOLUME_RATIO_DAYS): (number | null)[] {
  const out: (number | null)[] = []
  for (let i = 0; i < volumes.length; i += 1) {
    const today = volumes[i]
    if (i < days || !valid(today)) {
      out.push(null)
      continue
    }
    let sum = 0
    let complete = true
    for (let k = i - days; k < i; k += 1) {
      const value = volumes[k]
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        complete = false
        break
      }
      sum += value
    }
    out.push(complete && sum > 0 ? today / (sum / days) : null)
  }
  return out
}

/** RSI 的周期（TSP rsi_14）。 */
export const RSI_PERIOD = 14
/** 平均跌幅是 0 时的分母（TSP 同值：只涨不跌时读数贴近 100，不除以 0）。 */
const RSI_FLOOR = 1e-12

/**
 * RSI（0–100）：涨跌拆成涨幅、跌幅，各自做 Wilder 平滑（alpha = 1/period，递推 avg = avg × (1 − alpha) + 今天 × alpha），
 * RSI = 100 − 100 ÷ (1 + 平均涨幅 ÷ 平均跌幅)。一段连续行情的第一根没有涨跌，记 0 当种子（照 TSP）。
 * 遇到 null（那天没有行情）重新起算；一段里不到 period + 1 根时是 null。
 * 整段一动不动（涨跌都是 0）时 TSP 给 0，这里照样（读数是 0 不是「超卖」，界面不另作解释）。
 *
 * 涨跌在复权序列上算：每段从第一根收盘起，逐日乘「收 ÷ 前收」，跟 N 日涨幅同一口径。
 * 只把除权当天的涨跌按前收算是不够的：平滑里已经攒下的平均涨跌还是除权前的价格尺度，跟除权后的涨跌混在一起，
 * 同一走势除权后 RSI 会变（#2848 Codex 评审实测 51.0077 → 49.1940）。RSI 只看涨跌的比，整段乘同一个数不变，
 * 所以锚在段首还是段尾都一样。没给前收时复权序列就是收盘本身（连乘约掉，浮点误差 1e-15 量级），跟 TSP 一致。
 */
export function rsiSeries(
  closes: readonly (number | null)[],
  period = RSI_PERIOD,
  prevCloses?: readonly (number | null)[],
): (number | null)[] {
  const alpha = 1 / period
  const out: (number | null)[] = []
  let gain = 0
  let loss = 0
  let length = 0
  let level = 0
  for (let i = 0; i < closes.length; i += 1) {
    if (!valid(closes[i])) {
      length = 0
      out.push(null)
      continue
    }
    const close = closes[i] as number
    const ref = length === 0 ? null : refAt(closes, prevCloses, i)
    if (length === 0 || ref === null) {
      level = close
      gain = 0
      loss = 0
    } else {
      const next = (level * close) / ref
      const delta = next - level
      level = next
      gain = gain * (1 - alpha) + Math.max(delta, 0) * alpha
      loss = loss * (1 - alpha) + Math.max(-delta, 0) * alpha
    }
    length += 1
    out.push(length > period ? 100 - 100 / (1 + gain / (loss === 0 ? RSI_FLOOR : loss)) : null)
  }
  return out
}
