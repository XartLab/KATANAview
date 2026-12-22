// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'
import type { CloseAvailability, CloseAction } from '../ledger-tables/position-close'
import type { ProtectAvailability } from '../ledger-tables/position-protect'
import type { BookRow } from '../ledger-tables/position-book'

// 仓位簿行尾的按钮（✎ 保护、✕ 平仓）要的东西（这一行能不能做、点了怎么开始）：列定义是静态的、拿不到面板上下文，所以由 PositionsBody 经这个上下文递进来。

export type CloseControls = {
  availability: (row: BookRow, action: CloseAction) => CloseAvailability
  start: (row: BookRow, action: CloseAction) => void
  /** 保护仓位（#1732 F3）：这一行能不能挂止盈止损、点 ✎ 打开保护框。 */
  protectState: (row: BookRow) => ProtectAvailability
  protect: (row: BookRow) => void
  /** 点盈亏数字：列出构成它的成交（#1992）。 */
  pnlFills: (row: BookRow) => void
  /** 公司行为（#2984）：这一行底下最近一次除权的日子与条数（没有是 null）、点代码旁的「除权」打开明细。 */
  corp: (row: BookRow) => { kind: 'plan' | 'unchecked' | 'tax'; exDate: string | null; count: number } | null
  corpActions: (row: BookRow) => void
}

export const CloseControlsContext = createContext<CloseControls | null>(null)

export const useCloseControls = (): CloseControls | null => useContext(CloseControlsContext)
