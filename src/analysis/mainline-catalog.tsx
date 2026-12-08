// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { MainlineView } from './adapters/MainlineView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 主线排行件（MainlineBoard，#2688）的目录登记：数据集 cn.mainline；days 绑 /params/days（件里的窗口切换写回去），date 绑联动组的 /tradeDate
// （往日回放时件只拿那天及以前的行）。点个股联动同组的品种。参数一项一个属性、各绑自己的路径（同 RpsBoard：绑整个 /params 时下拉改了子路径，件收不到更新）。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件只给内置工具用（agent-guide.ts 的 BUILT_IN_ONLY）。

const MainlineBoardApi = {
  name: 'MainlineBoard',
  schema: z
    .object({
      rows: DynamicValueSchema,
      days: DynamicStringSchema.optional(),
      date: DynamicStringSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi

export function createMainlineComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(MainlineBoardApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const setDays: unknown = (props as { setDays?: unknown }).setDays
      const days = Number(plainText(props.days)) || 10
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <MainlineView
            rows={data.rows}
            reason={data.reason}
            stale={data.stale}
            end={plainText(props.date)}
            days={days}
            onDays={typeof setDays === 'function' ? (value) => (setDays as (next: string) => void)(value) : undefined}
            onLink={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
  ]
}
