// SPDX-License-Identifier: AGPL-3.0-only
// 模拟市场的出口（@katanaview/market/sim）：只给开发与测试（决策记录 0009）。
export { SIM_EPOCH, type SimInstrument } from './minute'
export { simDepth } from './depth'
export { SimOrderQueue } from './live-orders'
export { simTrades } from './trades'
export {
  simInstrumentByRef,
  SIM_EX_RIGHTS_DATE,
  SIM_INSTRUMENTS,
  SIM_VENUES,
  simBars,
  simFactors,
  simTimeframes,
} from './sim-market'
export { happenedBy, simPoolRows } from './cn-pool-rows'
export { createSimFeed, loadSimDirectory, subscribeSimQuotes, type SimClock } from './sim-feed'
export { SIM_MOVERS, querySimDataset, simDatasetSpecs } from './dataset'
export { isSimCnPool, querySimCnPool, simCnPoolSpecs, simTradeDate } from './cn-pools'
export { isSimCnDragonTiger, querySimCnDragonTiger, simCnDragonTigerSpecs } from './cn-dragon-tiger'
export { isSimCnChanges, querySimCnChanges, simCnChangesSpecs } from './cn-changes'
export { isSimCnBoards, querySimCnBoards, simCnBoardSpecs } from './cn-boards'
export { isSimCnAttention, querySimCnAttention, simCnAttentionSpecs } from './cn-attention'
export { isSimCnIntraday, querySimCnIntraday, simCnIntradaySpecs, simTwoMarketCum } from './cn-intraday'
export { isSimCnPremarket, querySimCnPremarket, simCnPremarketSpecs, simLatestAnnouncements } from './cn-premarket'
export {
  isSimCnSnapshot,
  querySimCnSnapshot,
  simCnSnapshotRows,
  simCnIndexRows,
  simCnSnapshotSpecs,
} from './cn-snapshot'
export { isSimCnAdjustFactors, querySimCnAdjustFactors, simCnAdjustFactorSpecs } from './cn-adjust-factors'
export { createSimDataSource, simInstrumentId } from './standard'
export { isSimCnHistory, querySimCnHistory, simCnHistorySpecs, simSentimentHistory } from './cn-history'
export { isSimCnMarketStats, querySimCnMarketStats, simCnMarketStatsSpecs } from './cn-market-stats'
export { isSimCnNearLimit, querySimCnNearLimit, simCnNearLimitSpecs } from './cn-near-limit'
export { isSimCnReview, querySimCnReview, simCnReviewSpecs } from './cn-review'
export { isSimCnBoardIntraday, querySimCnBoardIntraday, simCnBoardIntradaySpecs } from './cn-board-intraday'
export { isSimCnFormula, querySimCnFormula, simCnFormulaSpecs } from './cn-formulas'
export { isSimCnFinancials, querySimCnFinancials, simCnFinancialsSpecs, simFinancialRows } from './cn-financials'
export type { SimAshareRows, SimChangeEvent } from './ashare-rows'
// 本机服务的开发入口（不依赖图表包）按这几个类型实现模拟数据源，经市场包的出口拿。
export type { Bar, BarsRequest, BarsSubscription } from '@katanaview/chart/datafeed'
export { simAbnormalRows } from './cn-abnormal'
export {
  isSimCnAuctionBase,
  querySimCnAuctionBase,
  querySimCnAuctionScored,
  simCnAuctionBaseSpecs,
} from './cn-auction-base'
export { isSimCnSignals, querySimCnSignals, simCnSignalSpecs } from './cn-signals'
