// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { IntradaySignalsView, type FeedKind } from './adapters/IntradaySignalsView'
import { QuotesGridView } from './adapters/QuotesGridView'
import { SpeedBoardView } from './adapters/SpeedBoardView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { parsePicks } from './intraday-model'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 盘中异动聚合、5 分钟涨速、行情明细三个件（#2689）的目录登记：IntradaySignals（cn.intradaySignals 加时间流 cn.changes）、
// SpeedBoard（cn.speed）、QuotesGrid（cn.snapshot）。参数一项一个属性、各绑 /params/<名字>（同 RpsBoard：绑整个 /params 收不到子路径的更新）。
// 只给内置工具用，属性不写说明，不进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY；说明有字数上限）；Agent 要这些数用 Table 配 query 就够。

const VALUE = DynamicValueSchema
const PARAM = DynamicStringSchema.optional()

const IntradaySignalsApi = {
  name: 'IntradaySignals',
  schema: z
    .object({
      rows: VALUE,
      feed: VALUE.optional(),
      view: PARAM,
      picks: PARAM,
      kind: PARAM,
      note: z.string().optional(),
    })
    .strict(),
} satisfies ComponentApi

const SpeedBoardApi = {
  name: 'SpeedBoard',
  schema: z.object({ rows: VALUE, direction: z.enum(['up', 'down']), note: z.string().optional() }).strict(),
} satisfies ComponentApi

const QuotesGridApi = {
  name: 'QuotesGrid',
  schema: z.object({ rows: VALUE, venue: PARAM, sort: PARAM, order: PARAM, note: z.string().optional() }).strict(),
} satisfies ComponentApi

/** 绑到数据模型路径的属性，渲染器给一个 set<名字>（A2UI 的 generic-binder）；没有就是 undefined。 */
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}

/** 取数结果里 source.incomplete 写的原因（表不全时）；没有是 null。 */
const incompleteOf = (value: unknown): string | null => {
  const source = (value as { source?: { incomplete?: unknown } } | null)?.source
  return typeof source?.incomplete === 'string' && source.incomplete ? source.incomplete : null
}

const FEED_KINDS: readonly FeedKind[] = ['all', 'limit', 'up', 'down', 'volume']

export function createIntradayComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  const link = (symbol: string) => env.link('symbol', symbol)
  return [
    createComponentImplementation(IntradaySignalsApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const feed = useMemo(() => (props.feed === undefined ? null : tableData(props.feed)), [props.feed])
      const kind = plainText(props.kind) as FeedKind
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry} fill>
          <IntradaySignalsView
            data={data}
            feed={feed}
            view={plainText(props.view) === 'feed' ? 'feed' : 'signals'}
            picks={parsePicks(props.picks)}
            kind={FEED_KINDS.includes(kind) ? kind : 'all'}
            incomplete={incompleteOf(props.rows)}
            footnote={props.note}
            onView={setter(props, 'setView')}
            onPicks={setter(props, 'setPicks')}
            onKind={setter(props, 'setKind')}
            onLink={link}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(SpeedBoardApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry} fill>
          <SpeedBoardView
            data={data}
            direction={props.direction}
            onLink={link}
            actions={env.rowActions}
            footnote={props.note}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(QuotesGridApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry} fill>
          <QuotesGridView
            data={data}
            venue={plainText(props.venue) || 'all'}
            sort={props.sort}
            order={props.order}
            onVenue={setter(props, 'setVenue')}
            onSort={setter(props, 'setSort')}
            onOrder={setter(props, 'setOrder')}
            onLink={link}
            actions={env.rowActions}
            footnote={props.note}
          />
        </TableLoading>
      )
    }),
  ]
}
