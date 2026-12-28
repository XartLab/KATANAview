// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import { useMemo } from 'react'
import { z } from 'zod'
import { CloseCompareView } from './adapters/CloseCompareView'
import { DailyDigestView } from './adapters/DailyDigestView'
import { isRecord } from './binding'
import type { AnalysisEnv } from './functions'
import { tableData } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 「每日数据汇总」（DailyDigest，cn.dailyDigest）与「今昨对比」（CloseCompare，cn.closeCompare）的目录登记。只给内置工具用，不写进 Agent 的说明。
// pickDate / pickTheme 各绑一个数据模型路径（绑整个 /params 收不到子路径的更新）；through 是复盘往日选的交易日，只画那天及以前的行。

const VALUE = DynamicValueSchema

const DailyDigestApi = {
  name: 'DailyDigest',
  schema: z
    .object({
      rows: VALUE,
      members: VALUE.optional(),
      pickDate: DynamicStringSchema.optional(),
      pickTheme: DynamicStringSchema.optional(),
      through: DynamicStringSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi

const CloseCompareApi = {
  name: 'CloseCompare',
  schema: z.object({ rows: VALUE }).strict(),
} satisfies ComponentApi

/** 取数结果的 asOf 是北京时间的哪一天；没有是 null。 */
const asOfDate = (value: unknown): string | null => {
  const asOf = isRecord(value) ? value.asOf : undefined
  return typeof asOf === 'number' && Number.isFinite(asOf)
    ? new Date(asOf + 8 * 3_600_000).toISOString().slice(0, 10)
    : null
}

const textParam = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

const setter = (props: object, name: string): ((value: string) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: string) => (set as (next: string) => void)(value) : undefined
}

export function createDigestComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(DailyDigestApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      const members = useMemo(() => (props.members === undefined ? null : tableData(props.members)), [props.members])
      const pickDate = textParam(props.pickDate)
      const pickTheme = textParam(props.pickTheme)
      const setDate = setter(props, 'setPickDate')
      const setTheme = setter(props, 'setPickTheme')
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <DailyDigestView
            data={data}
            through={textParam(props.through)}
            members={members}
            membersDate={asOfDate(props.members)}
            pick={pickDate && pickTheme ? { date: pickDate, theme: pickTheme } : null}
            onPick={(next) => {
              // 收起只清题材、不清日子：日子清成空串，取涨停原因的参数就不合法了。
              if (next) setDate?.(next.date)
              setTheme?.(next ? next.theme : '')
            }}
            onLink={(symbol) => env.link('symbol', symbol)}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(CloseCompareApi, ({ props }) => {
      const data = useMemo(() => tableData(props.rows), [props.rows])
      return (
        <TableLoading pending={props.rows === undefined} fetching={env.fetching} onRetry={env.retry}>
          <CloseCompareView data={data} asOf={asOfDate(props.rows)} />
        </TableLoading>
      )
    }),
  ]
}
