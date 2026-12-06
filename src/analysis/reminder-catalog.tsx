// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { z } from 'zod'
import { ReminderListView } from './adapters/ReminderListView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { coverageOf, reminderParams, type ReminderParams, type ReminderType } from './reminder-model'
import { tableData, type TableRow } from './table-rows'

// 「今日重要提醒」件（ReminderList，#2745，复盘吧 Z98）的目录登记：rows 是 cn.announcements 的 query 原样（要表头的 coverage 与 availableAt，
// transform 的输出没有表头，所以不先筛）；params 绑 /params（kinds 类别药丸写的、q 搜索词、order 时间次序、grouped 分组），件里改了整个写回去（渲染器给 setParams）；
// link 是点一行联动的字段（同 Table）。属性不写说明：给 Agent 的说明有字数上限，这个件只给内置工具用（agent-guide.ts 的 BUILT_IN_ONLY）。

const ReminderListApi = {
  name: 'ReminderList',
  schema: z.object({ rows: DynamicValueSchema, params: DynamicValueSchema, link: z.string().optional() }).strict(),
} satisfies ComponentApi

export function createReminderComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(ReminderListApi, ({ props }) => {
      const { t, i18n } = useLingui()
      const data = tableData(props.rows)
      const { coverage, readAt } = coverageOf(props.rows)
      const params = reminderParams(props.params)
      const raw: unknown = props.params
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const onParams = (next: Partial<ReminderParams>) => {
        if (typeof setParams !== 'function') return
        const base = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}
        ;(setParams as (value: unknown) => void)({ ...base, ...next })
      }
      const labels: Record<ReminderType, string> = {
        severeAbnormal: t`严重异常波动`,
        abnormal: t`异常波动`,
        regulatory: t`监管`,
        suspend: t`停牌`,
        resume: t`复牌`,
        holdings: t`增减持`,
      }
      const link = props.link
      const symbolOf = (row: TableRow) => {
        const value = link ? row[link] : undefined
        return typeof value === 'string' && value ? value : undefined
      }
      return (
        <ReminderListView
          rows={data.rows}
          reason={data.reason}
          stale={data.stale}
          exchangeZone={data.exchangeZone}
          cn={data.cn}
          coverage={coverage}
          readAt={readAt}
          params={params}
          onParams={onParams}
          labels={labels}
          onRow={
            link
              ? (row) => {
                  const value = symbolOf(row)
                  if (value) env.link('symbol', value)
                }
              : undefined
          }
          // 读屏名同 Table 的联动行（katana-catalog.tsx 的 channelLabel；从那里引会成环）。
          rowLabel={
            link
              ? (row) => {
                  const value = plainText(row[link])
                  return i18n._(msg`在联动组里换到 ${value}`)
                }
              : undefined
          }
          symbolOf={link ? symbolOf : undefined}
          actions={env.rowActions}
        />
      )
    }),
  ]
}
