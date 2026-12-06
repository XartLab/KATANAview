// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { z } from 'zod'
import { SealBookView } from './adapters/SealBookView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { sealRowOf, type SealMetric, type SealSort } from './seal-book-model'
import { tableData } from './table-rows'

// 封板盘口件（SealBook，#2768）的目录登记：数据集 cn.seals（涨停池、跌停池的五档修正）。params 绑数据模型的 /params
// （side 池子、metric 封单额或量、sort 排序），件里的切换整个写回去（渲染器给 setParams）；点一行把品种写进联动组。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的，Agent 照抄「封板盘口」的定义就行。

const SealBookApi = {
  name: 'SealBook',
  schema: z.object({ rows: DynamicValueSchema, params: DynamicValueSchema }).strict(),
} satisfies ComponentApi

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function createSealBookComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(SealBookApi, ({ props }) => {
      const table = tableData(props.rows)
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write =
        typeof setParams === 'function'
          ? (key: string) => (value: string) => (setParams as (next: unknown) => void)({ ...params, [key]: value })
          : () => undefined
      const source = (props.rows as { source?: { incomplete?: unknown } } | null)?.source
      const sort = plainText(params.sort)
      return (
        <SealBookView
          rows={table.rows.flatMap((row) => sealRowOf(row) ?? [])}
          reason={table.reason}
          asOf={num((props.rows as { asOf?: unknown } | null)?.asOf)}
          incomplete={typeof source?.incomplete === 'string' ? source.incomplete : undefined}
          side={plainText(params.side) === 'down' ? 'down' : 'up'}
          onSide={write('side')}
          metric={(plainText(params.metric) === 'qty' ? 'qty' : 'amount') satisfies SealMetric}
          onMetric={write('metric')}
          sort={(sort === 'first' || sort === 'streak' || sort === 'event' ? sort : 'seal') satisfies SealSort}
          onSort={write('sort')}
          onPick={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
