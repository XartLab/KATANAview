// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ReasonText } from '../ui/ReasonText'
import { useBoardFocus, useFollowFocus } from './adapters/board-focus'
import { useLibraryView } from './adapters/board-cell'
import { MoneyRankView } from './adapters/MoneyRankView'
import { MoneyShiftView } from './adapters/MoneyShiftView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { dayOf } from './ladder-replay-model'
import { flowBoards, flowStocks, quoteDay, spanMinutes } from './money-shift-model'
import { tableData } from './table-rows'

// 「资金轮动」件（MoneyShift，#3124）的目录登记：flow 绑 cn.boardFlowTrail，members、stocks、limitUp 给点中的板块找里面的票。
// params 绑数据模型的 /params，件里的切换整个写回去（渲染器给 setParams）；点板块写进联动组（同「板块盘中轮动」）。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的。

const VALUE = DynamicValueSchema

const MoneyShiftApi = {
  name: 'MoneyShift',
  schema: z
    .object({
      flow: VALUE,
      members: VALUE.optional(),
      stocks: VALUE.optional(),
      limitUp: VALUE.optional(),
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const asOfOf = (value: unknown) => num((value as { asOf?: unknown } | null | undefined)?.asOf)

export function createMoneyShiftComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(MoneyShiftApi, ({ props }) => {
      const { t } = useLingui()
      const View = useLibraryView() ? MoneyRankView : MoneyShiftView
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write = (next: Record<string, unknown>) => {
        if (typeof setParams === 'function') (setParams as (value: unknown) => void)({ ...params, ...next })
      }
      const type = plainText(params.type) === 'concept' ? 'concept' : 'industry'
      const flow = useMemo(() => tableData(props.flow), [props.flow])
      const boards = useMemo(() => flowBoards(flow.rows), [flow])
      const focus = useBoardFocus()
      const names = useMemo(() => boards.map((board) => board.name), [boards])
      useFollowFocus(names, plainText(params.board), (board) => write({ board }))
      const members = tableData(props.members)
      const limitUp = tableData(props.limitUp)
      const source = (props.flow as { source?: { incomplete?: unknown } } | null | undefined)?.source
      const asOf = asOfOf(props.flow)
      // 个股资金榜、成分表都只有此刻的：看往日时不拿今天的顶，只列那天的涨停。
      const sameDay = (value: unknown) => {
        const time = asOfOf(value)
        return time !== null && asOf !== null && quoteDay(time) === dayOf(asOf)
      }
      const stocks = sameDay(props.stocks) ? tableData(props.stocks).rows : []
      // 9:25 到 9:30 涨停池已经是今天的、板块资金还是上一个交易日的：认票自己带的封板时刻，不是同一天的不标涨停。
      const sealed = limitUp.rows.filter((row) => {
        const time = num(row.firstSealedAt)
        return time === null || asOf === null || dayOf(time) === dayOf(asOf)
      })
      const reason = members.reason ?? limitUp.reason
      return (
        <View
          // 换板块类型是另一批板块：框的那一段从头来。
          key={type}
          boardType={type}
          onBoardType={(next) => write({ type: next, board: '' })}
          boards={boards}
          asOf={asOf}
          empty={
            props.flow === undefined ? (
              t`正在读取`
            ) : flow.reason ? (
              <ReasonText reason={flow.reason} />
            ) : (
              t`这一天没有板块盘中快照`
            )
          }
          incomplete={typeof source?.incomplete === 'string' ? source.incomplete : undefined}
          minutes={spanMinutes(params.minutes)}
          onMinutes={(minutes) => write({ minutes })}
          labels={params.labels === true}
          onLabels={(labels) => write({ labels })}
          picked={plainText(params.board)}
          onPick={(name, side) => {
            write({ board: name, side })
            if (name || focus) env.link('sector', name)
          }}
          stocks={
            props.members === undefined || props.stocks === undefined || props.limitUp === undefined
              ? undefined
              : flowStocks(members.rows, stocks, sealed, sameDay(props.members))
          }
          stocksReason={reason ? <ReasonText reason={reason} /> : undefined}
          onStock={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
  ]
}
