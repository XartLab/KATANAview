// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringListSchema, DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { calendarMissing, parseCalendarRows } from '@katanaview/market/cn-calendar'
import { useMemo } from 'react'
import { z } from 'zod'
import { AshareCalendarView, type CalendarView } from './adapters/AshareCalendarView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { ReasonText } from '../ui/ReasonText'
import { TableLoading } from './views/TableLoading'

// A 股日历件（AshareCalendar，#2711）的目录登记：数据集 cn.calendar；date 绑联动组的 /tradeDate（选了早于今天的日子是往日回放），
// watched 绑 /watched（面板选的自选列表的品种，空的也不挡），view、kinds、only 各绑 /params 下自己的路径（决策记录 0039：点一行换了联动品种、
// 面板重建时选中的还在；一项一个属性，同 RpsBoard：绑整个 /params 时子路径改了件收不到更新）。mode 是 full（列表 + 周视图）或 next（只看次日）。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件只给内置工具用（agent-guide.ts 的 BUILT_IN_ONLY）。

const AshareCalendarApi = {
  name: 'AshareCalendar',
  schema: z
    .object({
      rows: DynamicValueSchema,
      date: DynamicStringSchema.optional(),
      watched: DynamicStringListSchema.optional(),
      mode: z.enum(['full', 'next']).optional(),
      view: DynamicStringSchema.optional(),
      kinds: DynamicStringListSchema.optional(),
      only: DynamicStringListSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi

const BEIJING = 8 * 3_600_000
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
const setter = (props: unknown, name: string) => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (set as (value: unknown) => void) : undefined
}

export function createCalendarComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(AshareCalendarApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const events = useMemo(() => parseCalendarRows(data.rows), [data.rows])
      // 「今天」用取数那一刻（服务的钟，回放与模拟行情下跟着服务走），不在渲染里取时间。
      const table = props.rows as { availableAt?: unknown; source?: { incomplete?: unknown } } | null | undefined
      const fetched = table?.availableAt
      // 六类里有几类没取到（表来源的 incomplete，#2718 Codex P2）：药丸标取数失败、空态写哪几类没取到，别把「取不到」画成「没有事件」。
      const incomplete = table?.source?.incomplete
      const missing = useMemo(() => calendarMissing(incomplete), [incomplete])
      const today = typeof fetched === 'number' ? new Date(fetched + BEIJING).toISOString().slice(0, 10) : ''
      const picked = plainText(props.date)
      const asOf = picked || today
      const watched = useMemo(() => new Set(strings(props.watched)), [props.watched])
      const setView = setter(props, 'setView')
      const setKinds = setter(props, 'setKinds')
      const setOnly = setter(props, 'setOnly')
      const view: CalendarView = plainText(props.view) === 'week' ? 'week' : 'list'
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          {/* 取不到（没有表、也就不知道今天是哪天）：只写原因。 */}
          {!asOf ? (
            <p className="kc-acal-empty" role="status">
              {data.reason ? <ReasonText reason={data.reason} /> : '—'}
            </p>
          ) : (
            <AshareCalendarView
              events={events}
              reason={data.reason}
              stale={data.stale}
              missing={missing}
              asOf={asOf}
              replay={picked !== '' && today !== '' && picked < today}
              watched={watched}
              mode={props.mode ?? 'full'}
              view={view}
              onView={setView}
              kinds={strings(props.kinds)}
              onKinds={setKinds}
              only={strings(props.only)}
              onOnly={setOnly}
              onLink={(symbol) => env.link('symbol', symbol)}
            />
          )}
        </TableLoading>
      )
    }),
  ]
}
