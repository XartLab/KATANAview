// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 返回给 Agent 的结果与说明，不是界面文案（同 analysis/agent-guide.ts） */
import { openSourceIds } from '../connections/connection'
import {
  shapeOfSpec,
  type DatasetRow,
  type DatasetShape,
  type DatasetSpec,
  type DatasetTable,
} from '@katanaview/market/wire/dataset'
import { viewsFor } from '../analysis/shapes'
import { datasetTrust, type Trust } from '../connections/agent-trust'
import { serviceSources } from '../connections/service-sources'
import { datasetProvider } from '../connections/sources'
import type { ConsoleController } from '../workspace/store'
import { wrapExternal } from './external-text'

// Agent 读数据集（#713）：和分析组件的 query 取的是同一份（本机服务登记的数据集，按「数据集来源」里选的来源，#450）。
// 每个数据集带 trust（connections/agent-trust.ts）：platform 的原样给行；external 的（新闻、经济日历、网页……）
// 整张表写成文本、用分隔包起来交出去（external-text.ts），并且之后的改动一律先问（gate.ts）。

export type AgentDataset = {
  id: string
  name: string
  trust: Trust
  fields: DatasetSpec['fields']
  params: DatasetSpec['params']
  /** 一行代表什么（决策记录 0058），没写的当 table。 */
  shape: DatasetShape
  /** 能画这种形状的组件：Agent 提工具时从这里挑，不为一个数据集要新组件。 */
  views: string[]
}

/** 服务报过的全部数据集（同一个编号由几个来源提供时只列一次）。 */
export function listDatasets(): AgentDataset[] {
  const seen = new Map<string, AgentDataset>()
  for (const info of serviceSources.infos())
    for (const spec of info.datasets ?? [])
      if (!seen.has(spec.id))
        seen.set(spec.id, {
          id: spec.id,
          name: spec.name,
          trust: datasetTrust(spec.id),
          fields: spec.fields,
          params: spec.params,
          shape: shapeOfSpec(spec),
          views: viewsFor(shapeOfSpec(spec)),
        })
  return [...seen.values()]
}

type Meta = Pick<DatasetTable, 'dataset' | 'asOf' | 'availableAt' | 'source'> & { name: string }
export type DatasetRead =
  | (Meta & { ok: true; trust: 'platform'; rows: DatasetRow[] })
  /** 外部内容：行不单给，整张表在 content 里，用分隔包着。 */
  | (Meta & { ok: true; trust: 'external'; content: string })
  | { ok: false; message: string }

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** 取一张表。没有连接提供、取不到时回 ok: false 和原因，不回空表冒充。 */
export async function readDataset(
  controller: ConsoleController,
  id: string,
  params: Record<string, unknown> = {},
): Promise<DatasetRead> {
  const { connections, datasetSources } = controller.store.state.prefs
  const provider = typeof id === 'string' ? datasetProvider(id, openSourceIds(connections), datasetSources) : null
  if (!provider) return { ok: false, message: `没有连接提供数据集 ${String(id)}` }
  let table: DatasetTable
  try {
    table = await provider.query(id, params, new AbortController().signal)
  } catch (error) {
    return { ok: false, message: reasonOf(error) }
  }
  const meta: Meta = {
    dataset: table.dataset,
    name: provider.spec.name,
    asOf: table.asOf,
    availableAt: table.availableAt,
    source: table.source,
  }
  if (datasetTrust(id) === 'platform') return { ok: true, trust: 'platform', ...meta, rows: table.rows }
  const content = table.rows.map((row) => JSON.stringify(row)).join('\n')
  return { ok: true, trust: 'external', ...meta, content: wrapExternal(id, content) }
}
