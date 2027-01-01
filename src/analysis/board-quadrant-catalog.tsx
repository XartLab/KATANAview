// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { isTradingDay } from '@katanaview/market/rules'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ReasonText } from '../ui/ReasonText'
import { isLabelBoard } from '@katanaview/market/cn-label-boards'
import { useBoardFocus, useFollowFocus } from './adapters/board-focus'
import { BoardMemberList, type BoardMember } from './adapters/BoardMemberList'
import { BoardQuadrantView } from './adapters/BoardQuadrantView'
import { lookOf, quadBoards } from './board-quadrant-model'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData, type TableRow } from './table-rows'
import { Waiting } from './views/Waiting'

// 「板块强弱图」件（BoardQuadrant，#3124）的目录登记：days 绑 cn.boardRankRotation，members 绑点中板块的成分。
// params 绑数据模型的 /params，件里的切换整个写回去（渲染器给 setParams）；点板块、点票写进联动组。
// 「板块里的票」件（BoardMembers）：别的按板块列的表点开一个板块时，表上面写它的成分；没点就不占地方。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的。

const VALUE = DynamicValueSchema

const BoardQuadrantApi = {
  name: 'BoardQuadrant',
  schema: z.object({ days: VALUE, members: VALUE.optional(), params: VALUE }).strict(),
} satisfies ComponentApi

const BoardMembersApi = {
  name: 'BoardMembers',
  schema: z.object({ rows: VALUE, board: VALUE }).strict(),
} satisfies ComponentApi

const DAY_MS = 86_400_000
/** 成分最多列几只（一行放得下的只有十来只，多的整只不写）。 */
const MEMBERS_MAX = 24
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 成分表的行 → 名单：前 MEMBERS_MAX 只与一共几只。 */
function membersOf(rows: readonly TableRow[]): { members: BoardMember[]; total: number } {
  const members = rows.flatMap((row): BoardMember[] => {
    if (typeof row.symbol !== 'string') return []
    const name = plainText(row.name) || row.symbol
    return [{ symbol: row.symbol, name, change: num(row.change), boards: num(row.boards) ?? 0 }]
  })
  return { members: members.slice(0, MEMBERS_MAX), total: members.length }
}

/** 从 last 那天起（不是交易日就往前找）往回数 count 个交易日，从早到晚。数据集只给每天的数，不给日期。 */
function tradingDaysTo(last: number, count: number): string[] {
  const days: string[] = []
  for (let time = last; days.length < count && last - time < 400 * DAY_MS; time -= DAY_MS) {
    const date = new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)
    if (isTradingDay(date, 'cn')) days.unshift(date)
  }
  return days
}

export function createBoardQuadrantComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(BoardQuadrantApi, ({ props }) => {
      const { t } = useLingui()
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write = (next: Record<string, unknown>) => {
        if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
      }
      const kind = plainText(params.kind) === 'industry' ? 'industry' : 'concept'
      const labels = params.labels === true
      const table = useMemo(() => tableData(props.days), [props.days])
      const all = useMemo(() => quadBoards(table.rows), [table])
      const themes = useMemo(() => all.filter((board) => !isLabelBoard(board.name)), [all])
      const boards = kind === 'industry' || labels ? all : themes
      const focus = useBoardFocus()
      const names = useMemo(() => boards.map((board) => board.name), [boards])
      useFollowFocus(names, plainText(params.board), (board) => write({ board }))
      const asOf = num((props.days as { asOf?: unknown } | null | undefined)?.asOf)
      const count = Math.max(0, ...all.map((board) => board.days.length))
      const dates = useMemo(() => (asOf === null ? [] : tradingDaysTo(asOf, count)), [asOf, count])
      const members = tableData(props.members)
      const stocks = membersOf(members.rows)
      return (
        <BoardQuadrantView
          boards={boards}
          dates={dates}
          empty={
            props.days === undefined ? (
              <Waiting>{t`正在读取`}</Waiting>
            ) : table.reason ? (
              <ReasonText reason={table.reason} />
            ) : (
              t`还不够画的天数`
            )
          }
          kind={kind}
          onKind={(next) => write({ kind: next, board: '' })}
          look={lookOf(params.look)}
          onLook={(look) => write({ look })}
          hidden={kind === 'industry' ? null : all.length - themes.length}
          labels={labels}
          onLabels={(next) => write({ labels: next })}
          picked={plainText(params.board)}
          onPick={(board) => {
            write({ board })
            if (board !== '' || focus) env.link('sector', board)
          }}
          members={props.members === undefined ? undefined : stocks.members}
          total={stocks.total}
          membersReason={members.reason ? <ReasonText reason={members.reason} /> : undefined}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
    createComponentImplementation(BoardMembersApi, ({ props }) => {
      const board = plainText(props.board)
      if (board === '') return null
      const table = tableData(props.rows)
      const { members, total } = membersOf(table.rows)
      return (
        <div className="kc-bq-members is-list" data-testid="board-members">
          <b>{board}</b>
          <BoardMemberList
            members={props.rows === undefined ? undefined : members}
            total={total}
            reason={table.reason ? <ReasonText reason={table.reason} /> : undefined}
            onStock={(symbol) => env.link('symbol', symbol)}
          />
        </div>
      )
    }),
  ]
}
