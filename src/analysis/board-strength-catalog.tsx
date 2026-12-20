// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { BOARD_SORTS, type BoardSort } from '@katanaview/market/cn-board-strength'
import { z } from 'zod'
import { BoardStrengthView } from './adapters/BoardStrengthView'
import type { BoardType } from './board-strength-model'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { useBoardStrength } from './use-board-strength'

// 「概念强度」件（BoardStrength，#2856，TSP L13 / L14）的目录登记：boards 绑 query('cn.fundFlow', { type })（新浪的板块名单与涨跌幅，定下取哪几个板块），
// 成分由件自己逐个取（use-board-strength.ts，限并发：一个板块一次 cn.boardMembers，定义里写不出「对前 N 行各取一次」）。
// params 绑数据模型的 /params（type 板块类型、sort 矩阵的排序），件里的切换整个写回去（渲染器给 setParams）；sector 绑联动组的板块：
// 点板块写进联动组（同「新浪板块」，板块名是新浪的那一套，「板块成分」跟着换），点股票换联动组的品种。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的，Agent 照抄「概念强度」的定义就行。

const VALUE = DynamicValueSchema

const BoardStrengthApi = {
  name: 'BoardStrength',
  schema: z.object({ boards: VALUE, params: VALUE, sector: VALUE.optional() }).strict(),
} satisfies ComponentApi

const sortOf = (value: unknown): BoardSort => BOARD_SORTS.find((sort) => sort === plainText(value)) ?? 'strength'

export function createBoardStrengthComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(BoardStrengthApi, ({ props }) => {
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write = (key: string, value: string) => {
        if (typeof setParams === 'function') (setParams as (next: unknown) => void)({ ...params, [key]: value })
      }
      const type: BoardType = plainText(params.type) === 'industry' ? 'industry' : 'concept'
      const table = tableData(props.boards)
      const loaded = table.reason === null && props.boards !== undefined && props.boards !== null
      const asOf = (props.boards as { asOf?: unknown } | null | undefined)?.asOf
      const sector = plainText(props.sector) || null
      const data = useBoardStrength(
        env,
        type,
        loaded ? { rows: table.rows, asOf: typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : null } : null,
        sector,
      )
      return (
        <BoardStrengthView
          status={table.reason !== null ? 'error' : loaded ? 'ready' : 'loading'}
          reason={table.reason}
          boardType={type}
          onBoardType={(next) => write('type', next)}
          sort={sortOf(params.sort)}
          onSort={(next) => write('sort', next)}
          data={data}
          linked={sector}
          onPickBoard={(name) => env.link('sector', name)}
          onPickSymbol={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
