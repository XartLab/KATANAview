// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'

/** 单主图交易台把原区间栏挂到底部。多图时各图保留自己的区间栏。 */
export const TradeRangeSlot = createContext<HTMLDivElement | null>(null)
