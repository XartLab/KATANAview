// SPDX-License-Identifier: AGPL-3.0-only
import { SAVED_VIEWS, type SavedView } from '@katanaview/market'

/** 品种搜索左栏的一项已保存视图；backed：已连数据源的品种目录里有它圈的交易所。 */
export type ViewEntry = { view: SavedView; backed: boolean }

/**
 * 品种搜索左栏列哪些已保存视图（#722，产品稿「路线」：点了没反应的入口先藏起来）。
 * 「有数据源支撑」= 已连数据源拉回的品种目录里，至少一个品种的交易所在这个视图圈的交易所里；不圈交易所的（全部）总算有。
 * 正式构建只列有支撑的；开发构建全列，没支撑的由界面标「无数据源」（开发时只连模拟行情，交易所是 sim，不藏才能看到全部视图）。
 */
export function visibleViews(
  isProd: boolean,
  instruments: readonly { venue: string }[],
  views: readonly SavedView[] = SAVED_VIEWS,
): ViewEntry[] {
  const venues = new Set(instruments.map((instrument) => instrument.venue))
  const entries = views.map((view) => ({
    view,
    backed: !view.venues?.length || view.venues.some((id) => venues.has(id)),
  }))
  return isProd ? entries.filter((entry) => entry.backed) : entries
}
