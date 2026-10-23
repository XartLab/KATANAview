// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import { Catalog, type ComponentApi } from '@a2ui/web_core/catalog'
import {
  ActionSchema,
  ChildListSchema,
  DynamicNumberSchema,
  DynamicStringListSchema,
  DynamicStringSchema,
  DynamicValueSchema,
} from '@a2ui/web_core/v1_0'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { histogram } from './calc'
import { formatValue, isUnavailable, plainText, VALUE_FORMATS } from './format'
import { createFunctions, type AnalysisEnv } from './functions'
import { groupRows } from './groups'
import {
  autoColumns,
  BADGE_TONES,
  CELL_ITEMS,
  filterRows,
  tableData,
  type TableData,
  type TableRow,
} from './table-rows'
import { BadgeView } from './views/BadgeView'
import { FilterPillsView } from './views/FilterPillsView'
import { GaugeView } from './views/GaugeView'
import { GroupedListView } from './views/GroupedListView'
import { SegmentBarView } from './views/SegmentBarView'
import { ButtonView } from './views/ButtonView'
import { HistogramView } from './views/HistogramView'
import { ReadoutView } from './views/ReadoutView'
import { SparklineView } from './views/SparklineView'
import { StackView } from './views/StackView'
import { TableView } from './views/TableView'
import { TextView } from './views/TextView'

// 分析组件的目录 katana（决策记录 0011）：渲染端只认这里的组件与函数。组件用我们的 UI 件画；
// 不放图片、链接、网页、iframe，没有下单动作。同一份目录也生成给 Agent 看的说明（describe 是写给它的）。

export const CATALOG_ID = 'katanaview/analysis/v0'

const format = z
  .enum(VALUE_FORMATS)
  .describe(
    '数字的写法：price 价格、percent 百分比（值是小数，0.025 写成 +2.50%）、number 一般数字、compact 紧凑（1.2K、3.4M）、auto 照大小挑（一百万以上紧凑写）、time 毫秒时间戳按显示时区写成时分秒',
  )

const ColumnApi = {
  name: 'Column',
  schema: z
    .object({
      children: ChildListSchema.describe('子组件的 id，从上到下'),
      gap: z.enum(['tight', 'normal', 'loose']).optional().describe('间距'),
    })
    .strict(),
} satisfies ComponentApi

const RowApi = {
  name: 'Row',
  schema: z
    .object({
      children: ChildListSchema.describe('子组件的 id，从左到右，放不下换行'),
      gap: z.enum(['tight', 'normal', 'loose']).optional().describe('间距'),
    })
    .strict(),
} satisfies ComponentApi

const TextApi = {
  name: 'Text',
  schema: z
    .object({
      text: DynamicStringSchema.describe('文字'),
      variant: z.enum(['title', 'body', 'note']).optional().describe('title 小标题、body 正文、note 说明与出处'),
    })
    .strict(),
} satisfies ComponentApi

const ReadoutApi = {
  name: 'Readout',
  schema: z
    .object({
      label: DynamicStringSchema.describe('读数的名字，写清单位与周期（如「波动（每根 H1）」）'),
      value: DynamicNumberSchema.describe('数，必须来自平台函数，不许写死'),
      format: format.optional(),
      digits: z.number().int().min(0).max(8).optional().describe('小数位'),
      signed: z.boolean().optional().describe('带正负号并按正负上色；百分比默认带，波动这类不分正负的数写 false'),
      size: z.enum(['sm', 'lg']).optional().describe('lg 只给组件里最要紧的那个数'),
    })
    .strict(),
} satisfies ComponentApi

const ColumnSchema = z
  .object({
    key: z.string().describe('行对象里的字段'),
    label: z.string().describe('表头'),
    format: z
      .enum([...VALUE_FORMATS, 'text'])
      .optional()
      .describe('数字的写法；text 原样写'),
    digits: z.number().int().min(0).max(8).optional(),
    signed: z.boolean().optional().describe('带正负号并按正负上色；百分比默认带'),
    item: z
      .enum(CELL_ITEMS)
      .optional()
      .describe(
        '这一格怎么画：readout 读数（默认）；badge 徽标（颜色按 tones 查）；bar 进度条（0 到 max）；centerBar 以 0 为中线的正负条（看涨跌、净额）',
      ),
    tones: z
      .record(z.enum(BADGE_TONES))
      .optional()
      .describe('徽标：值 → 颜色（neutral、up、down、warn），没列的值是 neutral'),
    max: z.number().positive().optional().describe('进度条的满格，默认 1'),
  })
  .strict()

