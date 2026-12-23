// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 返回给 Agent 的结果与说明，不是界面文案（同 analysis/agent-guide.ts） */
import { openSourceIds } from '../connections/connect/connection'
import {
  shapeOfSpec,
  type DatasetRow,
  type DatasetShape,
  type DatasetSpec,
  type DatasetTable,
} from '@katanaview/market/wire/dataset'
import { viewsFor } from '../analysis/shapes'
import { datasetTrust, type Trust } from '../connections/agent/agent-trust'
import { serviceSources } from '../connections/sources/service-sources'
import { datasetProvider } from '../connections/sources/sources'
import type { ConsoleController } from '../workspace/store'
import { agentTime } from '../time/format'
import { wrapExternal } from './external-text'
import { MAX_RESULT_CHARS, rowsThatFit } from './result-limit'

// Agent 读数据集（#713）：和分析组件的 query 取的是同一份（本机服务登记的数据集，按「数据集来源」里选的来源，#450）。
// 每个数据集带 trust（connections/agent-trust.ts）：platform 的原样给行；external 的（新闻、经济日历、网页……）
// 整张表写成文本、用分隔包起来交出去（external-text.ts），并且之后的改动一律先问（gate.ts）。
// 一个通用的 datasets.list / datasets.read（#2378），不按数据集各写一个：新数据集进服务的清单就自动能读。
// 每次返回都带数据集 id、来源、数据时刻（产品底线：Agent 输出是带来源的建议）；行太多时在这里按行截断并写明还有多少行
// （result-limit.ts），不让 builtin-tools.ts 在 JSON 中间一刀切断。

export type AgentDataset = {
  id: string
  name: string
  trust: Trust
  fields: DatasetSpec['fields']
  params: DatasetSpec['params']
  /** 刷新方式：推送、定时几秒、只取一次。 */
  refresh: DatasetSpec['refresh']
  /** 来源：提供方、是不是官方接口、一句说明。Agent 回答时引用它。 */
  origin: DatasetSpec['origin']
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
          trust: datasetTrust(spec.id, spec.fields),
          fields: spec.fields,
          params: spec.params,
          refresh: spec.refresh,
          origin: spec.origin,
          shape: shapeOfSpec(spec),
          views: viewsFor(shapeOfSpec(spec)),
        })
  return [...seen.values()]
}

/**
 * 出处与数据时刻：asOf 是这份数据描述的那一刻、availableAt 是什么时候拿得到（毫秒时间戳），zone 是界面显示用的时区名
 * （同 agentTime，给 Agent 读回的时刻保持时间戳另带时区）。rowCount 是这次交回的行数、totalRows 是表里一共多少行；
 * 放不下预算时 truncated 写明少了几行。
 */
type Meta = Pick<DatasetTable, 'dataset' | 'asOf' | 'availableAt' | 'source'> & {
  name: string
  origin: DatasetSpec['origin']
  zone: string
  rowCount: number
  totalRows: number
  truncated?: { omittedRows: number; note: string }
}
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
  const total = table.rows.length
  const build = (kept: number): DatasetRead => {
    const rows = kept === total ? table.rows : table.rows.slice(0, kept)
    const omitted = total - kept
    const meta: Meta = {
      dataset: table.dataset,
      name: provider.spec.name,
      origin: provider.spec.origin,
      asOf: table.asOf,
      availableAt: table.availableAt,
      zone: agentTime(table.asOf).zone,
      source: table.source,
      rowCount: kept,
      totalRows: total,
      ...(omitted > 0
        ? {
            truncated: {
              omittedRows: omitted,
              // 给模型看的字，英文（同工具说明）。不承诺「再读一次就能读到」：有的数据集没有更小的参数，剩下的行读不到。
              note: `Result too long: only the first ${kept} of ${total} rows are included, ${omitted} rows are left out. Answer from the rows given and say you only saw the first ${kept} rows; do not assume the rest can be read.`,
            },
          }
        : {}),
    }
    if (datasetTrust(id, provider.spec.fields) === 'platform') return { ok: true, trust: 'platform', ...meta, rows }
    // 外部内容整张表是一个字符串，按行拼好再用分隔包起来。
    const content = rows.map((row) => JSON.stringify(row)).join('\n')
    return { ok: true, trust: 'external', ...meta, content: wrapExternal(id, content) }
  }
  // 截在行与行之间，结束分隔不会被切掉。rowsThatFit 按每行自己的 JSON 字数估预算，是头一个估计；真正交出去的是整个结果的 JSON.stringify：
  // 外部内容拼成一个字符串后，引号与换行转义会变长，所以按序列化后的长度核对，超了就按比例再减，直到放得下
  // （builtin-tools.ts 的 slice 是兜底，切到的话 content 最后的结束分隔会丢）。
  let kept = rowsThatFit(table.rows)
  let result = build(kept)
  for (let length = JSON.stringify(result).length; kept > 0 && length > MAX_RESULT_CHARS;) {
    kept = Math.min(kept - 1, Math.floor((kept * MAX_RESULT_CHARS) / length) - 1)
    kept = Math.max(kept, 0)
    result = build(kept)
    length = JSON.stringify(result).length
  }
  return result
}
