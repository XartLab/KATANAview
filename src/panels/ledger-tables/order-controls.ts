// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'
import type { OrderTableRow } from './ledger-view'

// 订单表行尾的撤单要的两样东西（这一行能不能撤、点了怎么撤）：列定义是静态的、拿不到面板上下文，所以由 OrdersBody 经这个上下文递进来。

export type OrderControls = {
  /** 这条委托所在的账户现在能不能经网关下单（回放没结束、交易所账户连着）。 */
  canCancel: (row: OrderTableRow) => boolean
  cancel: (row: OrderTableRow) => void
  /** 打开订单追踪（#1992）。 */
  trace: (row: OrderTableRow) => void
}

export const OrderControlsContext = createContext<OrderControls | null>(null)

export const useOrderControls = (): OrderControls | null => useContext(OrderControlsContext)
