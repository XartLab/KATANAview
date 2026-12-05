// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { tradingMinute } from '@katanaview/market/cn-board-intraday'
import { useLingui } from '@lingui/react/macro'
import { z } from 'zod'
import { BoardRotationView, type RotationPoint } from './adapters/BoardRotationView'
import { linesOf, type Metric, type Side } from './board-rotation-model'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'

// 板块盘中轮动件（BoardRotation，TSP L16、复盘吧 Z103）的目录登记：数据集 cn.boardIntraday、cn.boardRotation、cn.boardIntradayRank 与指数分时 cn.intraday。
// params 绑数据模型的 /params（type 板块类型、metric 曲线、side 选侧、index 指数代码），件里的切换整个写回去（渲染器给 setParams）；
// 点线或榜单一行把板块写进联动组（同「新浪板块」），lines 的查询拿 /sector 当 pin，行上的 pinned 标出联动的板块。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的，Agent 照抄「板块盘中轮动」的定义就行。

const VALUE = DynamicValueSchema

export const BoardRotationApi = {
  name: 'BoardRotation',
  schema: z
    .object({
      lines: VALUE,
      rotation: VALUE,
      rank: VALUE,
      index: VALUE.optional(),
      params: VALUE,
    })
    .strict(),
} satisfies ComponentApi

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export function createBoardRotationComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(BoardRotationApi, ({ props }) => {
      const { t } = useLingui()
      const lines = tableData(props.lines)
      const rotation = tableData(props.rotation)
      const rank = tableData(props.rank)
      const index = props.index === undefined ? null : tableData(props.index)
      const indexOptions: (readonly [string, string])[] = [
        ['000001.XSHG', t`上证指数`],
        ['399001.XSHE', t`深证成指`],
        ['399006.XSHE', t`创业板指`],
        ['000688.XSHG', t`科创 50`],
      ]
      const params: Record<string, unknown> =
        typeof props.params === 'object' && props.params !== null && !Array.isArray(props.params)
          ? (props.params as Record<string, unknown>)
          : {}
      const setParams: unknown = (props as { setParams?: unknown }).setParams
      const write =
        typeof setParams === 'function'
          ? (key: string) => (value: string) => (setParams as (next: unknown) => void)({ ...params, [key]: value })
          : () => undefined
      const symbol = plainText(params.index) || '000001.XSHG'
      const source = (props.lines as { source?: { incomplete?: unknown } } | null)?.source
      const asOf = num((props.lines as { asOf?: unknown } | null)?.asOf)
      const metric: Metric = plainText(params.metric) === 'change' ? 'change' : 'flow'
      const sideText = plainText(params.side)
      const side: Side = sideText === 'top' || sideText === 'bottom' ? sideText : 'all'
      const rotationPoints: RotationPoint[] = rotation.rows.flatMap((row) => {
        const time = num(row.time)
        return time === null
          ? []
          : [{ m: tradingMinute(time), value: num(row.rotation), window: num(row.window), clock: plainText(row.clock) }]
      })
      // 指数线只取跟板块同一天的点（cn.intraday 盘前给的是上一个交易日，板块也是；两边对不上的日子不画，免得把昨天的线叠到今天上）。
      const day = asOf === null ? null : new Date(asOf + 8 * 3_600_000).toISOString().slice(0, 10)
      const indexPoints = (index?.rows ?? []).flatMap((row) => {
        const time = num(row.time)
        const change = num(row.changePercent)
        if (time === null || change === null) return []
        if (day !== null && new Date(time + 8 * 3_600_000).toISOString().slice(0, 10) !== day) return []
        return [{ m: tradingMinute(time), change }]
      })
      return (
        <BoardRotationView
          lines={linesOf(lines.rows)}
          linesReason={lines.reason}
          rotation={rotationPoints}
          rank={rank.rows}
          rankReason={rank.reason}
          index={indexPoints}
          indexName={indexOptions.find(([id]) => id === symbol)?.[1]}
          asOf={asOf}
          incomplete={typeof source?.incomplete === 'string' ? source.incomplete : undefined}
          metric={metric}
          onMetric={write('metric')}
          side={side}
          onSide={write('side')}
          boardType={plainText(params.type) === 'concept' ? 'concept' : 'industry'}
          onBoardType={write('type')}
          indexSymbol={symbol}
          indexOptions={indexOptions}
          onIndex={write('index')}
          onPick={(name) => env.link('sector', name)}
        />
      )
    }),
  ]
}
