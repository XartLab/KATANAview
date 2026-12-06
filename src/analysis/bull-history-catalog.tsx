// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { BullHistoryView } from './adapters/BullHistoryView'
import { bullParams, bullRange, type BullParams } from './bull-history-model'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 历史牛股件（BullHistory，#2729，复盘吧 Z63）的目录登记：rows 是 cn.bullHistory 的表；days（N）、year、month、theme 各绑 /params/<名字>
// （同 RpsBoard：绑整个 /params 时件收不到子路径的更新），件里的切换经渲染器给的 set<名字> 写回去，days 变了查询跟着重取。
// 点一行经宿主的 showRange 把联动组的图换到这只票并框出那一段；宿主没给 showRange 就只联动品种。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件只给内置工具用（agent-guide.ts 的 BUILT_IN_ONLY）。

const PARAM = DynamicStringSchema.optional()
const BullHistoryApi = {
  name: 'BullHistory',
  schema: z.object({ rows: DynamicValueSchema, days: PARAM, year: PARAM, month: PARAM, theme: PARAM }).strict(),
} satisfies ComponentApi

const SETTERS: Record<keyof BullParams, string> = {
  days: 'setDays',
  year: 'setYear',
  month: 'setMonth',
  theme: 'setTheme',
}

export function createBullHistoryComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(BullHistoryApi, ({ props }) => {
      const { days, year, month, theme } = props
      const params = useMemo(() => bullParams({ days, year, month, theme }), [days, year, month, theme])
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const write = (key: keyof BullParams, value: string) => {
        const set: unknown = (props as Record<string, unknown>)[SETTERS[key]]
        // 换 N 时选着的年月题材在新的一份里可能一段都没有：保留选择、表里写空态，不悄悄换掉用户的筛选。
        if (typeof set === 'function') (set as (next: string) => void)(value)
      }
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <BullHistoryView
            data={data}
            params={params}
            onParam={write}
            onShow={(row) => {
              if (!env.showRange) {
                env.link('symbol', row.symbol)
                return null
              }
              const { from, to } = bullRange(row)
              return env.showRange(row.symbol, from, to)
            }}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
  ]
}
