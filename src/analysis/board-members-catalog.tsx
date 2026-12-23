// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { z } from 'zod'
import { BoardMembersView } from './adapters/BoardMembersView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'

// 板块成分件（BoardMembers，#2692）的目录登记：rows 绑 query('cn.boardMembers', { board })，sector 绑联动组的板块（没取到行时也写得出是哪个板块）。
// 点一行或点龙头换联动组的品种。属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的，Agent 照抄「板块成分」的定义就行。

const BoardMembersApi = {
  name: 'BoardMembers',
  schema: z.object({ rows: DynamicValueSchema, sector: DynamicValueSchema }).strict(),
} satisfies ComponentApi

export function createBoardMembersComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(BoardMembersApi, ({ props }) => (
      <BoardMembersView
        sector={plainText(props.sector)}
        data={props.rows === undefined ? null : tableData(props.rows)}
        provider={(props.rows as { source?: { provider?: string } } | null | undefined)?.source?.provider ?? null}
        fetching={env.fetching}
        onRetry={env.retry}
        onPick={(symbol) => env.link('symbol', symbol)}
        actions={env.rowActions}
      />
    )),
  ]
}
