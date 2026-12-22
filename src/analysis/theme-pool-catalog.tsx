// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import type { ComponentApi } from '@a2ui/web_core/catalog'
import { DynamicStringListSchema, DynamicStringSchema, DynamicValueSchema } from '@a2ui/web_core/v1_0'
import type { SortSpec } from '@katana-ui/react/blocks'
import { themeGroups } from '@katanaview/market/cn-theme-groups'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { z } from 'zod'
import { ThemePoolTable } from './adapters/ThemePoolTable'
import { plainText, VALUE_FORMATS } from './format'
import type { AnalysisEnv } from './functions'
import { CELL_ITEMS, filterRows, POOL_CELL_ITEMS, RULE_TONES, tableData, type TableRow } from './table-rows'
import { TableLoading } from './views/TableLoading'

// 最强题材的池子明细（#3004，复盘吧 Z107）：ThemePool 是只给内置工具用的件（不进 Agent 的说明，agent-guide.ts 的 BUILT_IN_ONLY），
// 行是 cn.ladder 经 transform 筛过、算过的那张表；件里按题材分组（市场包 cn-theme-groups.ts）或平铺，表头能点着排。
// 三个状态各绑一个 /params/<名字>（同 LimitDesk 的写法，面板重建 surface 时还在）：group（['theme'] 是按题材分组，[] 是平铺）、
// theme（顶上选的题材，分组时只出这个题材的组）、sort（「列:asc|desc」，空串是数据集的次序）。

const VALUE = DynamicValueSchema

/** 列：同目录 Table 的列，多收两种只给内置工具用的格子（几天几板、题材药丸）。属性不写说明：不进 Agent 的说明。 */
const PoolColumnSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    format: z.enum([...VALUE_FORMATS, 'text']).optional(),
    digits: z.number().int().min(0).max(8).optional(),
    signed: z.boolean().optional(),
    item: z.enum([...CELL_ITEMS, ...POOL_CELL_ITEMS]).optional(),
    map: z.record(z.string(), z.string()).optional(),
    nameKey: z.string().optional(),
    pin: z.boolean().optional(),
    sameAs: z.string().optional(),
    rules: z
      .array(
        z
          .object({
            gt: z.number().optional(),
            gte: z.number().optional(),
            lt: z.number().optional(),
            lte: z.number().optional(),
            tone: z.enum(RULE_TONES),
            fill: z.boolean().optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict()

const ThemePoolApi = {
  name: 'ThemePool',
  schema: z
    .object({
      rows: VALUE,
      columns: z.array(PoolColumnSchema).min(1),
      link: z.string(),
      reasonsField: z.string(),
      boardsField: z.string(),
      amountField: z.string(),
      group: DynamicStringListSchema.optional(),
      theme: DynamicStringListSchema.optional(),
      sort: DynamicStringSchema.optional(),
      filterField: z.string().optional(),
      filterValues: DynamicStringListSchema.optional(),
      empty: DynamicStringSchema.optional(),
    })
    .strict(),
} satisfies ComponentApi

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []

/** 「列:asc|desc」→ 排序；空串或认不出是不排（数据集的次序）。 */
export function sortOfParam(value: unknown): SortSpec | null {
  const match = /^([^:]+):(asc|desc)$/.exec(plainText(value))
  return match ? { id: match[1]!, desc: match[2] === 'desc' } : null
}
export const sortParam = (sort: SortSpec | null): string => (sort ? `${sort.id}:${sort.desc ? 'desc' : 'asc'}` : '')

const setter = <T,>(props: object, name: string): ((value: T) => void) | undefined => {
  const set: unknown = (props as Record<string, unknown>)[name]
  return typeof set === 'function' ? (value: T) => (set as (value: T) => void)(value) : undefined
}

export function createThemePoolComponents(env: AnalysisEnv): ReactComponentImplementation[] {
  return [
    createComponentImplementation(ThemePoolApi, ({ props }) => {
      const { t } = useLingui()
      const data = tableData(props.rows)
      const rows = filterRows(data.rows, props.filterField, props.filterValues)
      const grouped = strings(props.group).includes('theme')
      const focus = strings(props.theme)
      const groups = useMemo(
        () =>
          grouped
            ? themeGroups(
                rows,
                {
                  reasons: props.reasonsField,
                  boards: props.boardsField,
                  amount: props.amountField,
                },
                focus,
              )
            : [],
        // oxlint-disable-next-line react-hooks/exhaustive-deps -- 按行与几个参数的原值记，tableData 每次渲染都给新对象
        [props.rows, props.filterValues, grouped, focus.join('\n')],
      )
      const setSort = setter<string>(props, 'setSort')
      const link = props.link
      const symbolOf = (row: TableRow) => {
        const value = row[link]
        return typeof value === 'string' && value ? value : undefined
      }
      return (
        <TableLoading
          pending={props.rows === undefined}
          columns={props.columns}
          fetching={env.fetching}
          onRetry={env.retry}
        >
          <ThemePoolTable
            columns={props.columns}
            groups={groups}
            flat={grouped ? undefined : rows}
            sort={sortOfParam(props.sort)}
            onSortChange={setSort ? (next) => setSort(sortParam(next)) : undefined}
            reason={data.reason}
            stale={data.stale}
            empty={props.empty === undefined ? undefined : plainText(props.empty)}
            cn={data.cn}
            exchangeZone={data.exchangeZone}
            onRow={(row) => {
              const symbol = symbolOf(row)
              if (symbol) env.link('symbol', symbol)
            }}
            rowLabel={(row) => {
              const value = plainText(row[link])
              return t`在联动组里换到 ${value}`
            }}
            symbolOf={symbolOf}
            actions={env.rowActions}
          />
        </TableLoading>
      )
    }),
  ]
}
