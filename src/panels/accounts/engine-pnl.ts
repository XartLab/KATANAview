// SPDX-License-Identifier: AGPL-3.0-only
// 引擎账户仓位的浮盈只用引擎报的值（KATANAview#3175）：界面不按价自己算，也不拿别的行情顶替。
import type { Account } from '@katanaview/ledger'
import { engineFresh, type EnginePosition } from '@katanaview/market/wire/engine'
import type { EngineState } from '../../connections/service/engine'
import { symbolRef } from '../kit/engine-symbol'

export type EngineMarks = {
  /** false：快照过期、断开或不是这个账户，浮盈一律不知道。 */
  current: boolean
  /** 判新鲜用的那个「现在」；价时间显不显示日期也按它。 */
  now: number
  /** 这个品种的浮盈；只在引擎正好有一笔持仓时给它报的值，其余是 null。 */
  pnl(instrument: string): string | null
  /** 几个实例同时持有的品种：引擎没给品种合计，前端不相加。 */
  shared: readonly string[]
  /** 账户合计：直接取引擎 account.pnl 里这个结算币的那一行；取不到是 null。 */
  total(currency: string): string | null
  /** 合计旁写的价时间：account.pnl 那一行的 price_ts；没有合计行时是单笔持仓里最旧的。 */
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
  const held = new Map<string, EnginePosition[]>()
  if (current)
    for (const position of snapshot.positions) {
      if (position.positionSide === 'FLAT') continue
      const ref = symbolRef(position.instrumentId)
      held.set(ref, [...(held.get(ref) ?? []), position])
    }
  const only = [...held.values()].flatMap((rows) => (rows.length === 1 ? rows : []))
  const times = only.flatMap((position) => (typeof position.priceTs === 'number' ? [position.priceTs] : []))
  const rows = current ? snapshot.account.pnl : undefined
  const totalRow = rows?.find((row) => row.currency === account.currency)
  return {
    current,
    now,
    pnl: (instrument) => {
      const [position, more] = held.get(instrument) ?? []
      // 没有 price_ts 的旧引擎给的是品种合计，不当这一笔的
      return !position || more || position.priceTs === undefined ? null : position.unrealizedPnl
    },
    shared: [...held].flatMap(([ref, positions]) => (positions.length > 1 ? [ref] : [])),
    total: (currency) => {
      if (!rows) return null
      if (rows.length === 0) return '0'
      return rows.length === 1 && rows[0]!.currency === currency ? rows[0]!.unrealized : null
    },
    priceTs: totalRow ? totalRow.priceTs : times.length ? Math.min(...times) : null,
  }
}
