// SPDX-License-Identifier: AGPL-3.0-only
import {
  activeView,
  applyView,
  SAVED_VIEWS,
  SIM_VENUE,
  type SavedView,
  type SymbolFilter,
} from '@katanaview/market/catalog'
import { SERVICE_PREFIX } from '../../connections/sources/service-sources'
import type { DirectoryState } from '../../connections/sources/data-sources'

/**
 * 点「无数据源」添加连接时预选哪个提供方：本机服务报的数据源里，声明的交易所和这个视图圈的交易所有交集的第一个（A 股视图 → ashare）；
 * 模拟行情不算。美股优先提供全市场目录的 Alpaca，BIT 只列账户配置和持有的品种。
 */
export function providerForView(
  view: SavedView,
  sources: readonly { id: string; venues: readonly string[] }[],
): string | undefined {
  // 模拟行情声明了所有交易所的历史，但它不是这些交易所的数据源，不当提供方推荐。
  const matching = sources.filter(
    (source) => !source.venues.includes(SIM_VENUE.id) && view.venues?.some((venue) => source.venues.includes(venue)),
  )
  const found = matching.find((source) => source.id === SERVICE_PREFIX + 'alpaca') ?? matching[0]
  return found?.id.slice(SERVICE_PREFIX.length)
}

/** 品种搜索左栏的一项已保存视图；backed：已连数据源的品种目录里有它圈的交易所。 */
export type ViewEntry = { view: SavedView; backed: boolean }

/** 目录还在拉取或拉取失败都不同于缺连接。用服务声明的场所匹配，不能拿模拟源代替行情源。 */
export function viewDirectoryState(
  view: SavedView,
  sources: readonly { id: string; venues: readonly string[] }[],
  directory: Pick<DirectoryState, 'pending' | 'sources' | 'failures'> | null,
) {
  if (!directory) return undefined
  const matches = (ids: readonly string[]) =>
    providerForView(
      view,
      sources.filter((item) => ids.includes(item.id)),
    )
  if (matches(directory.pending ?? [])) return 'loading'
  if (matches(directory.failures.map((failure) => failure.source))) return 'error'
  return matches(directory.sources) ? 'empty' : undefined
}

/**
 * 品种搜索左栏列哪些已保存视图（#722，产品稿「路线」：点了没反应的入口先藏起来）。
 * 「有数据源支撑」= 已连数据源拉回的品种目录里，至少一个品种的交易所在这个视图圈的交易所里；不圈交易所的（全部）总算有。
 * 正式构建也列出可以当场开启或配置的行情源。没有数据、也没法接入的市场只在开发时列出。
 */
export function visibleViews(
  isProd: boolean,
  instruments: readonly { venue: string }[],
  views: readonly SavedView[] = SAVED_VIEWS,
  sources: readonly { id: string; venues: readonly string[] }[] = [],
): ViewEntry[] {
  const venues = new Set(instruments.map((instrument) => instrument.venue))
  const entries = views.map((view) => ({
    view,
    backed: !view.venues?.length || view.venues.some((id) => venues.has(id)),
  }))
  return isProd ? entries.filter((entry) => entry.backed || providerForView(entry.view, sources)) : entries
}

/**
 * 品种搜索实际按哪个筛选搜（#1285）：当前视图（筛选正好是某个已保存视图）不在 views 里时——正式构建里它圈的交易所的
 * 数据源断了，视图被藏起来——按「全部」搜，免得筛选还生效、列表变空。存的选择不改：数据源回来、视图又列出来时照原视图。
 * 不是哪个视图的自定义筛选照原样。
 */
export function effectiveFilter(filter: SymbolFilter, views: readonly ViewEntry[]): SymbolFilter {
  const id = activeView(filter)
  return id !== null && !views.some((entry) => entry.view.id === id) ? applyView('all') : filter
}
