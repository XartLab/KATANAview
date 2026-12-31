// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo, useState } from 'react'
import { z } from 'zod'
import { useLibraryView } from './adapters/board-cell'
import { SealBoardView } from './adapters/SealBoardView'
import { SealBookView } from './adapters/SealBookView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { sealRowOf, type SealMetric, type SealSort } from './seal-book-model'
import { thinTenths } from './seal-hold-model'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 封板盘口件（SealBook，#2768）的目录登记：数据集 cn.seals（涨停池、跌停池的五档修正）。params 绑数据模型的 /params
// （view 画法、thin 「封得牢吗」的门槛、side 池子、metric 封单额或量、sort 排序），件里的切换整个写回去（渲染器给 setParams）；点一行把品种写进联动组。
// 重新取数（每 10 秒刷新、联动组换了品种）时 rows 先变回 undefined：留着上一份接着画，列表不卸载，滚到哪还在哪、点过的行不跳回顶上
// （#2768 走查：点一行联动后列表跳回第一行）；第一次取的时候才写「正在载入」。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的，Agent 照抄「封板盘口」的定义就行。

const SealBookApi = {
  name: 'SealBook',
  schema: z.object({ rows: DynamicValueSchema, params: DynamicValueSchema }).strict(),
} satisfies ComponentApi

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function createSealBookComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(SealBookApi, ({ props }) => {
      const View = useLibraryView() ? SealBoardView : SealBookView
      // 由 props 推导的状态在渲染时调整（React 文档的写法），不在渲染里写 ref。
      const [kept, setKept] = useState<unknown>(props.rows)
      if (props.rows !== undefined && props.rows !== kept) setKept(props.rows)
      const shown = props.rows ?? kept
      const table = useMemo(() => tableData(shown), [shown])
      const rows = useMemo(() => table.rows.flatMap((row) => sealRowOf(row) ?? []), [table])
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write =
        typeof setParams === 'function'
          ? (key: string) => (value: string) => (setParams as (next: unknown) => void)({ ...params, [key]: value })
          : () => undefined
      const source = (shown as { source?: { incomplete?: unknown } } | null | undefined)?.source
      const sort = plainText(params.sort)
      return (
        <TableLoading pending={shown === undefined} fetching={env.fetching} onRetry={env.retry}>
          <View
            rows={rows}
            reason={table.reason}
            asOf={num((shown as { asOf?: unknown } | null | undefined)?.asOf)}
            incomplete={typeof source?.incomplete === 'string' ? source.incomplete : undefined}
            view={plainText(params.view) === 'list' ? 'list' : 'hold'}
            onView={write('view')}
            thin={thinTenths(params.thin)}
            onThin={(tenths) => write('thin')?.(String(tenths))}
            side={plainText(params.side) === 'down' ? 'down' : 'up'}
            onSide={write('side')}
            metric={(plainText(params.metric) === 'qty' ? 'qty' : 'amount') satisfies SealMetric}
            onMetric={write('metric')}
            sort={(sort === 'first' || sort === 'streak' || sort === 'event' ? sort : 'seal') satisfies SealSort}
            onSort={write('sort')}
            onPick={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
