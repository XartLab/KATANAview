// SPDX-License-Identifier: AGPL-3.0-only
// 引擎账户仓位的浮盈只用引擎报的值（KATANAview#3175）：界面不按价自己算，也不拿别的行情顶替。
import { dec, type Account } from '@katanaview/ledger'
import { engineFresh } from '@katanaview/market/wire/engine'
import type { EngineState } from '../../connections/service/engine'
import { symbolRef } from '../run-center/strategy/analysis-engine'

export type EngineMarks = {
  /** false：快照过期、断开或不是这个账户，浮盈一律不知道。 */
  current: boolean
  /** 这个品种的浮盈；引擎没给、没价、或只给了品种合计（旧引擎）是 null。 */
  pnl(instrument: string): string | null
  /** 用到的价里最旧那个的时间。 */
  priceTs: number | null
}

/** 不是引擎账户返回 null：照台账原来的算法。 */
export function engineMarks(account: Account, state: EngineState, now: number): EngineMarks | null {
  if (account.external?.provider !== 'engine') return null
  const view = state.view
  const snapshot = view?.snapshot
  const live = !!snapshot && ['okx-live', 'gateway'].includes(snapshot.engine.exec)
  const current =
    !state.code &&
    !!view &&
    !view.protocolMismatch &&
    engineFresh(view, now) &&
    !!snapshot &&
    account.external.ref === `engine:${snapshot.account.accountId}:${live ? 'live' : 'demo'}`
  const sums = new Map<string, string | null>()
  let priceTs: number | null = null
  if (current)
    for (const position of snapshot.positions) {
      if (position.positionSide === 'FLAT') continue
      const ref = symbolRef(position.instrumentId)
      const prior = sums.has(ref) ? sums.get(ref)! : '0'
      // 几个实例同一品种：台账是一行，引擎按持仓给的值相加；缺一个就不知道
      const value = position.priceTs === undefined ? null : position.unrealizedPnl
      sums.set(ref, prior === null || value === null ? null : dec(prior).plus(value).toFixed())
      if (typeof position.priceTs === 'number') priceTs = Math.min(priceTs ?? position.priceTs, position.priceTs)
    }
  return { current, pnl: (instrument) => sums.get(instrument) ?? null, priceTs }
}
