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
import { lazy, Suspense, type ReactNode } from 'react'
import { z } from 'zod'
import { histogram } from './calc'
import { citedFrom } from './cite-source'
import { formatValue, isUnavailable, plainText, VALUE_FORMATS } from './format'
import { headlineSegments } from './headline'
import { createFunctions, type AnalysisEnv } from './functions'
import { autoColumns, tableData } from './table-rows'
import { rowsOf, type Row } from './tables'
import { BadgeView } from './views/BadgeView'
import { CiteView } from './views/CiteView'
import { ButtonView } from './views/ButtonView'
import { HeadlineView } from './views/HeadlineView'
import { HistogramView } from './views/HistogramView'
import type { PlotState } from './views/PlotView'
import { NumberInputView } from './views/NumberInputView'
import { SelectView } from './views/SelectView'
import { ReadoutView } from './views/ReadoutView'
import { SparklineView } from './views/SparklineView'
import { StackView } from './views/StackView'
import { TableLoading } from './views/TableLoading'
import { TableView } from './views/TableView'
import { TextView } from './views/TextView'

// 分析组件的目录 katana（决策记录 0011）：渲染端只认这里的组件与函数。组件用我们的 UI 件画；
// 不放图片、链接、网页、iframe，没有下单动作。同一份目录也生成给 Agent 看的说明（describe 是写给它的）。

// 图和 vega 一起按需加载：没用到 Plot 的工具不付这份体积。
const PlotView = lazy(() => import('./views/PlotView').then((module) => ({ default: module.PlotView })))

export const CATALOG_ID = 'katanaview/analysis/v0'