/** 表格与分组列表共用的属性：列、行、联动、排序、筛选。 */
const tableProps = {
  columns: z
    .array(ColumnSchema)
    .min(1)
    .optional()
    .describe('列；绑 query 的结果时可以不写，按数据集的字段说明出列（表头、单位、百分比）'),
  rows: DynamicValueSchema.describe('一列对象，一个对象一行；用平台函数给（如 stats，或 query 取的表）'),
  link: z.string().optional().describe('哪个字段是品种：给了就能点行，同一联动组的面板换到那个品种'),
  sortBy: z.string().optional().describe('按哪个字段排'),
  descending: z.boolean().optional().describe('从大到小'),
  absolute: z.boolean().optional().describe('按绝对值排（找最极端的）'),
  limit: z.number().int().min(1).max(200).optional().describe('只留前几行'),
  filterField: z.string().optional().describe('按哪个字段筛（配 FilterPills 用）'),
  filterValues: DynamicStringListSchema.optional().describe(
    '只留 filterField 的值在这里面的行；绑到 FilterPills 写的那个路径（如 { "path": "/status" }），空的不筛',
  ),
}

const TableApi = {
  name: 'Table',
  schema: z.object(tableProps).strict(),
} satisfies ComponentApi

const GroupedListApi = {
  name: 'GroupedList',
  schema: z
    .object({
      ...tableProps,
      groupBy: z.string().describe('按哪个字段分组；组按值从大到小'),
      groupLabel: z.string().optional().describe('组名的模板，{value} 换成分组的值（如「{value}板」）'),
      progress: z
        .object({
          label: z.string().describe('进度的名字（如「晋级」）'),
          done: z.string().describe('组里第一行的哪个字段是做到的数'),
          total: z.string().describe('组里第一行的哪个字段是总数'),
        })
        .strict()
        .optional()
        .describe('组标题行上的进度（如「晋级 8/33」）'),
      mutedField: z.string().optional().describe('哪个字段决定一行淡不淡'),
      mutedValues: z.array(z.string()).optional().describe('mutedField 是这些值的行放到组尾、淡一些（如没接上的）'),
      mutedLabel: z.string().optional().describe('组尾那一段的小标题（如「没接上」）'),
    })
    .strict(),
} satisfies ComponentApi

const FilterPillsApi = {
  name: 'FilterPills',
  schema: z
    .object({
      label: z.string().describe('这一排药丸筛的是什么（读屏用）'),
      value: DynamicStringListSchema.describe(
        '选中的值：绑到数据模型的一个路径（{ "path": "/status" }），别的组件按它筛',
      ),
      options: z
        .array(z.object({ label: z.string(), value: z.string() }).strict())
        .optional()
        .describe('药丸：显示的字与写进去的值'),
      rows: DynamicValueSchema.optional().describe('从数据里取药丸：一列对象或 query 的结果，配 field'),
      field: z.string().optional().describe('rows 的哪个字段：每个不同的值一个药丸，按出现次数从多到少'),
      multiple: z.boolean().optional().describe('多选；默认单选，再点一下选中的就回到全部'),
    })
    .strict(),
} satisfies ComponentApi

const SegmentBarApi = {
  name: 'SegmentBar',
  schema: z
    .object({
      label: z.string().optional().describe('标题'),
      rows: DynamicValueSchema.describe('一列对象或 query 的结果；取第一行'),
      segments: z
        .array(
          z
            .object({
              label: z.string().describe('段名（如「上涨」）'),
              field: z.string().describe('第一行的哪个字段是这一段的家数'),
              tone: z.enum(BADGE_TONES).optional(),
            })
            .strict(),
        )
        .min(1)
        .max(8)
        .describe('从左到右的段，按家数比例画'),
    })
    .strict(),
} satisfies ComponentApi

