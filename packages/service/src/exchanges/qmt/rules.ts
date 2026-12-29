// SPDX-License-Identifier: AGPL-3.0-only
// A 股规则的情形（#1697）：把市场包的规则表（rules-cn.ts，每一项的出处与「待核对」都在那里）、桥给的当天涨跌停价与持仓可用数量，
// 凑成网关判断要的 AshareContext（execution/ashare-rules.ts 是判断本身）。执行包不引市场包，所以这一层在服务里。
import type { AshareContext } from '@katanaview/execution/venues'
import { rulesFor, sessionOf } from '@katanaview/market/rules'
import { parseRef, toInstrument } from '../ashare/symbols.ts'

export type AshareInput = {
  ref: string
  now: number
  /** 当天的涨跌停价（桥从 QMT 取的）。 */
  limits: { up: string; down: string }
  held: number
  reserved: string
  sellable: string
}

/** 认不得的品种（不是沪深北的股票、ETF）是 null。 */
export function ashareContextOf(input: AshareInput): AshareContext | null {
  const symbol = parseRef(input.ref)
  const instrument = symbol ? toInstrument(symbol, '') : null
  const rules = instrument ? rulesFor(instrument, input.now) : null
  if (!instrument || !rules) return null
  return {
    lot: rules.lot,
    tickSize: String(rules.tickSize ?? instrument.tickSize),
    phase: sessionOf(instrument, input.now)?.phase ?? 'closed',
    settlement: rules.settlement,
    limits: input.limits,
    held: String(input.held),
    reserved: input.reserved,
    sellable: input.sellable,
  }
}

/** 这一刻能不能撤单（集合竞价 09:20 以后与收盘集合竞价不接受撤单）；认不得的品种按能撤算，交给 QMT 去拒。 */
export function cancellableAt(ref: string, now: number): boolean {
  const symbol = parseRef(ref)
  const instrument = symbol ? toInstrument(symbol, '') : null
  return instrument ? (sessionOf(instrument, now)?.cancellable ?? true) : true
}
