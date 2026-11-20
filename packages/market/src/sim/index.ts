// SPDX-License-Identifier: AGPL-3.0-only
// 模拟市场的出口（@katanaview/market/sim）：只给开发与测试（决策记录 0009）。
export { SIM_EPOCH, type SimInstrument } from './minute'
export { SIM_EX_RIGHTS_DATE, SIM_INSTRUMENTS, SIM_VENUES, simBars, simFactors, simTimeframes } from './sim-market'
export { createSimFeed, loadSimDirectory, subscribeSimQuotes, type SimClock } from './sim-feed'
export { SIM_MOVERS, querySimDataset, simDatasetSpecs } from './dataset'
export { isSimCnPool, querySimCnPool, simCnPoolSpecs } from './cn-pools'
export { isSimCnDragonTiger, querySimCnDragonTiger, simCnDragonTigerSpecs } from './cn-dragon-tiger'
export { isSimCnChanges, querySimCnChanges, simCnChangesSpecs } from './cn-changes'
export { isSimCnBoards, querySimCnBoards, simCnBoardSpecs } from './cn-boards'
export { isSimCnPremarket, querySimCnPremarket, simCnPremarketSpecs } from './cn-premarket'
export { isSimCnSnapshot, querySimCnSnapshot, simCnSnapshotSpecs } from './cn-snapshot'
export { createSimDataSource, simInstrumentId } from './standard'
export { isSimCnHistory, querySimCnHistory, simCnHistorySpecs } from './cn-history'
