// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { BullBoardView } from './adapters/BullBoardView'
import { bullParams } from './bull-model'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 近一年牛股的整格（BullBoard，#2724）的目录登记：只认 cn.bullHistory 一张表。参数一项一个属性、各绑 /params/<名字>
// （同 RpsBoard：绑整个 /params 时下拉改了子路径件收不到更新），件里的分段、月份条、北交所开关写回去（渲染器给 set<名字>）。
// 只给内置工具用，不写进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）：Agent 要看这张表用 Table 配 query 就够。

const PARAM = DynamicStringSchema.optional()
const BullBoardApi = {
  name: 'BullBoard',
  schema: z.object({ rows: DynamicValueSchema, window: PARAM, month: PARAM, bse: PARAM }).strict(),
} satisfies ComponentApi

/** 绑到数据模型路径的属性，渲染器给一个 set<名字>（A2UI 的 generic-binder）；没有就是 undefined。 */
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}

export function createBullComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(BullBoardApi, ({ props }) => {
      const { window, month, bse } = props
      const params = useMemo(() => bullParams({ window, month, bse }), [window, month, bse])
      const data = useMemo(() => tableData(props.rows), [props.rows])
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <BullBoardView
            data={data}
            params={params}
            onWindow={setter(props, 'setWindow')}
            onMonth={setter(props, 'setMonth')}
            onBse={setter(props, 'setBse')}
            onLink={(symbol) => env.link('symbol', symbol)}
            onDate={(date) => env.link('tradeDate', date)}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
  ]
}
