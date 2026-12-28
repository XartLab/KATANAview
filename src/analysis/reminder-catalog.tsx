// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone } from '../time/zone'
import { ReminderListView } from './adapters/ReminderListView'
import type { AnalysisEnv } from './functions'
import { mineOf } from './key-news-model'
import { coverageOf, reminderParams, remindersOf } from './reminder-model'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 今日重要提醒件（ReminderList，#2745，复盘吧 Z98）的目录登记：rows 是 cn.announcements 的 query 原样（要表头的 coverage 与 availableAt，
// transform 的输出没有表头，所以不先筛），mine 绑面板的 /mine（自选与持仓），params 绑 /params，件里改了整个写回去（渲染器给 setParams）。

const ReminderListApi = {
  name: 'ReminderList',
  schema: z
    .object({ rows: DynamicValueSchema, mine: DynamicValueSchema.optional(), params: DynamicValueSchema })
    .strict(),
} satisfies ComponentApi

export function createReminderComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(ReminderListApi, ({ props }) => {
      const data = tableData(props.rows)
      const zone = datasetZone(useDisplayZone(), data.exchangeZone)
      const mine = mineOf(props.mine)
      const mineKey = `${mine.watchlist.join(',')}|${mine.holdings.join(',')}`
      const items = useMemo(
        () => remindersOf(data.rows, mine),
        // 行按引用变；mine 按内容比（每次渲染是新数组）。
        // oxlint-disable-next-line react-hooks/exhaustive-deps
        [data.rows, mineKey],
      )
      const params = reminderParams(props.params)
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <ReminderListView
            items={items}
            hasMine={mineKey !== '|'}
            {...coverageOf(props.rows)}
            params={params}
            onParams={(next) => {
              if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
            }}
            zone={zone}
            reason={data.reason}
            stale={data.stale}
            onSymbol={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
