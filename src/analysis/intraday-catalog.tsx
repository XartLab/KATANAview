// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo, useState } from 'react'
import { z } from 'zod'
import { IntradaySignalsView } from './adapters/IntradaySignalsView'
import { QuotesGridView } from './adapters/QuotesGridView'
import { SpeedBoardView } from './adapters/SpeedBoardView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { parseKinds, parsePicks } from './intraday-model'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 盘中异动、涨速 / 跌速、行情明细三件（#2689）的目录登记。参数一项一个属性、各绑 /params/<名字>（绑整个 /params 收不到子路径的更新）。
// 只给内置工具用，不进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）：Agent 要这些数用 Table 配 query。

const VALUE = DynamicValueSchema
const PARAM = DynamicStringSchema.optional()

const IntradaySignalsApi = {
  name: 'IntradaySignals',
  schema: z.object({ rows: VALUE, feed: VALUE.optional(), view: PARAM, picks: PARAM, kinds: PARAM }).strict(),
} satisfies ComponentApi

const SpeedBoardApi = {
  name: 'SpeedBoard',
  schema: z.object({ rows: VALUE, direction: z.enum(['up', 'down']) }).strict(),
} satisfies ComponentApi

const QuotesGridApi = {
  name: 'QuotesGrid',
  schema: z.object({ rows: VALUE, venue: PARAM, sort: PARAM, order: PARAM }).strict(),
} satisfies ComponentApi

/** 绑到数据模型路径的属性，渲染器给一个 set<名字>（A2UI 的 generic-binder）；没有就是 undefined。 */
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}

/** 重新取数时先变回 undefined：留着上一份接着画，滚到哪还在哪。 */
function useKept(value: unknown): unknown {
  const [kept, setKept] = useState(value)
  if (value !== undefined && value !== kept) setKept(value)
  return value ?? kept
}

/** 表的时刻与「不全」的原因。 */
const headOf = (value: unknown): { asOf: number | null; incomplete: string | null } => {
  const table = value as { asOf?: unknown; source?: { incomplete?: unknown } } | null | undefined
  const incomplete = table?.source?.incomplete
  return {
    asOf: typeof table?.asOf === 'number' ? table.asOf : null,
    incomplete: typeof incomplete === 'string' && incomplete ? incomplete : null,
  }
}

export function createIntradayComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  const link = (symbol: string) => env.link('symbol', symbol)
  return [
    createComponentImplementation(IntradaySignalsApi, ({ props }) => {
      const rows = useKept(props.rows)
      const moves = useKept(props.feed)
      const data = useMemo(() => tableData(rows), [rows])
      const feed = useMemo(() => (moves === undefined ? null : tableData(moves)), [moves])
      const kinds = plainText(props.kinds)
      return (
        <TableLoading pending={rows === undefined} fetching={env.fetching} onRetry={env.retry} fill>
          <IntradaySignalsView
            data={data}
            feed={feed}
            view={plainText(props.view) === 'feed' ? 'feed' : 'signals'}
            picks={parsePicks(props.picks)}
            kinds={useMemo(() => parseKinds(kinds), [kinds])}
            {...headOf(rows)}
            onView={setter(props, 'setView')}
            onPicks={setter(props, 'setPicks')}
            onKinds={setter(props, 'setKinds')}
            onLink={link}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(SpeedBoardApi, ({ props }) => {
      const rows = useKept(props.rows)
      const data = useMemo(() => tableData(rows), [rows])
      return (
        <TableLoading pending={rows === undefined} fetching={env.fetching} onRetry={env.retry} fill>
          <SpeedBoardView
            data={data}
            direction={props.direction}
            asOf={headOf(rows).asOf}
            onLink={link}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(QuotesGridApi, ({ props }) => {
      const rows = useKept(props.rows)
      const data = useMemo(() => tableData(rows), [rows])
      return (
        <TableLoading pending={rows === undefined} fetching={env.fetching} onRetry={env.retry} fill>
          <QuotesGridView
            data={data}
            venue={plainText(props.venue) || 'all'}
            sort={props.sort}
            order={props.order}
            asOf={headOf(rows).asOf}
            onVenue={setter(props, 'setVenue')}
            onSort={setter(props, 'setSort')}
            onOrder={setter(props, 'setOrder')}
            onLink={link}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
  ]
}
