// SPDX-License-Identifier: AGPL-3.0-only
import {
  advanceStop,
  trailOrigin,
  D,
  dec,
  parseDec,
  validAutoStop,
  type AutoStop,
  type Dec,
  type ExitMark,
} from '@katanaview/ledger'

// 移动止损、自动保本在界面上的写法：单位比网关多一种「金额」。照 ATAS X 的 SL/TP 窗口（help.atas.net SL/TP automatic exit strategy，
// 2026-12-29 读）：金额是整个仓位的，按数量换成跳数，向下取整；不知道数量或最小价位就用不了金额。

export type AutoUnit = 'ticks' | 'percent' | 'money'
export type AutoRule = {
  trailing?: { unit: AutoUnit; distance: string; step: string } | undefined
  breakeven?: { unit: AutoUnit; after: string; offset: string } | undefined
}

/** 金额 → 跳数：金额 ÷（数量 × 最小价位），向下取整。 */
function moneyTicks(amount: string, qty: string, tick: string): string | null {
  const money = parseDec(amount)
  const each = parseDec(qty)
    ?.abs()
    .times(parseDec(tick) ?? 0)
  if (!money || money.lt(0) || !each?.gt(0)) return null
  return money.div(each).integerValue(D.ROUND_FLOOR).toFixed()
}

/** 换成网关认的规则；填得不对、金额换不出跳数是 null。 */
export function resolveRule(rule: AutoRule | undefined, qty: string, tick: string): AutoStop | null {
  if (!rule) return null
  const { trailing, breakeven } = rule
  const next: AutoStop = {}
  if (trailing) {
    if (trailing.unit === 'money') {
      const distance = moneyTicks(trailing.distance, qty, tick)
      const step = moneyTicks(trailing.step, qty, tick)
      if (distance === null || step === null) return null
      next.trailing = { unit: 'ticks', distance, step }
    } else next.trailing = { ...trailing, unit: trailing.unit }
  }
  if (breakeven) {
    if (breakeven.unit === 'money') {
      const after = moneyTicks(breakeven.after, qty, tick)
      const offset = moneyTicks(breakeven.offset, qty, tick)
      if (after === null || offset === null) return null
      next.breakeven = { unit: 'ticks', after, offset }
    } else next.breakeven = { ...breakeven, unit: breakeven.unit }
  }
  return validAutoStop(next) ? next : null
}

const UNITS: readonly unknown[] = ['ticks', 'percent', 'money']
/** 存过的模板读回来时用：金额要有数量才换得出跳数，这里只查写法。 */
export function isAutoRule(value: unknown): value is AutoRule {
  if (typeof value !== 'object' || value === null) return false
  const { trailing, breakeven } = value as AutoRule
  const positive = (text: unknown) => typeof text === 'string' && parseDec(text)?.gt(0) === true
  return (
    (trailing !== undefined || breakeven !== undefined) &&
    (trailing === undefined ||
      (UNITS.includes(trailing.unit) && positive(trailing.distance) && positive(trailing.step))) &&
    (breakeven === undefined ||
      (UNITS.includes(breakeven.unit) && positive(breakeven.after) && parseDec(breakeven.offset)?.gte(0) === true))
  )
}

/**
 * 止损下一次在什么价动、动到哪：把会触发的几个价按先后交给网关用的同一个 advanceStop 试算，不另写一套算法。
 * 已经够条件的（刚开规则、现价已经走过去了）用现价算。
 */
export function nextMove(
  exit: Pick<ExitMark, 'auto' | 'breakevenDone' | 'trailFrom'>,
  { stop, cost, tick, long, last }: { stop: string; cost: string; tick: string; long: boolean; last: string | null },
): { at: string; stop: string } | null {
  const [from, average, step] = [parseDec(stop), parseDec(cost), parseDec(tick)]
  if (!validAutoStop(exit.auto) || !from?.gt(0) || !average?.gt(0) || !step?.gt(0)) return null
  const sign = long ? 1 : -1
  const now = parseDec(last ?? '') ?? average
  const { trailing, breakeven } = exit.auto
  const trailFrom =
    exit.trailFrom ?? (trailing && trailOrigin(trailing, { cost, last: now.toFixed(), tick, stop, long }))
  const mark: ExitMark = { ...exit, ...(trailFrom ? { trailFrom } : {}), leg: 'stopLoss', protection: true }
  const ticks = (value: string, unit: 'ticks' | 'percent', base: Dec) =>
    unit === 'ticks'
      ? step.times(value)
      : D.max(1, base.times(value).div(100).div(step).integerValue(D.ROUND_FLOOR)).times(step)
  const at = [now]
  if (breakeven && !exit.breakevenDone)
    at.push(average.plus(ticks(breakeven.after, breakeven.unit, average).times(sign)))
  if (trailing && trailFrom) {
    const origin = dec(trailFrom.price)
    const every = ticks(trailing.distance, trailing.unit, origin)
    const walked = D.max(0, now.minus(origin).times(sign).div(every).integerValue(D.ROUND_FLOOR))
    // 前几次可能都比现有止损松（止损已经被保本或手动收紧过），往后多看几格
    for (let n = 1; n <= 50; n += 1) at.push(origin.plus(every.times(walked.plus(n)).times(sign)))
  }
  for (const seen of at
    .filter((price) => price.minus(now).times(sign).gte(0) && price.gt(0))
    .sort((a, b) => a.minus(b).times(sign).toNumber())) {
    const moved = advanceStop(mark, long, from, seen, step, average)
    if (moved && !dec(moved.stopPrice).eq(from)) {
      // 均价常不在价位上：写行情真能走到的那一跳
      const reached = seen.div(step).integerValue(long ? D.ROUND_CEIL : D.ROUND_FLOOR)
      return { at: reached.times(step).toFixed(), stop: moved.stopPrice }
    }
  }
  return null
}
