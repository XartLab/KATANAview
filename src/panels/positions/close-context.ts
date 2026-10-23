// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'
import type { CloseAvailability, CloseAction } from '../ledger-tables/position-close'
import type { BookRow } from '../ledger-tables/position-book'

// 仓位簿行尾的平仓按钮要的两样东西（这一行能不能平、点了怎么开始）：列定义是静态的、拿不到面板上下文，所以由 PositionsBody 经这个上下文递进来。

export type CloseControls = {
  availability: (row: BookRow, action: CloseAction) => CloseAvailability
  start: (row: BookRow, action: CloseAction) => void
}

export const CloseControlsContext = createContext<CloseControls | null>(null)

export const useCloseControls = (): CloseControls | null => useContext(CloseControlsContext)
