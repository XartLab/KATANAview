// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState } from 'react'
import { useReplay } from '../../connections/data-sources'
import type { PositionView } from '../../execution'
import { dec, ZERO, type Dec } from '../../ledger/num'
import type { Account } from '../../ledger/types'
import type { PanelHost } from './host'

// 面板读交易状态的公共钩子（#253）：现在这一段回放对应的回放账户、它的持仓与回放到的最新价。
// 订阅 Gateway 的 store（回放开始 / 停止、开账户、挂单变化）和台账的 version（成交），最新价没有通知，回放中每 250ms 读一次。

export type TradingState = {
  /** 这一段回放里交易的品种：发起回放的那张图现在的品种；没在回放是 null。回放账户已经开了的话以账户记着的为准。 */
  instrument: string | null
  /** 现在这一段回放对应的回放账户（没结束的）；没有是 null。 */
  account: Account | null
  /** 有没有在回放（还没开回放账户也算）。 */
  replaying: boolean
  /** 这个账户在它的品种上的持仓（没有持仓是 null）。 */
  position: PositionView | null
  /** 回放到的最新价；还没有逐笔是 null。 */
  last: string | null
  locked: boolean
}

export function useTrading(host: PanelHost): TradingState {
  const { execution, ledger } = host
  useSelector(execution.store, (state) => state.version)
  useSelector(ledger.store, (state) => state.version)
  const locked = useSelector(execution.store, (state) => state.locked)
  const replay = useReplay()
  const owned = useSelector(host.store, (state) => {
    if (!replay) return null
    for (const workspace of state.workspace.workspaces)
      for (const pane of workspace.layout.panes)
        for (const widget of pane.widgets) if (widget.id === replay.owner) return widget.symbol
    return null
  })
  const account = execution.replayAccount() ?? null
  // 最新价没有通知：回放中、有账户时定时读。
  const [, setTick] = useState(0)
  const active = account !== null
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setTick((value) => value + 1), 250)
    return () => clearInterval(timer)
  }, [active])
  const instrument = account?.replay?.instrument ?? null
  const position =
    account && instrument
      ? (execution.positions(account.id).find((row) => row.instrument === instrument && !dec(row.qty).isZero()) ?? null)
      : null
  return {
    instrument: instrument ?? owned,
    account,
    replaying: replay !== null,
    position,
    last: account && instrument ? execution.quote(account.id, instrument) : null,
    locked,
  }
}

/** 持仓的浮动盈亏（账户币种的那一项）；没有持仓或没有最新价是 null。 */
export function floatingOf(position: PositionView | null, currency: string): Dec | null {
  if (!position?.unrealized || position.unrealized.currency !== currency) return null
  return dec(position.unrealized.amount)
}

export const sumFloating = (positions: readonly PositionView[], currency: string): Dec | null => {
  let total: Dec | null = null
  for (const position of positions) {
    const value = floatingOf(position, currency)
    if (value !== null) total = (total ?? ZERO).plus(value)
  }
  return total
}
