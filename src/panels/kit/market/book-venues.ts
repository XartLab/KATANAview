// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import type { BookVenue } from './aggregate-book'

/** 聚合只作用于订单簿的子视图。默认不改动独立面板和单一交易所的订阅。 */
export const BookVenues = createContext<readonly BookVenue[] | null>(null)
