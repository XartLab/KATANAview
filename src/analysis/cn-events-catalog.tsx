// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { focusDay } from '@katanaview/market/cn-events'
import { useMemo, useState } from 'react'
import { z } from 'zod'
import { CnEventsView } from './adapters/CnEventsView'
import { eventsOf } from './cn-events-model'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// A 股事件日历件（CnEvents，#2699，复盘吧 Z44 / Z68）的目录登记：数据集 cn.events（wire/cn/events.ts）。
// date 绑联动组的 /tradeDate（空串是没选，锚定北京时间今天），watchlist 绑 /watchlist（自选的票置顶标出），
// params 绑 /params（view 周 / 列表、kinds 选中的类别、focus 看板一格只看 today 或 next），件里的切换整个写回去（渲染器给 setParams）。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件只给内置工具用（agent-guide.ts 的 BUILT_IN_ONLY）。

const VALUE = DynamicValueSchema
const TRADE_DATE = /^\d{4}-\d{2}-\d{2}$/
const BEIJING = 8 * 3_600_000

const CnEventsApi = {
  name: 'CnEvents',
  schema: z
    .object({
      rows: VALUE,
      date: VALUE.optional(),
      watchlist: VALUE.optional(),
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

export function createCnEventsComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(CnEventsApi, ({ props }) => {
      // 没选交易日时锚定今天（北京时间）：打开时取一次，不在渲染里取时间。
      const [opened] = useState(() => Date.now())
      const picked = plainText(props.date)
      const anchor = TRADE_DATE.test(picked) ? picked : new Date(opened + BEIJING).toISOString().slice(0, 10)
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write =
        typeof setParams === 'function'
          ? (key: string) => (value: unknown) => (setParams as (next: unknown) => void)({ ...params, [key]: value })
          : undefined
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const rows = useMemo(() => eventsOf(data.rows), [data.rows])
      const source = (props.rows as { source?: { incomplete?: unknown } } | null | undefined)?.source
      const focusText = plainText(params.focus)
      const focus = focusText === 'today' || focusText === 'next' ? focusText : null
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <CnEventsView
            rows={rows}
            anchor={anchor}
            watchlist={strings(props.watchlist)}
            view={plainText(params.view) === 'list' ? 'list' : 'week'}
            kinds={strings(params.kinds)}
            focus={focus}
            focusDay={focus === null ? null : focusDay(anchor, focus)}
            reason={data.reason}
            stale={data.stale}
            incomplete={typeof source?.incomplete === 'string' ? source.incomplete : null}
            onView={write?.('view')}
            onKinds={write?.('kinds')}
            onLink={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