const GaugeApi = {
  name: 'Gauge',
  schema: z
    .object({
      label: DynamicStringSchema.describe('名字'),
      value: DynamicNumberSchema.describe('数，必须来自平台函数（取表里的一格用 field）'),
      min: z.number().optional().describe('进度条左端，默认 0'),
      max: z.number().optional().describe('进度条右端，默认 1'),
      format: format.optional(),
      digits: z.number().int().min(0).max(8).optional(),
      level: DynamicStringSchema.optional().describe('档位词（如「中性」），可以用 field 从表里取'),
      note: z.string().optional().describe('一句话说明这个数怎么来的（口径、出处）'),
    })
    .strict(),
} satisfies ComponentApi

const SparklineApi = {
  name: 'Sparkline',
  schema: z
    .object({
      values: DynamicValueSchema.describe('一列数，从旧到新（如 closes 的结果）'),
      label: DynamicStringSchema.optional().describe('标题'),
    })
    .strict(),
} satisfies ComponentApi

const HistogramApi = {
  name: 'Histogram',
  schema: z
    .object({
      values: DynamicValueSchema.describe('一列数（如 returns 的结果），按等宽分组画'),
      bins: z.number().int().min(2).max(100).optional().describe('分几格，默认 30'),
      signed: z.boolean().optional().describe('按正负上色并标出 0（看收益分布用）'),
      format: format.optional().describe('两头最小、最大值的写法'),
      label: DynamicStringSchema.optional().describe('标题'),
    })
    .strict(),
} satisfies ComponentApi

const BadgeApi = {
  name: 'Badge',
  schema: z
    .object({
      text: DynamicStringSchema.describe('文字；颜色只是辅助，意思要写在字里'),
      tone: z.enum(['neutral', 'up', 'down', 'warn']).optional(),
    })
    .strict(),
} satisfies ComponentApi

const ButtonApi = {
  name: 'Button',
  schema: z
    .object({
      label: DynamicStringSchema.describe('按钮上的字'),
      action: ActionSchema.describe('functionCall 调本地函数（如 link）；event 把一句话交给 Agent'),
    })
    .strict(),
} satisfies ComponentApi

const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item)) : []

/** A2UI 解析后的子组件：静态写的是 id，模板展开的带数据路径（照它自己 ChildList 的处理）。 */
function children(list: unknown, build: (id: string, basePath?: string) => ReactNode): ReactNode[] {
  if (!Array.isArray(list)) return []
  return list.map((child, i) => {
    if (typeof child === 'string')
      return (
        <div key={`${child}-${i}`} className="kc-an-slot">
          {build(child)}
        </div>
      )
    const ref = child as { id: string; basePath?: string }
    return (
      <div key={`${ref.id}-${ref.basePath}`} className="kc-an-slot">
        {build(ref.id, ref.basePath)}
      </div>
    )
  })
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** 表格与分组列表的行：取数、筛、排、截。 */
const tableOf = (props: {
  rows?: unknown
  filterField?: string
  filterValues?: unknown
  sortBy?: string
  descending?: boolean
  absolute?: boolean
  limit?: number
}): TableData => {
  const data = tableData(props.rows, { sortBy: props.sortBy, descending: props.descending, absolute: props.absolute })
  const rows = filterRows(data.rows, props.filterField, props.filterValues)
  return { ...data, rows: props.limit === undefined ? rows : rows.slice(0, props.limit) }
}

/** 药丸从数据里取：field 的每个不同的值一个，按出现次数从多到少。 */
function pillsFrom(rows: readonly TableRow[], field: string) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const value = row[field]
    if (typeof value === 'string' && value) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => ({ label: value, value }))
}

