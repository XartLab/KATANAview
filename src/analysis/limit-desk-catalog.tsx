// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { limitDeskStocks, type ThemeSort } from '@katanaview/market/cn-limit-desk'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { useMemo } from 'react'
import { z } from 'zod'
import { formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone } from '../time/zone'
import { LimitDeskView } from './adapters/LimitDeskView'
import { TurnoverForecastView } from './adapters/TurnoverForecastView'
import { plainText } from './format'
import type { AnalysisEnv } from './functions'
import type { ProjectionRow } from './limit-desk-model'
import { tableData, type TableRow } from './table-rows'

// 题材涨停首屏的两个件（#2739，复盘吧 Z90）的目录登记：LimitDesk（题材卡 + 涨停瀑布图）与 TurnoverForecast（两市预测成交 + 昨日涨停今日表现）。
// LimitDesk 取涨停池、炸板池、涨停原因、昨日涨停四张表，在件里用市场包 cn-limit-desk.ts 的纯函数归并（不另开数据集，口径一处）；
// 排序与搜索各绑一个 /params/<名字>（绑整个 /params 时子路径改了件收不到，同 RpsBoard 的写法），件里改了写回去。
// 属性不写说明：只给内置工具用，不进 Agent 的说明（agent-guide.ts 的 BUILT_IN_ONLY）。

const VALUE = DynamicValueSchema

const LimitDeskApi = {
  name: 'LimitDesk',
  schema: z
    .object({
      limitUp: VALUE,
      broken: VALUE.optional(),
      reasons: VALUE.optional(),
      prevLimitUp: VALUE.optional(),
      sort: DynamicStringSchema.optional(),
      query: DynamicStringSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi

const TurnoverForecastApi = {
  name: 'TurnoverForecast',
  schema: z.object({ rows: VALUE, sentiment: VALUE.optional() }).strict(),
} satisfies ComponentApi

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (value: string) => void)(value) : undefined
}
const asSort = (value: unknown): ThemeSort => {
  const text = plainText(value)
  return text === 'streak' || text === 'time' ? text : 'count'
}
const asOfOf = (value: unknown) => num((value as { asOf?: unknown } | null)?.asOf)

export function createLimitDeskComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(LimitDeskApi, ({ props }) => {
      const display = useDisplayZone()
      const limitUp = tableData(props.limitUp)
      const broken = props.broken === undefined ? null : tableData(props.broken)
      const reasons = props.reasons === undefined ? null : tableData(props.reasons)
      const prev = props.prevLimitUp === undefined ? null : tableData(props.prevLimitUp)
      const rows = (data: { rows: readonly TableRow[] } | null) => (data?.rows ?? []) as unknown as DatasetRow[]
      const stocks = useMemo(
        () =>
          limitDeskStocks({
            limitUp: rows(limitUp),
            broken: rows(broken),
            reasons: rows(reasons),
            prevLimitUp: rows(prev),
          }),
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- 按四张表的原值记，tableData 每次渲染都给新对象
        [props.limitUp, props.broken, props.reasons, props.prevLimitUp],
      )
      const zone = datasetZone(display, limitUp.exchangeZone)
      return (
        <LimitDeskView
          stocks={stocks}
          asOf={asOfOf(props.limitUp)}
          reason={limitUp.reason}
          sort={asSort(props.sort)}
          onSort={setter(props, 'setSort')}
          query={plainText(props.query)}
          onQuery={setter(props, 'setQuery')}
          clock={(time) => formatTime(time, false, zone)}
          onPick={(symbol) => env.link('symbol', symbol)}
        />
      )
    }),
    createComponentImplementation(TurnoverForecastApi, ({ props }) => {
      const data = tableData(props.rows)
      const sentiment = props.sentiment === undefined ? null : tableData(props.sentiment)
      const first = sentiment?.rows[0]
      const rows: ProjectionRow[] = data.rows.flatMap((row) => {
        const time = num(row.time)
        return time === null
          ? []
          : [
              {
                time,
                clock: plainText(row.clock),
                cumAmount: num(row.cumAmount),
                ratio: num(row.ratio),
                projected: num(row.projected),
                profileDays: num(row.profileDays),
                status: plainText(row.status),
                prevTotal: num(row.prevTotal),
              },
            ]
      })
      return (
        <TurnoverForecastView
          rows={rows}
          reason={data.reason}
          prevChange={num(first?.prevLimitUpChange)}
          prevRedRate={num(first?.prevLimitUpRedRate)}
        />
      )
    }),
  ]
}
