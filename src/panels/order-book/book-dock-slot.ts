// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, type ReactNode } from 'react'

// 订单簿只留出操作位置，停靠与布局由工作区管理。
export const BookDockSlot = createContext<ReactNode>(null)
