// SPDX-License-Identifier: AGPL-3.0-only

// 永续资金费（#1105）：费率为正时多头付、空头收，金额 = 结算前的持仓 × 那一刻的价 × 费率。
//  F1. 结算那一刻才成交的不算持有过；价取含那一刻的那根 K 线的开盘。
//  F2. 历史没盖住的持仓不当 0：整次算「缺」，写从什么时候起缺。平掉以后再缺的不相干：看拿到什么时候为止，不看行情到什么时候。

/** 一期：结算时刻（毫秒）与费率（百分数，0.01 是 0.01%）。 */
export type FundingRow = { time: number; rate: number }
/** rows 按时刻升序；gap 是两次结算最多隔多久，隔得更久是中间漏了。 */
export type FundingSettings = { rows: readonly FundingRow[]; gap: number }
/** 哪根 K 线、归哪笔交易、收到多少（负数是付出）。 */
export type FundingCharge = { bar: number; trade: number; amount: number }
export type FundingResult =
  | { kind: 'ok'; charges: FundingCharge[] }
  /** from 是历史从什么时候开始，一期都没有是 null；need 是从什么时候起的持仓补不上。 */
  | { kind: 'missing'; from: number | null; need: number }

const DAY = 86_400_000
/** 交易所的月线从 UTC 或北京时间的 1 号零点开；返回离 1 号零点差多少，不是月线的开盘是 null。 */
const monthShift = (time: number) =>
  [0, DAY / 3].find((shift) => (time + shift) % DAY === 0 && new Date(time + shift).getUTCDate() === 1) ?? null

/**
 * 每根 K 线到什么时候为止：开盘加上周期。周期是出现最多的那个间隔，月线按日历数。
 * 一天分不匀的日内周期（9 小时、13 小时）每个 UTC 日重新起算，末根截到日末（同 @katanaview/market 的 bucketEnd）。
 * 中间断了一截的不拖到下一根，断开那段的资金费归下一根：不然断档以后才收的钱会提前算进断档前那根的权益，把它判成亏光。
 */
export function barEnds(bars: readonly { time: number }[]): number[] {
  const counts = new Map<number, number>()
  for (let index = 1; index < bars.length; index++) {
    const step = bars[index]!.time - bars[index - 1]!.time
    counts.set(step, (counts.get(step) ?? 0) + 1)
  }
  let [step, most] = [60_000, 0]
  for (const [value, count] of counts) if (count > most) [step, most] = [value, count]
  // 13 小时线一天是 13 + 11 两根，短的那个可能多出现一次。
  for (const [value, count] of counts)
    if (value > step && value < DAY && DAY % value === step && count >= most - 1) step = value
  const uneven = step < DAY && DAY % step !== 0
  const monthly = step >= 28 * DAY && bars.every(({ time }) => monthShift(time) !== null)
  const after = (time: number) => {
    if (uneven) return Math.min(time + step, (Math.floor(time / DAY) + 1) * DAY)
    if (!monthly) return time + step
    const shift = monthShift(time)!
    const date = new Date(time + shift)
    return date.setUTCMonth(date.getUTCMonth() + Math.round(step / (30.4 * DAY))) - shift
  }
  return bars.map(({ time }, index) => Math.min(after(time), bars[index + 1]?.time ?? Number.POSITIVE_INFINITY))
}

/** 边撮合边结算：成交前先 settle 到成交的时刻，再 fill；每根收盘 settle 到这根的最后一毫秒。 */
export function fundingMeter(bars: readonly { time: number; open: number }[], { rows, gap }: FundingSettings) {
  const charges: FundingCharge[] = []
  const held = new Map<number, number>()
  /** 每笔拿过的最多数量：平光时剩的浮点误差跟它比，不能跟最后那一小笔比。 */
  const most = new Map<number, number>()
  const begin = bars[0]?.time ?? 0
  let last = Number.NEGATIVE_INFINITY
  let next = 0
  for (; next < rows.length && rows[next]!.time < begin; next++) last = rows[next]!.time
  let bar = 0
  /** 现在这段仓从什么时候拿起；上一期结算以来最早持着仓的时刻。空着是 null。 */
  let since: number | null = null
  let touched: number | null = null
  /** 最后一次平光的时刻。 */
  let left = 0
  let need: number | null = null
  const cover = (time: number) => {
    if (touched !== null && (since === null ? left : time) - last > gap) need ??= touched
    last = time
    touched = since
  }
  return {
    /** until（含）以前还没结的下一期是什么时候；没有是 null。 */
    due: (until: number): number | null => (next < rows.length && rows[next]!.time <= until ? rows[next]!.time : null),
    /** 结到 until（含），交回这一段新收付的。 */
    settle(until: number): FundingCharge[] {
      const from = charges.length
      for (; next < rows.length && rows[next]!.time <= until; next++) {
        const { time, rate } = rows[next]!
        cover(time)
        while (bar + 1 < bars.length && bars[bar + 1]!.time <= time) bar++
        for (const [trade, qty] of held) charges.push({ bar, trade, amount: (-qty * bars[bar]!.open * rate) / 100 })
      }
      return charges.slice(from)
    },
    /** qty 买正卖负。 */
    fill(trade: number, qty: number, time: number) {
      const now = (held.get(trade) ?? 0) + qty
      const peak = Math.max(most.get(trade) ?? 0, Math.abs(now))
      most.set(trade, peak)
      if (Math.abs(now) <= peak * 1e-9) held.delete(trade)
      else held.set(trade, now)
      if (held.size === 0) {
        since = null
        left = time
      } else {
        since ??= time
        touched ??= time
      }
    },
    finish(end: number): FundingResult {
      cover(end)
      return need === null ? { kind: 'ok', charges } : { kind: 'missing', from: rows[0]?.time ?? null, need }
    },
  }
}

/** 几次仓位变动之间那几期的资金费：qty 买正卖负，时刻升序，加起来是 0。结算那一刻的变动照 F1 不算。 */
export function chargesBetween(
  bars: readonly { time: number; open: number }[],
  rows: readonly FundingRow[],
  trade: number,
  changes: readonly { time: number; qty: number }[],
): FundingCharge[] {
  const first = changes[0]?.time ?? 0
  const end = changes.at(-1)?.time ?? 0
  const charges: FundingCharge[] = []
  for (let next = upTo(rows, first); next < rows.length && rows[next]!.time <= end; next++) {
    const { time, rate } = rows[next]!
    const held = changes.reduce((sum, change) => (change.time < time ? sum + change.qty : sum), 0)
    const bar = upTo(bars, time) - 1
    if (held !== 0) charges.push({ bar, trade, amount: (-held * bars[bar]!.open * rate) / 100 })
  }
  return charges
}

/** 时刻不晚于 time 的有几个。 */
function upTo(list: readonly { time: number }[], time: number): number {
  let low = 0
  let high = list.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (list[middle]!.time <= time) low = middle + 1
    else high = middle
  }
  return low
}
