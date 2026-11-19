// SPDX-License-Identifier: AGPL-3.0-only
import { accountsSpec } from './accounts/spec'
import { alertsSpec } from './alerts/spec'
import { inboxSpec } from './inbox/spec'
import { aliceSessionSpec } from './alice-session/spec'
import { analysisSpec } from './analysis/spec'
import { allPricesSpec } from './all-prices/spec'
import { backtestSpec } from './backtest/spec'
import { editorSpec } from './editor/spec'
import { bidAskSpec } from './bid-ask-tape/spec'
import { bookDeltaSpec } from './book-delta/spec'
import { catalogItem, visibleCatalog, type CatalogEntry, type PanelKind } from './catalog'
import { chartSpec } from './chart/spec'
import { depthChartSpec } from './depth-chart/spec'
import { domSpec } from './dom/spec'
import { extensionWidgetSpec } from './extension-widget/spec'
import { externalWidgetSpec } from './external-widget/spec'
import { heatmapSpec } from './heatmap/spec'
import { helpSpec } from './help/spec'
import { journalSpec } from './journal/spec'
import { liquidityStatsSpec } from './liquidity-stats/spec'
import { logsSpec } from './logs/spec'
import { lossLimitsSpec } from './loss-limits/spec'
import { marketStatsSpec } from './market-stats/spec'
import { objectTreeSpec } from './object-tree/spec'
import { orderTicketSpec } from './order-ticket/spec'
import { ordersSpec } from './orders/spec'
import { positionsSpec } from './positions/spec'
import { rebalanceSpec } from './rebalance/spec'
import { replayTradingSpec } from './replay-trading/spec'
import { riskBoardSpec } from './risk-board/spec'
import { runCenterSpec } from './run-center/spec'
import { screenerSpec } from './screener/spec'
import { scriptScreenerSpec } from './script-screener/spec'
import { symbolDetailsSpec } from './symbol-details/spec'
import { tapeSpec } from './tape/spec'
import { tickerTapeSpec } from './ticker-tape/spec'
import { tradesSpec } from './trades/spec'
import { tradesLiquidationsSpec } from './trades-liquidations/spec'
import { volumeStatsSpec } from './volume-stats/spec'
import { watchlistSpec } from './watchlist/spec'
import { whiteboardSpec } from './whiteboard/spec'
import { UnbuiltBody } from './kit/UnbuiltBody'
import type { PanelSpec } from './kit/types'

// 已实装骨架的面板在这里登记；目录里其余条目都走统一的「未实装」卡（写功能名、参照来源，不给假数据）。
const BUILT: readonly PanelSpec[] = [
  chartSpec,
  domSpec,
  tapeSpec,
  heatmapSpec,
  allPricesSpec,
  bidAskSpec,
  bookDeltaSpec,
  tradesLiquidationsSpec,
  volumeStatsSpec,
  liquidityStatsSpec,
  depthChartSpec,
  marketStatsSpec,
  watchlistSpec,
  symbolDetailsSpec,
  tickerTapeSpec,
  alertsSpec,
  logsSpec,
  helpSpec,
  journalSpec,
  analysisSpec,
  screenerSpec,
  scriptScreenerSpec,
  aliceSessionSpec,
  inboxSpec,
  accountsSpec,
  positionsSpec,
  rebalanceSpec,
  ordersSpec,
  tradesSpec,
  orderTicketSpec,
  replayTradingSpec,
  backtestSpec,
  editorSpec,
  lossLimitsSpec,
  riskBoardSpec,
  runCenterSpec,
  objectTreeSpec,
  externalWidgetSpec,
  extensionWidgetSpec,
  whiteboardSpec,
]
const BY_KIND = new Map(BUILT.map((spec) => [spec.kind, spec]))

const unbuiltSpecs = new Map<PanelKind, PanelSpec>()

export function isBuilt(kind: PanelKind): boolean {
  return BY_KIND.has(kind)
}

export function specFor(kind: PanelKind): PanelSpec {
  const built = BY_KIND.get(kind)
  if (built) return built
  let spec = unbuiltSpecs.get(kind)
  if (!spec) {
    spec = { kind, tabs: [], fields: [], Body: UnbuiltBody }
    unbuiltSpecs.set(kind, spec)
  }
  return spec
}

export function panelName(kind: PanelKind): string {
  return catalogItem(kind)?.name ?? kind
}

/** 「+ › 新面板」、替换面板、空格子选择用的目录：正式构建不列未实装的面板（#722）。 */
export const MENU_CATALOG: readonly CatalogEntry[] = visibleCatalog(import.meta.env.PROD, isBuilt)
