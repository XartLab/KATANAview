// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicValueSchema } from '@a2ui/web_core/v1_0'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { useLingui } from '@lingui/react/macro'
import { z } from 'zod'
import { FinancialsView } from './adapters/FinancialsView'
import { pitDate } from './financials-model'
import { tableData } from './table-rows'

// 财务分析件（Financials，#2756）的目录登记：table 绑 query('cn.financials', { symbol: /symbol })，联动组换品种就重取。
// 点时：按取表时刻（服务的时钟；全部图表回放把服务的时钟拨到回放时刻时，就是回放时刻）那天对齐，交易日只看得到前一天及以前公告的。
// query 把单位是 % 的列换成了小数（functions.ts）：件吃的是数据集原来的单位（roe 是 %），这里换回去，算法只在市场包一处。
// 属性不写说明：给 Agent 的说明有字数上限（agent-guide.test.ts），这个件是内置工具用的，Agent 照抄「财务分析」的定义就行。

const VALUE = DynamicValueSchema

const FinancialsApi = {
  name: 'Financials',
  schema: z.object({ table: VALUE, symbol: VALUE.optional() }).strict(),
} satisfies ComponentApi

/** query 换成小数的 % 列换回数据集的单位。 */
function wireRows(rows: readonly Record<string, unknown>[], fields: readonly { name: string; unit?: string }[] | null) {
  const converted = (fields ?? []).filter((field) => field.unit === 'ratio').map((field) => field.name)
  return rows.map((row) => {
    const out = { ...row } as DatasetRow
    for (const name of converted) if (typeof out[name] === 'number') out[name] = (out[name] as number) * 100
    return out
  })
}

export function createFinancialsComponents(): ReactComponentImplementation[] {
  return [
    createComponentImplementation(FinancialsApi, ({ props }) => {
      const { t } = useLingui()
      if (props.symbol !== undefined && (typeof props.symbol !== 'string' || props.symbol === ''))
        return <FinancialsView rows={null} reason={t`选一只 A 股股票看它的财务`} date={null} />
      const table = tableData(props.table)
      const asOf = (props.table as { asOf?: unknown } | null)?.asOf
      const loaded = table.reason === null && props.table !== undefined && props.table !== null
      return (
        <FinancialsView
          rows={loaded ? wireRows(table.rows, table.fields) : null}
          reason={table.reason}
          date={pitDate(typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : null)}
        />
      )
    }),
  ]
}
