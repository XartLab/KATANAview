// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'
import type { CloseAvailability, CloseAction } from '../ledger-tables/position-close'
import type { ProtectAvailability } from '../ledger-tables/position-protect'
import type { BookRow } from '../ledger-tables/position-book'

// 仓位簿行尾的按钮（✎ 保护、✕ 平仓）要的东西（这一行能不能做、点了怎么开始）：列定义是静态的、拿不到面板上下文，所以由 PositionsBody 经这个上下文递进来。

export type CloseControls = {
  availability: (row: BookRow, action: CloseAction) => CloseAvailability
  /** 没给就不画平仓按钮（「今天」只读，#3527）。 */
  start?: (row: BookRow, action: CloseAction) => void
  /** 保护仓位（#1732 F3）：这一行能不能挂止盈止损、点 ✎ 打开保护框。 */
  protectState: (row: BookRow) => ProtectAvailability
  protect: (row: BookRow) => void
  /** 点盈亏数字：列出构成它的成交（#1992）。 */
  pnlFills: (row: BookRow) => void
  /** 持仓提醒（#3067）：A 股多头叶行能设；count 是这条仓位上生效的批次提醒条数。不能设的行是 null（不画铃）。 */
  lotState?: (row: BookRow) => { ok: boolean; why?: string; count: number } | null
  lots?: (row: BookRow) => void
}

export const CloseControlsContext = createContext<CloseControls | null>(null)

export const useCloseControls = (): CloseControls | null => useContext(CloseControlsContext)