/** 一个分析组件用一份目录：平台函数接到这个面板的数据源与联动组上。 */
export function createKatanaCatalog(env: AnalysisEnv): Catalog<ReactComponentImplementation> {
  const components: ReactComponentImplementation[] = [
    createComponentImplementation(ColumnApi, ({ props, buildChild }) => (
      <StackView direction="column" gap={props.gap}>
        {children(props.children, buildChild)}
      </StackView>
    )),
    createComponentImplementation(RowApi, ({ props, buildChild }) => (
      <StackView direction="row" gap={props.gap}>
        {children(props.children, buildChild)}
      </StackView>
    )),
    createComponentImplementation(TextApi, ({ props }) => (
      <TextView text={plainText(props.text)} variant={props.variant} />
    )),
    createComponentImplementation(ReadoutApi, ({ props }) => (
      <ReadoutView
        label={plainText(props.label)}
        size={props.size}
        value={formatValue(props.value, props.format, { digits: props.digits, signed: props.signed })}
      />
    )),
    createComponentImplementation(TableApi, ({ props }) => {
      const link = props.link
      const data = tableOf(props)
      return (
        <TableView
          columns={props.columns ?? autoColumns(data.fields ?? [])}
          rows={data.rows}
          reason={data.reason}
          onRow={
            link
              ? (row) => {
                  const symbol = row[link]
                  if (typeof symbol === 'string' && symbol) env.link(symbol)
                }
              : undefined
          }
          rowLabel={link ? (row) => `在联动组里换到 ${plainText(row[link])}` : undefined}
        />
      )
    }),
    createComponentImplementation(GroupedListApi, ({ props }) => {
      const link = props.link
      const data = tableOf(props)
      return (
        <GroupedListView
          columns={props.columns ?? autoColumns(data.fields ?? [])}
          groups={groupRows(data.rows, {
            groupBy: props.groupBy,
            mutedField: props.mutedField,
            mutedValues: props.mutedValues,
          })}
          template={props.groupLabel}
          progress={props.progress}
          mutedLabel={props.mutedLabel}
          reason={data.reason}
          onRow={
            link
              ? (row) => {
                  const symbol = row[link]
                  if (typeof symbol === 'string' && symbol) env.link(symbol)
                }
              : undefined
          }
          rowLabel={link ? (row) => `在联动组里换到 ${plainText(row[link])}` : undefined}
        />
      )
    }),
    createComponentImplementation(FilterPillsApi, ({ props }) => (
      <FilterPillsView
        label={props.label}
        options={props.options ?? (props.field ? pillsFrom(tableData(props.rows).rows, props.field) : [])}
        value={strings(props.value)}
        multiple={props.multiple}
        onValue={(value) => {
          // 绑到数据模型的路径时渲染器给 setValue；写死的值没有，点了不生效（定义校验已要求绑路径）。
          const set: unknown = (props as { setValue?: unknown }).setValue
          if (typeof set === 'function') set(value)
        }}
      />
    )),
    createComponentImplementation(SegmentBarApi, ({ props }) => {
      const data = tableData(props.rows)
      const first = data.rows[0]
      const segments = props.segments.map((segment) => {
        const value = first?.[segment.field]
        return {
          label: segment.label,
          value: typeof value === 'number' && Number.isFinite(value) ? value : 0,
          tone: segment.tone ?? 'neutral',
        }
      })
      return <SegmentBarView label={props.label} segments={segments} reason={data.reason} />
    }),
    createComponentImplementation(GaugeApi, ({ props }) => {
      const min = props.min ?? 0
      const max = props.max ?? 1
      const value = props.value as unknown
      const share =
        typeof value === 'number' && Number.isFinite(value) && max > min
          ? Math.max(0, Math.min(1, (value - min) / (max - min)))
          : null
      return (
        <GaugeView
          label={plainText(props.label)}
          value={formatValue(value, props.format, { digits: props.digits, signed: false })}
          share={share}
          level={
            props.level === undefined || isUnavailable(props.level) ? undefined : plainText(props.level) || undefined
          }
          note={props.note}
        />
      )
    }),
    createComponentImplementation(SparklineApi, ({ props }) => (
      <SparklineView
        values={numbers(props.values)}
        label={props.label === undefined ? undefined : plainText(props.label)}
      />
    )),
    createComponentImplementation(HistogramApi, ({ props }) => (
      <HistogramView
        bins={histogram(numbers(props.values), props.bins ?? 30)}
        signed={props.signed}
        format={props.format}
        label={props.label === undefined ? undefined : plainText(props.label)}
      />
    )),
    createComponentImplementation(BadgeApi, ({ props }) => (
      <BadgeView text={plainText(props.text)} tone={props.tone} />
    )),
    // 渲染器在运行时把动作解析成函数，但它的类型只认 0.9 的动作写法，1.0 的推成了 never：这里按运行时的样子取。
    createComponentImplementation(ButtonApi, ({ props }) => {
      const run: unknown = props.action
      return (
        <ButtonView
          label={plainText(props.label)}
          onClick={() => {
            if (typeof run === 'function') run()
          }}
        />
      )
    }),
  ]
  return new Catalog(CATALOG_ID, 'v1.0', components, createFunctions(env))
}
