// SPDX-License-Identifier: AGPL-3.0-only
import type { JsonValue, QueryTable } from '@katana/widget-sdk'
import type { HostApi } from '@katana/widget-sdk/host'
import { datasetProvider, sourceFor } from '../../connections/sources'
import { isPanelKind } from '../catalog'
import { askAgent } from '../kit/ask-agent'
import type { PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { mergeParams, parseParams } from './widget-params'

// 宿主给部件的接口的实现（决策记录 0053）：数只来自数据集与平台函数（0011、0030），改面板只经 ctx.dispatch（0003），
// 没有下单、账户、密钥，也不把父页的任何对象交出去。每个方法的参数在 realm 里已经验过（packages/widget-sdk/src/host/realm.ts）。

export type WidgetApiDeps = {
  host: PanelHost
  /** 面板现在的上下文（每次渲染都是新的，读最新的）。 */
  ctx: () => PanelContext
  /** 现在开着的数据源连接与每个数据集选定的来源（个人偏好）。 */
  connections: () => readonly string[]
  choices: () => Readonly<Record<string, string>>
  /** 部件要的高度。 */
  resize: (height: number) => void
}

/** 数据集的表原样转给部件：只留 JSON（丢掉 undefined），单位是 % 的列不换算，字段说明里写着单位。 */
const toJson = <T>(value: T): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

export function createWidgetApi(deps: WidgetApiDeps): HostApi {
  return {
    async query(dataset, params, signal) {
      const provider = datasetProvider(dataset, deps.connections(), deps.choices())
      if (!provider) throw new Error(`没有连接提供数据集 ${dataset}`)
      const table = await provider.query(dataset, params, signal)
      return {
        name: provider.spec.name,
        fields: toJson(provider.spec.fields),
        asOf: table.asOf,
        availableAt: table.availableAt,
        source: toJson(table.source),
        rows: toJson(table.rows) as JsonValue[],
      } satisfies QueryTable
    },
    async call(call, signal) {
      const { symbol, interval, count } = call.args
      const source = sourceFor(symbol, deps.connections())
      if (!source) throw new Error(`没有连接提供 ${symbol} 的行情`)
      const bars = await source.feed().getBars({ symbol, interval, limit: count, signal })
      return bars.slice(-count).map((bar) => bar.close)
    },
    setParams(patch) {
      const ctx = deps.ctx()
      const text = mergeParams(parseParams(ctx.settings.params), patch)
      const result = ctx.dispatch({ type: 'set', key: 'params', value: text })
      if (!result.ok) throw new Error(result.message)
    },
    openPanel(kind) {
      if (!isPanelKind(kind)) throw new Error(`没有这种面板：${String(kind)}`)
      const result = deps.host.showPanel(kind)
      if (!result.ok) throw new Error(result.message)
    },
    askAgent(text) {
      const ctx = deps.ctx()
      const result = askAgent(deps.host, ctx.openDialog, text)
      if (!result.ok) throw new Error(result.message)
    },
    resize: (height) => deps.resize(height),
  }
}
