// SPDX-License-Identifier: AGPL-3.0-only
import {
  agentDatasetHealth,
  listAgentDatasets,
  lookupAgentSymbol,
  readAgentDataset,
  type AgentDataset,
  type AgentDatasetsContext,
  type DatasetHealth,
  type DatasetRead,
  type SymbolLookup,
} from '@katanaview/market/agent-datasets'
import { viewsFor } from '../analysis/shapes'
import { now } from '../connections/clock'
import { openSourceIds } from '../connections/connect/connection'
import { datasetTrust } from '../connections/agent/agent-trust'
import { serviceSources } from '../connections/sources/service-sources'
import { datasetCandidates, datasetProvider } from '../connections/sources/sources'
import type { ConsoleController } from '../workspace/store'
import { agentTime } from '../time/format'

// Agent 读数据集（#713、#2378、#2773）：和分析组件的 query 取的是同一份（本机服务登记的数据集，按「数据集来源」里选的来源，#450）。
// 结果怎么成形（截断、外部内容的分隔、带编号来源与数据时刻、代码归一、交易日新鲜度）在市场包的 agent-datasets.ts，
// 本机服务在无人值守运行里直接执行这四个工具时用的是同一份（决策记录 0064）；这里只给页面这一边的上下文：
// 服务报的数据源、连接窗里开着的连接与「数据集来源」的选择、数据集的可信度（agent-trust.ts）、形状能画的组件（analysis/shapes.ts）、显示时区。
// 同一份上下文也同步给服务（dataset-sources-sync.ts），服务按它取数。

export type { AgentDataset, DatasetHealth, DatasetRead, SymbolLookup }

/** 页面这一边的上下文：取数走页面连着的服务数据源；controller 不给时（只列数据集）不需要选择。 */
export function pageDatasetsContext(controller?: ConsoleController): AgentDatasetsContext {
  const prefs = controller?.store.state.prefs
  const open = prefs ? openSourceIds(prefs.connections) : []
  return {
    infos: serviceSources.infos(),
    candidates: (id) => datasetCandidates(id, open),
    provider: (id) => datasetProvider(id, open, prefs?.datasetSources),
    trust: datasetTrust,
    views: viewsFor,
    // 时区名只跟显示时区有关，跟时刻无关（agentTime 的 zone）。
    zone: agentTime(0).zone,
    now,
  }
}

/** 服务报过的全部数据集（同一个编号由几个来源提供时只列一次）。 */
export const listDatasets = (): AgentDataset[] => listAgentDatasets(pageDatasetsContext())

/** 取一张表。没有连接提供、取不到时回 ok: false 和原因，不回空表冒充。 */
export const readDataset = (
  controller: ConsoleController,
  id: string,
  params: Record<string, unknown> = {},
): Promise<DatasetRead> => readAgentDataset(pageDatasetsContext(controller), id, params)

/** 按品种查遍全部带代码列的数据集（#2773，TSP H02）。 */
export const lookupSymbol = (controller: ConsoleController, symbol: string): Promise<SymbolLookup> =>
  lookupAgentSymbol(pageDatasetsContext(controller), symbol)

/** 每个数据集的健康（#2773，TSP H07）。 */
export const datasetHealth = (controller: ConsoleController): Promise<DatasetHealth> =>
  agentDatasetHealth(pageDatasetsContext(controller))
