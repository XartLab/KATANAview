// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import type { BookInput, BookLeaf, PositionRow } from '@katanaview/ledger'
import type { NewsRow } from '../kit/news/news-data'
import type { LotOf, RiskOf } from './position-book'
import type { TodayData, TodayWindow } from './today-model'
import type { RiskViews } from './use-risk-views'

// 只有类型和上下文：工作台外壳一直挂着它，读数的代码（TodayProvider）用到才加载。
export type TodayFeed =
  | { status: 'ready'; rows: readonly NewsRow[]; incomplete?: string }
  | { status: 'no-provider' }
  | { status: 'loading' }
  | { status: 'error'; reason: string }
export type TodayReadings = {
  data: TodayData
  window: TodayWindow
  now: number
  views: RiskViews['views']
  riskOf: RiskOf
  lotOf: LotOf
  story: string | null
  selectStory: (key: string | null) => void
  positions: readonly PositionRow[]
  specs: BookInput['specs']
  leaves: readonly BookLeaf[]
  news: readonly NewsRow[]
  feed: TodayFeed
  issue: string | null
}
/** 还没有读数时是 null，面板显示「正在读取」。 */
export const TodayContext = createContext<TodayReadings | null>(null)
