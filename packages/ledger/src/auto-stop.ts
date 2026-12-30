// SPDX-License-Identifier: AGPL-3.0-only
import type { AutoStop, ExitMark } from './legs.ts'
import { D, canon, dec, type Dec } from './num.ts'

/** 百分比按起点换成整跳。偏移为零时保留零。 */
function jump(value: string, unit: 'ticks' | 'percent', base: Dec, tick: Dec) {
  const amount = dec(value)
  if (unit === 'ticks' || amount.isZero()) return tick.times(amount)
  const ticks = base.times(amount).dividedToIntegerBy(tick.times(100))
  return ticks.lt(1) ? tick : tick.times(ticks)
}

/**
 * 给已有仓位开（或重新启动）移动止损时的起点：从开仓均价起每走一段是一格（照 ATAS），已经走完的格子不再算。
 * 不跳过的话，浮盈里开规则会把走过的那一段一次补上，止损一下跳到现价跟前。
 */
export function trailOrigin(
  { unit, distance }: NonNullable<AutoStop['trailing']>,
  at: { cost: string; last: string; tick: string; stop: string; long: boolean },
): { price: string; stop: string } {
  const cost = dec(at.cost)
  const sign = at.long ? 1 : -1
  const every = jump(distance, unit, cost, dec(at.tick))
  const walked = D.max(0, dec(at.last).minus(cost).times(sign).dividedToIntegerBy(every))
  return { price: canon(cost.plus(every.times(walked).times(sign))), stop: canon(dec(at.stop)) }
}

/** 只按已经走过的价格推进。保本达标后即使已有更紧的止损，也消耗这一次机会。 */
export function advanceStop(exit: ExitMark, long: boolean, stop: Dec, seen: Dec, tick: Dec, cost: Dec | null) {
  if (exit.watching || exit.fault) return null
  const { trailing, breakeven } = exit.auto ?? {}
  const sign = long ? 1 : -1
  let next = stop
  let mark = exit
  if (trailing && (exit.trailFrom || cost)) {
    const origin = exit.trailFrom ?? { price: canon(cost!), stop: canon(stop) }
    if (!exit.trailFrom) mark = { ...mark, trailFrom: origin }
    const base = dec(origin.price)
    const distance = jump(trailing.distance, trailing.unit, base, tick)
    const step = jump(trailing.step, trailing.unit, base, tick)
    const n = seen.minus(base).times(sign).dividedToIntegerBy(distance)
    const limit = seen.minus(origin.stop).times(sign).minus(tick).dividedToIntegerBy(step)
    const k = n.lt(limit) ? n : limit
    if (k.gt(0)) {
      const target = dec(origin.stop).plus(step.times(k).times(sign))
      if (target.minus(next).times(sign).gt(0)) next = target
    }
  }
  if (
    breakeven &&
    !exit.breakevenDone &&
    cost &&
    seen
      .minus(cost)
      .times(sign)
      .gte(jump(breakeven.after, breakeven.unit, cost, tick))
  ) {
    const target = cost
      .div(tick)
      .integerValue(long ? D.ROUND_CEIL : D.ROUND_FLOOR)
      .times(tick)
      .plus(jump(breakeven.offset, breakeven.unit, cost, tick).times(sign))
    if (target.minus(next).times(sign).gt(0)) {
      if (seen.minus(target).times(sign).gte(tick)) {
        next = target
        mark = { ...mark, breakevenDone: true }
      }
    } else mark = { ...mark, breakevenDone: true }
  }
  return mark === exit && next === stop ? null : { stopPrice: canon(next), exit: mark }
}