const format = z
  .enum(VALUE_FORMATS)
  .describe(
    '数字的写法：price 价格、percent 百分比（值是小数，0.025 写成 +2.50%）、number 一般数字、compact 紧凑（1.2K、3.4M）、auto 照大小挑（一百万以上紧凑写）、time 毫秒时间戳按显示时区写成时分秒、clock 时分',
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

/** 来源角标：Agent 只写 true；渲染前由平台接到 field 调用上（cite-wiring.ts），所以这里按动态值收（接线后是 /cite/* 路径的清单）。 */
const CITE = DynamicValueSchema.describe('写 true：数旁带来源角标（值用 field 从 query 取的表里取数）')

const HeadlineApi = {
  name: 'Headline',
  schema: z
    .object({
      parts: DynamicValueSchema.describe(
        '结论句，一列：文字或 { "value": 平台函数的调用, "format": "percent|price|number|text", "tone"?: "auto|up|down|accent" }；auto 按正负上色',
      ),
      cite: CITE.optional(),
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
      cite: CITE.optional(),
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
              map: z.record(z.string(), z.string()).optional().describe('文字列取值 → 显示的字，如 { "high": "高" }'),
              unitKey: z.string().optional().describe('数后接这一行哪个字段当单位（4.3 接 % 写成 4.3%）'),
              toneVs: z.string().optional().describe('跟这一行哪个字段比：大涨色、小跌色（公布值比预期）'),
            })
            .strict(),
        )
        .min(1)
        .optional()
        .describe('列；绑 query 的结果时可以不写，按数据集的字段说明出列（表头、单位、百分比）'),
      rows: DynamicValueSchema.describe('一列对象，一个对象一行；用平台函数给（如 stats，或 query 取的表）'),
      link: z.string().optional().describe('哪个字段是品种：给了就能点行，同一联动组的面板换到那个品种'),
      sortBy: z.string().optional().describe('按哪个字段排'),
      descending: z.boolean().optional().describe('从大到小'),
      absolute: z.boolean().optional().describe('按绝对值排（找最极端的）'),
      limit: z.number().int().min(1).max(200).optional().describe('只留前几行'),
      groupBy: z.string().optional().describe('毫秒时间戳字段：按它排好，每到新一天插一行日期'),
      empty: DynamicStringSchema.optional().describe('没有行时表身写的话'),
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

const PlotApi = {
  name: 'Plot',
  schema: z
    .object({
      spec: z
        .record(z.string(), z.unknown())
        .describe(
          'Vega-Lite 规格（子集）：data 只写 { "name": "…" }；mark 只许 point、line、area、bar、rect、rule、tick、text、arc 等；layer 最多 8 层',
        ),
      // 整个对象按动态值解析（A2UI 不展开 record 里的函数调用）：{ 规格里的 data.name: 平台函数的调用 }。
      data: DynamicValueSchema.describe('规格里的 data.name → 平台函数的输出（stats、query、transform、closes）'),
      params: DynamicValueSchema.optional().describe(
        '写 { "path": "/params" }：输入控件的值进图，规格里 params 同名的参数跟着变',
      ),
      label: DynamicStringSchema.optional().describe('给读屏用的图名'),
    })
    .strict(),
} satisfies ComponentApi

const NumberInputApi = {
  name: 'NumberInput',
  schema: z
    .object({
      label: DynamicStringSchema.describe('名字，写清单位'),
      value: DynamicNumberSchema.describe(
        '绑到 { "path": "/params/名字" }；默认值写在 dataModel.params 里。函数参数、transform 表达式（按名字用）、Plot 的 params 都读它',
      ),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().positive().optional().describe('方向键与拖动的步长，默认 1'),
      unit: z.string().max(8).optional().describe('数后面的单位，如 %、USDT'),
    })
    .strict(),
} satisfies ComponentApi

const SelectApi = {
  name: 'Select',
  schema: z
    .object({
      label: DynamicStringSchema.describe('名字'),
      value: DynamicStringSchema.describe(
        '绑到 { "path": "/params/名字" }；默认值（options 里某一项的 value）写在 dataModel.params 里',
      ),
      options: z
        .array(z.object({ value: z.string().max(64), label: z.string().max(64) }).strict())
        .min(2)
        .max(30)
        .describe('可选项：value 写进参数，label 给人看（如周期 { "value": "H1", "label": "1 小时" }）'),
    })
    .strict(),
} satisfies ComponentApi

const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item)) : []

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Plot 的 data（名字 → 函数输出）整理成画图要的状态：有一个还没到就是没到；有取不到的写第一个原因。 */
function plotInputs(data: unknown): { state: PlotState } {
  const tables: Record<string, readonly Row[]> = {}
  let pending = false
  for (const [name, value] of Object.entries(isRecord(data) ? data : {})) {
    const rows = rowsOf(value)
    if (rows === undefined) pending = true
    else if (isUnavailable(rows)) return { state: { kind: 'unavailable', reason: rows.unavailable } }
    else tables[name] = rows
  }
  return { state: pending ? { kind: 'pending' } : { kind: 'ready', tables } }
}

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
    createComponentImplementation(HeadlineApi, ({ props }) => (
      <HeadlineView
        segments={headlineSegments(props.parts)}
        cite={<CiteView sources={citedFrom(props.cite)} openTable={env.openTable} />}
      />
    )),
    createComponentImplementation(ReadoutApi, ({ props }) => (
      <ReadoutView
        label={plainText(props.label)}
        size={props.size}
        value={formatValue(props.value, props.format, { digits: props.digits, signed: props.signed })}
        cite={<CiteView sources={citedFrom(props.cite)} openTable={env.openTable} />}
      />
    )),
    createComponentImplementation(TableApi, ({ props }) => {
      const link = props.link
      const data = tableData(props.rows, props)
      return (
        // rows 绑的函数还没回来（query 在取数）：500ms 后才出骨架，出过的表格到了从模糊揭示；写了列的先画真表头，骨架只占行区；
        // 2s 说仍在加载，10s 转琥珀条加重试（ui/Loading，#1234）。
        <TableLoading
          pending={props.rows === undefined}
          columns={props.columns}
          fetching={env.fetching}
          onRetry={env.retry}
        >
          <TableView
            columns={props.columns ?? autoColumns(data.fields ?? [])}
            rows={data.rows}
            reason={data.reason}
            groupBy={props.groupBy}
            empty={props.empty === undefined ? undefined : plainText(props.empty)}
            stale={data.stale}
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
        </TableLoading>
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
    createComponentImplementation(PlotApi, ({ props }) => {
      const { state } = plotInputs(props.data)
      const params = isRecord(props.params) ? props.params : {}
      return (
        <Suspense fallback={<span className="kc-an-chart-empty">—</span>}>
          <PlotView
            spec={props.spec}
            state={state}
            params={params}
            label={props.label === undefined ? '' : plainText(props.label)}
          />
        </Suspense>
      )
    }),
    createComponentImplementation(NumberInputApi, ({ props }) => (
      <NumberInputView
        label={plainText(props.label)}
        value={typeof props.value === 'number' ? props.value : 0}
        onValue={(value) => props.setValue(value)}
        min={props.min}
        max={props.max}
        step={props.step}
        unit={props.unit}
      />
    )),
    createComponentImplementation(SelectApi, ({ props }) => (
      <SelectView
        label={plainText(props.label)}
        value={typeof props.value === 'string' ? props.value : null}
        options={props.options.map((option) => [option.value, option.label] as const)}
        onValue={(value) => props.setValue(value)}
      />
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
