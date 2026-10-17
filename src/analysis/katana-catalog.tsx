// SPDX-License-Identifier: AGPL-3.0-only
import { createComponentImplementation, type ReactComponentImplementation } from '@a2ui/react/v0_9'
import { Catalog, type ComponentApi } from '@a2ui/web_core/catalog'
import {
  ActionSchema,
  ChildListSchema,
  DynamicNumberSchema,
  DynamicStringSchema,
  DynamicValueSchema,
} from '@a2ui/web_core/v1_0'
import type { ReactNode } from 'react'
import { z } from 'zod'
import { histogram } from './calc'
import { formatValue, plainText, VALUE_FORMATS } from './format'
import { createFunctions, type AnalysisEnv } from './functions'
import { tableRows } from './table-rows'
import { BadgeView } from './views/BadgeView'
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
    '数字的写法：price 价格、percent 百分比（值是小数，0.025 写成 +2.50%）、number 一般数字、compact 紧凑（1.2K、3.4M）',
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

const TableApi = {
  name: 'Table',
  schema: z
    .object({
      columns: z
        .array(
          z
            .object({
              key: z.string().describe('行对象里的字段'),
              label: z.string().describe('表头'),
              format: z
                .enum([...VALUE_FORMATS, 'text'])
                .optional()
                .describe('数字的写法；text 原样写'),
              digits: z.number().int().min(0).max(8).optional(),
              signed: z.boolean().optional().describe('带正负号并按正负上色；百分比默认带'),
            })
            .strict(),
        )
        .min(1)
        .describe('列'),
      rows: DynamicValueSchema.describe('一列对象，一个对象一行；用平台函数给（如 stats）'),
      link: z.string().optional().describe('哪个字段是品种：给了就能点行，同一联动组的面板换到那个品种'),
      sortBy: z.string().optional().describe('按哪个字段排'),
      descending: z.boolean().optional().describe('从大到小'),
      absolute: z.boolean().optional().describe('按绝对值排（找最极端的）'),
      limit: z.number().int().min(1).max(200).optional().describe('只留前几行'),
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

/** 组件名单：定义校验用（目录外的组件不进渲染）。 */
export const COMPONENT_NAMES: readonly string[] = [
  ColumnApi,
  RowApi,
  TextApi,
  ReadoutApi,
  TableApi,
  SparklineApi,
  HistogramApi,
  BadgeApi,
  ButtonApi,
].map((api) => api.name)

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
      const rows = tableRows(props.rows, props)
      return (
        <TableView
          columns={props.columns}
          rows={rows}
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
