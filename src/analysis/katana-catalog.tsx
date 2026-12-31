// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- .describe() 的中文是写给 Agent 看的组件说明（同 agent-guide.ts），不是界面文案，不随界面语言变；界面上的字（读屏名、工具条、汇总）在下面都经 t 翻 */
import { createComponentImplementation, type ReactCatalogComponent } from '@a2ui/react/v0_9'
import { Catalog, type ComponentApi } from '@a2ui/web_core/catalog'
import {
  ActionSchema,
  ChildListSchema,
  DynamicNumberSchema,
  DynamicStringListSchema,
  DynamicStringSchema,
  DynamicValueSchema,
} from '@a2ui/web_core/v1_0'
import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { lazy, Suspense, use, useMemo, type ReactNode } from 'react'
import { z } from 'zod'
import { ChipGroup, Grid as GridLayout, Sidebar as SidebarLayout, type SpaceStep } from '@katana-ui/react'
import { formatDate, formatDateTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { datasetZone } from '../time/zone'
import { histogram } from './calc'
import { kitComponents } from './kit-catalog'
import { citedFrom } from './cite-source'
import { formatValue, isStaleValue, isUnavailable, plainText, VALUE_FORMATS } from './format'
import { headlineSegments } from './headline'
import { createFunctions, LINK_CHANNELS, type AnalysisEnv, type LinkChannel } from './functions'
import { insightAxes } from './view-switch'
import { AnalysisSelection, linkAction, seriesScope } from './row-link'
import { groupRows } from './groups'
import {
  autoColumns,
  BADGE_TONES,
  CELL_CHANNELS,
  CELL_ITEMS,
  filterRows,
  matchRows,
  RULE_TONES,
  missingOf,
  tableData,
  tableRows,
  type CellPick,
  type TableData,
  type TableRow,
} from './table-rows'
import { scatterPlan, tableRowLimit } from './gpu/scatter-plan'
import { webGpuAvailable } from './gpu/webgpu'
import { rowsOf, type Row } from './tables'
import { BadgeView } from './views/BadgeView'
import { BarListView } from './views/BarListView'
import { FeedView } from './views/FeedView'
import { missingNewsNames } from './news-source'
import { useBoardFocus, useRelated, type BoardFocus, type Related } from './adapters/board-focus'
import { sameTheme } from '@katanaview/market/cn-themes'
import { InsightView } from './views/InsightView'
import { SeriesView } from './views/SeriesView'
import { MarketHeat } from './adapters/MarketHeat'
import { LadderBoard } from './adapters/LadderBoard'
import { TimelineStrip } from './adapters/TimelineStrip'
import { AttributionChart } from './adapters/AttributionChart'
import { DateRangeField, asRange } from './adapters/DateRangeField'
import { EventCalendarView } from './adapters/EventCalendarView'
import { RatingDial } from './adapters/RatingDial'
import { MeterGauge, meterTone } from './adapters/MeterGauge'
import { LcdFigure } from './adapters/LcdFigure'
import { KpiTile } from './adapters/KpiTile'
import { lightOf, StatusLight } from './adapters/StatusLight'
import {
  attributionItems,
  calendarEvents,
  ladderLevels,
  ratingGroups,
  ratingItems,
  seriesEventPlaces,
  seriesRegimes,
  timelineEvents,
} from './pieces'
import { ReasonText } from '../ui/ReasonText'
import { WaterfallView } from './views/WaterfallView'
import { waterfallBars } from './waterfall'
import { GaugeView } from './views/GaugeView'
import { GroupedTable } from './adapters/GroupedTable'
import { DistributionChart } from './adapters/DistributionChart'
import { SegmentGauge } from './adapters/SegmentGauge'
import { CiteView } from './views/CiteView'
import { ButtonView } from './views/ButtonView'
import { HeadlineView } from './views/HeadlineView'
import { HistogramView } from './views/HistogramView'
import type { PlotState } from './views/PlotView'
import { NumberInputView } from './views/NumberInputView'
import { TextInputView } from './views/TextInputView'
import { SelectView } from './views/SelectView'
import { ReadoutCard } from './adapters/ReadoutCard'
import { SparklineView } from './views/SparklineView'
import { StackView } from './views/StackView'
import { TableLoading } from './views/TableLoading'
import { DataTable, daySections } from './adapters/DataTable'
import { TextView } from './views/TextView'
import { createCnComponents } from './cn-catalog'
import { createIndexComponents } from './index-catalog'

// 分析组件的目录 katana（决策记录 0011）：渲染端只认这里的组件与函数。组件用我们的 UI 件画；
// 不放图片、链接、网页、iframe，没有下单动作。同一份目录也生成给 Agent 看的说明（describe 是写给它的）。

// 图和 vega 一起按需加载：没用到 Plot 的工具不付这份体积。
const PlotView = lazy(() => import('./views/PlotView').then((module) => ({ default: module.PlotView })))

export const CATALOG_ID = 'katanaview/analysis/v0'

const format = z
  .enum(VALUE_FORMATS)
  .describe(
    'price 价格、percent 百分比（0.025 即 +2.50%）、number 普通、compact 缩写（A 股万/亿）、cnAmount A 股金额、auto 按量级；毫秒时间戳按显示时区 time 时分秒、clock 时分、datetime 月日时分',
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

/**
 * 排版原语的间距刻度名（@katana-ui/tokens 的 spacing，KatanaUI 的 SPACE_STEPS，从小到大）：KatanaUI 只导出类型不导出名单，
 * 这里按类型写一份；KatanaUI 加减刻度时 Record 的键对不上，编译红。
 */
const SPACE: Record<SpaceStep, true> = {
  'space-hair': true,
  'space-1': true,
  'space-dense': true,
  'space-2': true,
  'space-3': true,
  'space-4': true,
  'space-5': true,
  'space-6': true,
  'space-8': true,
}
const SPACE_GAP = z.enum(Object.keys(SPACE) as [SpaceStep, ...SpaceStep[]])

const GridApi = {
  name: 'Grid',
  schema: z
    .object({
      children: ChildListSchema.describe('子组件的 id，等宽格，按顺序从左到右、一行放不下换行'),
      min: z.number().min(120).max(960).optional().describe('每格最小宽（px），放得下几列就几列；默认 240'),
      gap: SPACE_GAP.optional().describe('格与格的间距（间距刻度名，默认 space-3）'),
    })
    .strict(),
} satisfies ComponentApi

const SidebarApi = {
  name: 'Sidebar',
  schema: z
    .object({
      children: ChildListSchema.describe('恰好两个子组件的 id：一窄一宽，放不下上下叠'),
      side: z.enum(['start', 'end']).optional().describe('哪个是窄的：start 第一个（默认）、end 最后一个'),
      sideWidth: z.number().min(80).max(640).optional().describe('窄的那块的宽度（px），默认 240'),
      contentMin: z
        .number()
        .min(0.2)
        .max(0.9)
        .optional()
        .describe('宽的那块最少占几成（0 到 1），再少就上下叠；默认 0.5'),
      gap: SPACE_GAP.optional().describe('两块的间距（间距刻度名，默认 space-3）'),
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
        '结论句，一列：文字或 { "value": 平台函数的调用, "format": "percent|price|number|compact|cnAmount|text", "tone"?: "auto|up|down|accent" }；auto 按正负上色',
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
      display: z.enum(['card', 'lcd']).optional().describe('lcd 读数窗，只给少数关键数'),
      note: DynamicStringSchema.optional().describe('lcd 数下的小字（只 lcd 画）'),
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
        '这一格怎么画：readout 读数（默认）；badge 徽标（颜色按 tones 查）；bar 进度条（0 到 max）；centerBar 以 0 为中线的正负条（看涨跌、净额）；A 股：streak 连板（板数或「3天2板」文字）、limitStatus 涨停状态（sealed、resealed、broken、limitDown、oneWord、auctionLimit）、board 板块标（值是代码）、seats 龙虎榜席位一排；spark 行里的迷你线（数字数组的 JSON 文字）；symbol 品种圆标加名称（值是名称）',
      ),
    tones: z
      .record(z.string(), z.enum(BADGE_TONES))
      .optional()
      .describe('徽标：值 → 颜色（neutral、up、down、warn），没列的值是 neutral'),
    max: z.number().positive().optional().describe('进度条的满格，默认 1'),
    map: z.record(z.string(), z.string()).optional().describe('文字列、徽标取值 → 显示的字，如 { "high": "高" }'),
    unitKey: z.string().optional().describe('数后接这一行哪个字段当单位（4.3 接 % 写成 4.3%）'),
    toneVs: z.string().optional().describe('跟这一行哪个字段比：大涨色、小跌色（公布值比预期）'),
    channel: z.enum(CELL_CHANNELS).optional().describe('点这一格把值写进联动通道（题材列写 sector）'),
    nameKey: z.string().optional().describe('board 列：用哪个字段的名字认 ST'),
    codeKey: z.string().optional().describe('symbol 列：代码的字段，默认 symbol'),
    hideEmpty: z.boolean().optional().describe('整列都没有数就不出这一列'),
    pin: z.boolean().optional().describe('窄了也尽量留着：收列时排在其余列前面'),
    rules: z
      .array(
        z
          .object({
            gt: z.number().optional().describe('大于'),
            gte: z.number().optional().describe('大于等于'),
            lt: z.number().optional().describe('小于'),
            lte: z.number().optional().describe('小于等于'),
            tone: z.enum(RULE_TONES).describe('色调（不收色值）'),
            fill: z.boolean().optional().describe('整格铺底色'),
          })
          .strict(),
      )
      .max(6)
      .optional()
      .describe('规则上色：第一条满足的生效，如 { "gte": 1e8, "tone": "up" }'),
  })
  .strict()

const linkAs = z.enum(LINK_CHANNELS).optional().describe('联动通道')

/** 表格与分组列表共用的属性：列、行、联动、排序、筛选。 */
const tableProps = {
  columns: z
    .array(ColumnSchema)
    .min(1)
    .optional()
    .describe('列；绑 query 的结果时可以不写，按数据集的字段说明出列（表头、单位、百分比）'),
  rows: DynamicValueSchema.describe('一列对象，一个对象一行；用平台函数给（如 stats，或 query 取的表）'),
  link: z.string().optional().describe('联动列，空串关闭'),
  linkAs,
  sortBy: z.string().optional().describe('按哪个字段排'),
  descending: z.boolean().optional().describe('从大到小'),
  absolute: z.boolean().optional().describe('按绝对值排（找最极端的）'),
  limit: z.number().int().min(1).max(200).optional().describe('只留前几行'),
  groupBy: z.string().optional().describe('毫秒时间戳字段：按它排好，每到新一天插一行日期'),
  empty: DynamicStringSchema.optional().describe('没有行时表身写的话'),
  filterField: z.string().optional().describe('按哪个字段筛（配 FilterPills 用）'),
  filterValues: DynamicStringListSchema.optional().describe(
    '只留 filterField 的值在这里面的行；绑到 FilterPills 写的那个路径（如 { "@path": "/status" }），空的不筛',
  ),
  matchField: z.string().optional().describe('另一道筛：只留这个字段等于 matchValue 的行（如行业 = 联动组选的板块）'),
  matchValue: DynamicStringSchema.optional().describe('matchField 要等于的值；绑 { "@path": "/sector" }，空串不筛'),
  matchEmpty: DynamicStringSchema.optional().describe(
    '按 matchValue 筛完一行不剩时表身写的话（比如板块不是行业、筛不到）',
  ),
}

const TableApi = {
  name: 'Table',
  schema: z
    .object({
      ...tableProps,
      // #2661：联动组当前的品种那一行标一道强调色，跟点过、键盘停着的行分开（点了没换成功时不误导）。
      current: DynamicStringSchema.optional().describe('绑 /symbol，标出当前行'),
      showMissing: z.boolean().optional().describe('表上写明缺什么'),
    })
    .strict(),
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
        '选中的值：绑到数据模型的一个路径（{ "@path": "/status" }），别的组件按它筛',
      ),
      options: z
        .array(z.object({ label: z.string(), value: z.string() }).strict())
        .optional()
        .describe('药丸：显示的字与写进去的值'),
      rows: DynamicValueSchema.optional().describe('从数据里取药丸：一列对象或 query 的结果，配 field'),
      field: z.string().optional().describe('rows 的字段，每个值一个药丸'),
      labelField: z.string().optional().describe('药丸上写的字段'),
      multiple: z.boolean().optional().describe('多选；默认单选，再点一下选中的就回到全部'),
      counts: DynamicValueSchema.optional().describe('药丸上的命中数：取第一行，键是 options 的 value'),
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
      display: z
        .enum(['bar', 'meter', 'needle', 'sync'])
        .optional()
        .describe(
          'meter 点阵条、needle 指针刻度（0–100 是 min 到 max 的百分位）、sync 齿条（只给进度）；阈值只在这三种画，mark 只在 meter、sync 画',
        ),
      warnAbove: z.number().optional().describe('到此转琥珀'),
      dangerBelow: z.number().optional().describe('低于转红'),
      mark: z.number().optional().describe('上限线（meter、sync）'),
    })
    .strict(),
} satisfies ComponentApi

const SparklineApi = {
  name: 'Sparkline',
  schema: z
    .object({
      values: DynamicValueSchema.describe('一列数，从旧到新（如 closes 的结果）'),
      label: DynamicStringSchema.optional().describe('标题'),
      display: z
        .enum(['line', 'tile'])
        .optional()
        .describe('tile KPI 瓦片，要写 value；value 到 lowerIsBetter 只 tile 画'),
      value: DynamicNumberSchema.optional().describe('tile 的数'),
      format: z.enum(VALUE_FORMATS).optional().describe('tile 的数的写法'),
      change: DynamicNumberSchema.optional().describe('变化（小数）'),
      threshold: z.number().optional().describe('阈值虚线'),
      lowerIsBetter: z.boolean().optional().describe('越低越好'),
    })
    .strict(),
} satisfies ComponentApi

const HistogramApi = {
  name: 'Histogram',
  schema: z
    .object({
      values: DynamicValueSchema.optional().describe('一列数（如 returns 的结果），按等宽分组画；和 rows 二选一'),
      bins: z.number().int().min(2).max(100).optional().describe('分几格，默认 30'),
      signed: z.boolean().optional().describe('按正负上色并标出 0（看收益分布用）'),
      format: format.optional().describe('两头最小、最大值的写法'),
      label: DynamicStringSchema.optional().describe('标题'),
      rows: DynamicValueSchema.optional().describe(
        '分好档的分布（如 query 取的涨跌分布）：取第一行，每档一个字段，配 buckets；和 values 二选一',
      ),
      buckets: z
        .array(
          z
            .object({
              label: z.string().describe('档名（如「>7%」）'),
              field: z.string().describe('第一行的哪个字段是这一档的家数'),
              tone: z.enum(BADGE_TONES).optional(),
            })
            .strict(),
        )
        .min(1)
        .max(20)
        .optional()
        .describe('从左到右的档；柱顶标家数，下面一行按颜色汇总'),
      summary: z
        .array(z.object({ label: z.string(), tone: z.enum(BADGE_TONES) }).strict())
        .optional()
        .describe(
          '汇总那一行，按颜色加家数（只认 up、neutral、down，每种一项，按涨、平、跌排；给空的不写这一行）；默认「上涨 · 平 · 下跌」',
        ),
    })
    .strict(),
} satisfies ComponentApi

const BarListApi = {
  name: 'BarList',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('一列对象或 query 的结果（如板块行情）'),
      nameField: z.string().describe('名称的字段'),
      valueField: z.string().describe('涨跌幅的字段（小数），画以 0 为中线的正负条'),
      detailed: z.boolean().optional().describe('列表模式：再画涨跌家数比例条与前几只成分股（照长桥「热门板块」）'),
      upField: z.string().optional().describe('列表模式：上涨家数的字段'),
      downField: z.string().optional().describe('列表模式：下跌家数的字段'),
      membersField: z
        .string()
        .optional()
        .describe('列表模式：成分股的字段，一列 { name, changePercent }（小数），按给的顺序取前几只'),
      members: z.number().int().min(1).max(8).optional().describe('列表模式：写几只成分股，默认 4'),
      link: z.string().optional().describe('联动列'),
      linkAs,
      sortBy: z.string().optional().describe('按哪个字段排；默认按 valueField 从大到小'),
      descending: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional().describe('只留前几行'),
    })
    .strict(),
} satisfies ComponentApi

const FeedApi = {
  name: 'Feed',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('一列对象或 query 的结果（如盘口异动）；新的在上面'),
      timeField: z.string().describe('时刻的字段（毫秒时间戳）'),
      nameField: z.string().describe('名字的字段'),
      typeField: z.string().describe('异动类型的字段'),
      map: z
        .record(z.string(), z.string())
        .optional()
        .describe('类型的取值 → 显示的字，如 { "rocket_launch": "火箭发射" }；没列的原样写'),
      valueField: z.string().optional().describe('数值的字段'),
      detailField: z.string().optional().describe('第二行说明的字段（如涨停原因），灰字、一行'),
      sourceField: z
        .string()
        .optional()
        .describe('来源编号的字段（如快讯的 sources，几家用「,」连起来），写在名字后面'),
      format: format.optional().describe('数值的写法，默认 auto'),
      keyField: z.string().optional().describe('认一条的字段；不给按时刻加名字认（新来的短暂高亮）'),
      link: z.string().optional().describe('点一行联动的字段'),
      linkAs,
      limit: z.number().int().min(1).max(200).optional().describe('只留最新的几条'),
    })
    .strict(),
} satisfies ComponentApi

const InsightApi = {
  name: 'AiInsightCard',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('时序表'),
      label: z.string(),
      xField: z.string().optional().describe('默认时间列'),
      valueField: z.string().optional().describe('默认首个值或百分比'),
      summary: DynamicStringSchema.optional().describe('可选解读'),
      format: format.optional().describe('单位'),
      link: z.string().optional(),
      linkAs,
    })
    .strict(),
} satisfies ComponentApi

const SeriesApi = {
  name: 'Series',
  schema: z
    .object({
      label: z.string().optional().describe('标题'),
      rows: DynamicValueSchema.describe('一列对象或 query 的结果，一行一个时点，旧在前'),
      xField: z.string().describe('横轴的字段：日子（文字）或时刻（毫秒时间戳）'),
      link: z.string().optional(),
      linkAs,
      series: z
        .array(
          z
            .object({
              field: z.string(),
              label: z.string(),
              kind: z
                .enum(['line', 'bar', 'area'])
                .optional()
                .describe('默认 line；area 是线加填到 0 线（或图底）的面积'),
            })
            .strict(),
        )
        .min(1)
        .max(6)
        .describe('同一个单位的几条；不同单位分开画，没有第二纵轴'),
      events: DynamicValueSchema.optional().describe(
        '事件旗的行（query 的结果，如板块异动）：每行落在横轴的一点上，图上方立旗、虚线连到线上；多了叠起来，悬停展开；要同时写 eventFields；有事件时不画 regimes',
      ),
      eventFields: z
        .object({
          xField: z.string().describe('事件的时间字段，跟横轴字段同一种单位'),
          labelField: z.string().describe('旗上写的字'),
          detailField: z.string().optional().describe('第二行字（如龙头股）'),
          toneField: z.string().optional().describe('取值 up、down、mixed，决定旗边的颜色'),
          link: z.string().optional().describe('点一面旗联动的字段'),
          linkAs,
        })
        .strict()
        .optional()
        .describe('事件行各字段的写法'),
      format: format.optional().describe('纵轴数的写法'),
      regimes: z
        .object({
          field: z.string().describe('每一行的哪个字段是当时所处的状态（如情绪档位）'),
          label: z.string().optional().describe('状态带的读屏名，默认「状态」'),
          states: z
            .array(
              z
                .object({
                  value: z.string().describe('field 的取值'),
                  label: z.string().describe('图例里写的名字'),
                  color: z.number().int().min(1).max(7).optional().describe('系列色 1 到 7，不写按次序挑'),
                })
                .strict(),
            )
            .min(1)
            .max(7)
            .describe('有哪些状态；值不在这里的行不画'),
        })
        .strict()
        .optional()
        .describe(
          '横轴下的状态带 { field, label?, states: [{ value, label, color?（1–7） }] }：每行 field 的值是当时的状态；颜色是类别不是好坏',
        ),
    })
    .strict(),
} satisfies ComponentApi

const choice = z.object({ label: z.string(), field: z.string() }).strict()

const TreemapApi = {
  name: 'Treemap',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('一列对象或 query 的结果（如全市场快照），一行一只票'),
      nameField: z.string().describe('格子里写的名字'),
      sizes: z.array(choice).min(1).max(6).describe('「大小来自」的选项（市值、成交额…），第一项默认；另有「一样大」'),
      colors: z.array(choice).min(1).max(6).describe('「颜色来自」的选项（涨跌幅这类小数），第一项默认'),
      groups: z.array(choice).max(4).optional().describe('「分组」的选项（板块、行业），第一项默认；另有「不分组」'),
      limit: z.number().positive().optional().describe('色例两端是多少（小数），默认 0.03（±3%）'),
      link: z.string().optional().describe('点一格联动的字段'),
      linkAs,
    })
    .strict(),
} satisfies ComponentApi

const WaterfallApi = {
  name: 'Waterfall',
  schema: z
    .object({
      label: z.string().optional().describe('标题'),
      rows: DynamicValueSchema.describe('一列对象或 query 的结果；取第一行'),
      start: choice.describe('起点：名字与第一行的字段'),
      steps: z.array(choice).min(1).max(12).describe('中间的加减，按顺序；正的加、负的减'),
      end: z.string().describe('终点的名字（数是起点加各项）'),
      format: format.optional().describe('数的写法，默认 auto'),
    })
    .strict(),
} satisfies ComponentApi

const BadgeApi = {
  name: 'Badge',
  schema: z
    .object({
      text: DynamicStringSchema.describe('文字；颜色只是辅助，意思要写在字里'),
      tone: z.enum(['neutral', 'up', 'down', 'warn']).optional(),
      light: z
        .record(z.string(), z.enum(['off', 'on', 'ok', 'warn', 'danger']))
        .optional()
        .describe('指示灯 { 取值: off|on|ok|warn|danger }，没列的熄；只给真实状态；写了它不写 tone'),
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
        '写 { "@path": "/params" }：输入控件的值进图，规格里 params 同名的参数跟着变',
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
        '绑到 { "@path": "/params/名字" }；默认值写在 dataModel.params 里。函数参数、transform 表达式（按名字用）、Plot 的 params 都读它',
      ),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().positive().optional().describe('方向键与拖动的步长，默认 1'),
      unit: z.string().max(8).optional().describe('数后面的单位，如 %、USDT'),
    })
    .strict(),
} satisfies ComponentApi

const TextInputApi = {
  name: 'TextInput',
  schema: z
    .object({
      label: DynamicStringSchema.describe('名字'),
      value: DynamicStringSchema.describe(
        '绑到 { "@path": "/params/名字" }；默认值（可以是空串）写在 dataModel.params 里；回车或离开输入框时才写进去',
      ),
      placeholder: z.string().max(64).optional().describe('空着时的提示'),
    })
    .strict(),
} satisfies ComponentApi

const SelectApi = {
  name: 'Select',
  schema: z
    .object({
      label: DynamicStringSchema.describe('名字'),
      value: DynamicStringSchema.describe(
        '绑到 { "@path": "/params/名字" }；默认值（options 里某一项的 value）写在 dataModel.params 里',
      ),
      options: z
        .array(z.object({ value: z.string().max(64), label: z.string().max(64) }).strict())
        .min(2)
        .max(30)
        .describe('可选项：value 写进参数，label 给人看（如周期 { "value": "H1", "label": "1 小时" }）'),
    })
    .strict(),
} satisfies ComponentApi

const field = (what: string) => z.string().describe(what)
const ROWS = DynamicValueSchema.describe('query 的结果，一行一项')

const LadderApi = {
  name: 'Ladder',
  schema: z
    .object({
      rows: ROWS,
      boardField: field('连板数（整数）'),
      codeField: field('代码，点一行联动'),
      nameField: field('名称'),
      changeField: field('涨跌幅（小数）'),
      statusField: field('状态：sealed 封住、broken 炸板、down 跌停、none 没涨停'),
      statusMap: z
        .record(z.string(), z.enum(['sealed', 'broken', 'down', 'none']))
        .optional()
        .describe('状态取值 → 四个之一'),
      firstSealField: field('首封时刻（文字）').optional(),
      sealAmountField: field('封单额').optional(),
      opensField: field('开板次数').optional(),
      industryField: field('行业').optional(),
      promotedField: field('本层晋级只数').optional(),
      candidatesField: field('本层候选只数').optional(),
    })
    .strict(),
} satisfies ComponentApi

const TimelineApi = {
  name: 'Timeline',
  schema: z
    .object({
      label: z.string().describe('读屏名'),
      rows: ROWS,
      timeField: field('时刻（毫秒时间戳）'),
      labelField: field('说明'),
      kindField: field('类别：anomaly、notice、fill、alert、run').optional(),
      kindMap: z
        .record(z.string(), z.enum(['anomaly', 'notice', 'fill', 'alert', 'run']))
        .optional()
        .describe('类别取值 → 五个之一'),
      symbolField: field('品种，点一件联动').optional(),
      linkAs,
      session: z
        .array(z.tuple([z.number(), z.number()]))
        .min(1)
        .max(4)
        .optional()
        .describe('交易时段（零点起的分钟），默认 A 股'),
    })
    .strict(),
} satisfies ComponentApi

const AttributionApi = {
  name: 'Attribution',
  schema: z
    .object({
      title: z.string().describe('标题'),
      rows: ROWS,
      labelField: field('项目名'),
      valueField: field('数，正负都行'),
      format: format.optional().describe('数的写法，默认 auto'),
    })
    .strict(),
} satisfies ComponentApi

const DateRangeApi = {
  name: 'DateRange',
  schema: z
    .object({
      value: DynamicValueSchema.describe('绑 { "@path": "/params/名字" }；值 { "start", "end" }（YYYY-MM-DD）'),
    })
    .strict(),
} satisfies ComponentApi

const CalendarApi = {
  name: 'Calendar',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('一行一个经济事件'),
      timeField: field('时刻（毫秒时间戳）'),
      nameField: field('事件名'),
      regionField: field('国家代码'),
      regionNameField: field('地区名').optional(),
      importanceField: field('重要程度 1 到 3').optional(),
      actualField: field('实际值').optional(),
      forecastField: field('预期值').optional(),
      previousField: field('前值').optional(),
    })
    .strict(),
} satisfies ComponentApi

const RatingApi = {
  name: 'Rating',
  schema: z
    .object({
      rows: DynamicValueSchema.describe('取第一行'),
      groups: z
        .array(
          z
            .object({
              label: z.string(),
              valueField: field('分数，−1 强卖到 +1 强买'),
              sellField: field('卖出个数'),
              neutralField: field('中性个数'),
              buyField: field('买入个数'),
            })
            .strict(),
        )
        .min(1)
        .max(3)
        .describe('评级盘，各盘字段见子项'),
      itemsField: field('每项明细，technicalRating 的 items').optional(),
    })
    .strict(),
} satisfies ComponentApi

const numbers = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number' && Number.isFinite(item)) : []

/** 有没有数：没到、取不到、不是有限数都是没有；停住的值（决策记录 0037）算有，写的是最后一次的数。 */
const present = (value: unknown): boolean =>
  isStaleValue(value) ? present(value.value) : typeof value === 'number' && Number.isFinite(value)

/** 一行小字：没给、取不到写成空的都当没有。 */
const textOf = (value: unknown): string | undefined => (value === undefined ? undefined : plainText(value) || undefined)

/** Gauge 的 display 到 KatanaUI Meter 的形态名。 */
const METER_DISPLAY = { meter: 'bar', needle: 'gauge', sync: 'sync' } as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Plot 的 data（名字 → 函数输出）整理成画图要的状态：有一个还没到就是没到；有取不到的写第一个原因。 */
function plotInputs(data: unknown, limit: number): { state: PlotState } {
  const tables: Record<string, readonly Row[]> = {}
  let pending = false
  for (const [name, value] of Object.entries(isRecord(data) ? data : {})) {
    const rows = rowsOf(value, limit)
    if (rows === undefined) pending = true
    else if (isUnavailable(rows)) return { state: { kind: 'unavailable', reason: rows.unavailable } }
    else tables[name] = rows
  }
  return { state: pending ? { kind: 'pending' } : { kind: 'ready', tables } }
}

/** 行数上限随画法定（#1922）：只有走 ChartGPU 的散点放开；探测 WebGPU 只在认得的散点上做，结果缓存。 */
function PlotWithData(props: {
  spec: Record<string, unknown>
  data: unknown
  params: Record<string, unknown>
  label: string
}) {
  const plan = useMemo(() => scatterPlan(props.spec), [props.spec])
  const gpu = plan ? use(webGpuAvailable()) : false
  const { state } = plotInputs(props.data, tableRowLimit(plan, gpu))
  return <PlotView spec={props.spec} state={state} params={props.params} label={props.label} />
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

/** 药丸配上命中数（#2463）：counts 是一行对象，键是药丸的 value；不是数的不写（取不到不当成 0）。已经带了数的药丸（pillsFrom 数出来的）不动。 */
const pillCounts = <P extends { value: string; count?: number }>(pills: readonly P[], counts: Row | undefined): P[] =>
  pills.map((pill) => {
    const count = counts?.[pill.value]
    return typeof count === 'number' && Number.isFinite(count) && pill.count === undefined ? { ...pill, count } : pill
  })

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** 表格与分组列表的行：取数、筛、排、截。 */
export const tableOf = (
  props: {
    rows?: unknown
    filterField?: string
    filterValues?: unknown
    matchField?: string
    matchValue?: unknown
    matchEmpty?: unknown
    sortBy?: string
    descending?: boolean
    absolute?: boolean
    limit?: number
  },
  related?: Related,
  focus?: BoardFocus | null,
): TableData => {
  const data = tableData(props.rows, { sortBy: props.sortBy, descending: props.descending, absolute: props.absolute })
  const match = typeof props.matchValue === 'string' ? props.matchValue : ''
  const filtered = filterRows(data.rows, props.filterField, props.filterValues)
  const matched = matchRows(filtered, props.matchField, match)
  // 看板选中了题材：有关的先排到前面再截，不然截掉的正好是它们（#3124）。
  const rows = related
    ? frontOf(
        related.first(matched, (row) => row),
        focus ?? null,
        props.limit,
      )
    : matched
  // 有行、被 matchValue 筛光了：说原因，不写「没有数据」（梯队按行业筛，选了概念板块就筛光）。
  if (rows.length === 0 && filtered.length > 0 && typeof props.matchEmpty === 'string' && props.matchEmpty)
    return { ...data, rows, reason: props.matchEmpty }
  return { ...data, rows: props.limit === undefined ? rows : rows.slice(0, props.limit) }
}

/** 一行一个题材的表：选中的那个排在 limit 后面、画不到时，换到最前面，其余次序不动。 */
function frontOf(rows: readonly TableRow[], focus: BoardFocus | null, limit = Infinity): TableRow[] {
  const at = focus?.name ? rows.findIndex((row) => sameTheme(plainText(row[focus.field]), focus.name)) : -1
  return at >= limit ? [rows[at]!, ...rows.filter((_, index) => index !== at)] : [...rows]
}

/** 药丸从数据里取：field 的每个不同的值一个，按出现次数从多到少。 */
function pillsFrom(rows: readonly TableRow[], field: string, labelField?: string) {
  const counts = new Map<string, number>()
  // labelField（#2958）：值存稳定的键（如营业部代码），药丸上写随数据变的名字；同一个值取第一次见到的名字。
  const labels = new Map<string, string>()
  for (const row of rows) {
    const value = row[field]
    if (typeof value !== 'string' || !value) continue
    counts.set(value, (counts.get(value) ?? 0) + 1)
    const label = labelField ? row[labelField] : undefined
    if (!labels.has(value) && typeof label === 'string' && label) labels.set(value, label)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([value]) => ({ label: labels.get(value) ?? value, value }))
}

/** 分布柱汇总那一行的默认：按颜色加起来。 */
export const defaultSummary = (i18n: I18n) =>
  [
    { label: i18n._(msg`下跌`), tone: 'down' },
    { label: i18n._(msg`平`), tone: 'neutral' },
    { label: i18n._(msg`上涨`), tone: 'up' },
  ] as const

/** 板块的成分股：一列 { name, changePercent }，取前 count 只。 */
function membersOf(value: unknown, count: number) {
  if (!Array.isArray(value)) return []
  return value.slice(0, count).flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return []
    const { name, changePercent } = item as { name?: unknown; changePercent?: unknown }
    return typeof name === 'string' ? [{ name, change: changePercent }] : []
  })
}

/** 点了能联动的行或格子的读屏名：写的是哪个通道、换成什么。 */
export const channelLabel = (i18n: I18n, channel: LinkChannel, value: string) =>
  channel === 'symbol'
    ? i18n._(msg`在联动组里换到 ${value}`)
    : channel === 'sector'
      ? i18n._(msg`联动组的板块换到 ${value}`)
      : i18n._(msg`联动组的交易日换到 ${value}`)

function useLinkedSeries(
  env: AnalysisEnv,
  source: TableData,
  props: Parameters<typeof linkAction>[2],
  xField?: string,
) {
  const { t } = useLingui()
  const action = linkAction(env, source, props, xField)
  const current = use(AnalysisSelection)[action.channel]
  const data = seriesScope(source, action, current, xField)
  if (source.rows.length && !data.rows.length && !data.reason) {
    const reason = action.channel === 'sector' ? t`请选择数据中的一个板块` : t`请选择数据中的一个品种`
    return { data: { ...data, reason }, onRow: action.onRow }
  }
  return { data, onRow: action.onRow }
}

/** 一个分析组件用一份目录：平台函数接到这个面板的数据源与联动组上。 */
export function createKatanaCatalog(env: AnalysisEnv): Catalog<ReactCatalogComponent> {
  /** 只改宿主的联动选中项，不直接操作其它组件。 */
  const linkTo = (field: string | undefined, channel: LinkChannel = 'symbol') =>
    field
      ? (row: TableRow) => {
          const value = row[field]
          if (typeof value === 'string' && value) env.link(channel, value)
        }
      : undefined
  /** 联动的是品种时，行上有品种编号：行菜单的加自选、新建提醒、复制代码用它。 */
  const symbolOf = (field: string | undefined, channel: LinkChannel = 'symbol') =>
    field && channel === 'symbol'
      ? (row: TableRow) => {
          const value = row[field]
          return typeof value === 'string' && value ? value : undefined
        }
      : undefined
  /** 联动组当前的那一行：link 字段等于 current（绑 /symbol）的行；没写 current 或没选品种时没有。 */
  const currentRow = (field: string | undefined, current: unknown) => {
    const value = typeof current === 'string' ? current : ''
    return field && value ? (row: TableRow) => row[field] === value : undefined
  }
  const linkLabel = (i18n: I18n, field: string | undefined, channel: LinkChannel = 'symbol') =>
    field ? (row: TableRow) => channelLabel(i18n, channel, plainText(row[field])) : undefined
  const rowActions = (i18n: I18n, data: TableData, props: Parameters<typeof linkAction>[2]) => {
    const { field, channel, onRow } = linkAction(env, data, props)
    return {
      onRow,
      rowLabel: linkLabel(i18n, field, channel),
      symbolOf: symbolOf(field, channel),
      field,
      channel,
    }
  }
  /** 列声明了 channel 的格子：点了写那个通道；读屏名跟着调用方的 i18n 走。 */
  const pickOf = (i18n: I18n): CellPick => ({
    onPick: (channel, value) => env.link(channel, value),
    label: (channel, value) => channelLabel(i18n, channel, value),
  })
  const components: ReactCatalogComponent[] = [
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
    createComponentImplementation(GridApi, ({ props, buildChild }) => (
      <GridLayout min={props.min} gap={props.gap}>
        {children(props.children, buildChild)}
      </GridLayout>
    )),
    createComponentImplementation(SidebarApi, ({ props, buildChild }) => (
      <SidebarLayout side={props.side} sideWidth={props.sideWidth} contentMin={props.contentMin} gap={props.gap}>
        {children(props.children, buildChild)}
      </SidebarLayout>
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
    createComponentImplementation(ReadoutApi, ({ props }) => {
      const shown = formatValue(props.value, props.format, { digits: props.digits, signed: props.signed })
      const cite = <CiteView sources={citedFrom(props.cite)} openTable={env.openTable} />
      return props.display === 'lcd' ? (
        <LcdFigure
          label={plainText(props.label)}
          shown={shown}
          present={present(props.value)}
          note={textOf(props.note)}
          cite={cite}
        />
      ) : (
        <ReadoutCard label={plainText(props.label)} size={props.size} value={shown} cite={cite} />
      )
    }),
    createComponentImplementation(TableApi, ({ props }) => {
      const { i18n } = useLingui()
      const display = useDisplayZone()
      const pick = useMemo(() => pickOf(i18n), [i18n])
      const data = tableOf(props, useRelated(), useBoardFocus())
      const actions = rowActions(i18n, data, props)
      const missing = props.showMissing ? missingOf(props.rows) : null
      const zone = datasetZone(display, data.exchangeZone)
      return (
        // rows 绑的函数还没回来（query 在取数）：500ms 后才出骨架，出过的表格到了从模糊揭示；写了列的先画真表头，骨架只占行区；
        // 2s 说仍在加载，10s 转琥珀条加重试（ui/Loading，#1234）。
        <TableLoading
          pending={props.rows === undefined}
          columns={props.columns}
          fetching={env.fetching}
          onRetry={env.retry}
        >
          {missing ? <p className="kc-an-table-reason">{missing}</p> : null}
          <DataTable
            columns={props.columns ?? autoColumns(data.fields ?? [])}
            sections={daySections(data.rows, props.groupBy, zone)}
            reason={data.reason}
            empty={props.empty === undefined ? undefined : plainText(props.empty)}
            stale={data.stale}
            exchangeZone={data.exchangeZone}
            cn={data.cn}
            onRow={actions.onRow}
            rowLabel={actions.rowLabel}
            symbolOf={actions.symbolOf}
            opened={currentRow(actions.field, props.current ?? use(AnalysisSelection)[actions.channel])}
            actions={env.rowActions}
            pick={pick}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(GroupedListApi, ({ props }) => {
      const { i18n } = useLingui()
      const pick = useMemo(() => pickOf(i18n), [i18n])
      const data = tableOf(props, useRelated())
      const actions = rowActions(i18n, data, props)
      return (
        <TableLoading
          pending={props.rows === undefined}
          columns={props.columns}
          fetching={env.fetching}
          onRetry={env.retry}
        >
          <GroupedTable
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
            exchangeZone={data.exchangeZone}
            cn={data.cn}
            onRow={actions.onRow}
            rowLabel={actions.rowLabel}
            symbolOf={actions.symbolOf}
            actions={env.rowActions}
            pick={pick}
          />
        </TableLoading>
      )
    }),
    createComponentImplementation(FilterPillsApi, ({ props }) => (
      <ChipGroup
        label={props.label}
        items={pillCounts(
          props.options ?? (props.field ? pillsFrom(tableData(props.rows).rows, props.field, props.labelField) : []),
          props.counts === undefined ? undefined : tableData(props.counts).rows[0],
        )}
        value={strings(props.value)}
        selection={props.multiple ? 'multiple' : 'single'}
        onValueChange={(value) => {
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
          // 取不到的段写「—」，不当成 0（决策记录 0005），同 Histogram 的档。
          value: typeof value === 'number' && Number.isFinite(value) ? value : null,
          tone: segment.tone ?? 'neutral',
        }
      })
      return <SegmentGauge label={props.label} segments={segments} reason={data.reason} />
    }),
    createComponentImplementation(GaugeApi, ({ props }) => {
      const { i18n } = useLingui()
      const min = props.min ?? 0
      const max = props.max ?? 1
      const value = props.value as unknown
      // 停住的值（决策记录 0037）按最后一次的数画，跟读数窗、瓦片一个口径；停住的说明由画法写。
      const raw = isStaleValue(value) ? value.value : value
      const number = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
      const shareOf = (at: number) => (max > min ? Math.max(0, Math.min(1, (at - min) / (max - min))) : null)
      const share = number === null ? null : shareOf(number)
      const shown = formatValue(value, props.format, { digits: props.digits, signed: false })
      const level =
        props.level === undefined || isUnavailable(props.level) ? undefined : plainText(props.level) || undefined
      // 组件卡 Meter 的三种画法（#669）；默认 bar 照旧是进度条加说明（GaugeBar）。
      if (props.display && props.display !== 'bar')
        return (
          <MeterGauge
            label={plainText(props.label)}
            shown={shown}
            share={share}
            display={METER_DISPLAY[props.display]}
            tone={meterTone(number, props)}
            markShare={props.mark === undefined ? undefined : shareOf(props.mark)}
            markLabel={props.mark === undefined ? undefined : i18n._(msg`刻度线`)}
            level={level}
            note={props.note}
          />
        )
      return <GaugeView label={plainText(props.label)} value={shown} share={share} level={level} note={props.note} />
    }),
    createComponentImplementation(SparklineApi, ({ props }) => {
      const label = props.label === undefined ? undefined : plainText(props.label)
      if (props.display !== 'tile') return <SparklineView values={numbers(props.values)} label={label} />
      const value = props.value as unknown
      const change = props.change as unknown
      return (
        <KpiTile
          label={label ?? ''}
          shown={formatValue(value, props.format)}
          present={present(value)}
          series={numbers(props.values)}
          change={typeof change === 'number' && Number.isFinite(change) ? change : undefined}
          threshold={props.threshold}
          lowerIsBetter={props.lowerIsBetter}
        />
      )
    }),
    createComponentImplementation(HistogramApi, ({ props }) => {
      const { i18n } = useLingui()
      // 右上角的数据时间按显示时区写，时区变了要重画（决策记录 0023）。
      const display = useDisplayZone()
      const label = props.label === undefined ? undefined : plainText(props.label)
      if (props.buckets && props.rows !== undefined) {
        const data = tableData(props.rows)
        const first = data.rows[0]
        const asOf = (props.rows as { asOf?: unknown } | null)?.asOf
        const zone = datasetZone(display, data.exchangeZone)
        return (
          <DistributionChart
            label={label}
            buckets={props.buckets.map((bucket) => {
              const count = first?.[bucket.field]
              // 取不到的档写「—」不画柱，不当成 0（决策记录 0005）。
              return {
                label: bucket.label,
                count: typeof count === 'number' && Number.isFinite(count) ? count : null,
                tone: bucket.tone ?? 'neutral',
              }
            })}
            summary={props.summary ?? defaultSummary(i18n)}
            asOf={typeof asOf === 'number' ? formatDateTime(asOf, zone) : undefined}
            reason={data.reason}
          />
        )
      }
      return (
        <HistogramView
          bins={histogram(numbers(props.values), props.bins ?? 30)}
          signed={props.signed}
          format={props.format}
          label={label}
        />
      )
    }),
    createComponentImplementation(BarListApi, ({ props }) => {
      const { i18n } = useLingui()
      const data = tableData(props.rows, {
        sortBy: props.sortBy ?? props.valueField,
        descending: props.sortBy ? props.descending : true,
      })
      const rows = props.limit === undefined ? data.rows : data.rows.slice(0, props.limit)
      const actions = rowActions(i18n, data, props)
      const count = (row: TableRow, field?: string) => {
        const value = field ? row[field] : undefined
        return typeof value === 'number' && Number.isFinite(value) ? value : undefined
      }
      return (
        <BarListView
          items={rows.map((row) => ({
            row,
            name: plainText(row[props.nameField]) || '—',
            value: row[props.valueField],
            up: count(row, props.upField),
            down: count(row, props.downField),
            members: props.membersField ? membersOf(row[props.membersField], props.members ?? 4) : undefined,
          }))}
          detailed={props.detailed}
          reason={data.reason}
          onRow={actions.onRow}
          rowLabel={actions.rowLabel}
        />
      )
    }),
    createComponentImplementation(FeedApi, ({ props }) => {
      const { i18n } = useLingui()
      const data = tableData(props.rows, { sortBy: props.timeField, descending: true })
      const rows = useRelated().first(data.rows, (row) => row)
      const actions = rowActions(i18n, data, props)
      return (
        <FeedView
          rows={props.limit === undefined ? rows : rows.slice(0, props.limit)}
          fields={{
            time: props.timeField,
            name: props.nameField,
            type: props.typeField,
            value: props.valueField,
            key: props.keyField,
            detail: props.detailField,
            source: props.sourceField,
          }}
          missing={missingNewsNames(
            i18n,
            (props.rows as { source?: { incomplete?: unknown } } | null)?.source?.incomplete,
          )}
          format={props.format}
          typeLabels={props.map}
          reason={data.reason}
          exchangeZone={data.exchangeZone}
          onRow={actions.onRow}
          rowLabel={actions.rowLabel}
          symbolOf={actions.symbolOf}
        />
      )
    }),
    createComponentImplementation(InsightApi, ({ props }) => {
      const source = tableData(props.rows)
      const axes = insightAxes(source.fields ?? [], props)
      const { data: scoped, onRow } = useLinkedSeries(env, source, props, axes.xField)
      const data = { ...scoped, rows: tableRows(scoped.rows, { sortBy: axes.xField }) }
      return (
        <InsightView
          data={data}
          label={props.label}
          xField={axes.xField}
          valueField={axes.valueField}
          summary={textOf(props.summary)}
          format={props.format ?? axes.format}
          onRow={onRow}
        />
      )
    }),
    createComponentImplementation(SeriesApi, ({ props }) => {
      const { i18n } = useLingui()
      const display = useDisplayZone()
      const source = tableData(props.rows)
      const { data, onRow } = useLinkedSeries(env, source, props, props.xField)
      const zone = datasetZone(display, data.exchangeZone)
      const value = (cell: unknown) => (typeof cell === 'number' && Number.isFinite(cell) ? cell : null)
      const eventData = props.events !== undefined && props.eventFields ? tableData(props.events) : null
      const placed =
        eventData && props.eventFields
          ? seriesEventPlaces(data.rows, props.xField, eventData.rows, props.eventFields)
          : null
      const { field, onRow: pick } = linkAction(
        env,
        eventData ?? { rows: [], fields: null },
        props.eventFields,
        props.eventFields?.xField,
      )
      return (
        <SeriesView
          onPoint={
            onRow
              ? (i) => {
                  const row = data.rows[i]
                  if (row) onRow(row)
                }
              : undefined
          }
          label={props.label}
          labels={data.rows.map((row) => {
            const x = row[props.xField]
            return typeof x === 'number' ? formatDate(x, zone) : plainText(x)
          })}
          series={props.series.map((line) => ({
            label: line.label,
            kind: line.kind ?? 'line',
            values: data.rows.map((row) => value(row[line.field])),
          }))}
          format={props.format}
          cn={data.cn}
          events={placed?.places.map((place) => ({
            index: place.index,
            label: place.label,
            detail: place.detail,
            tone: place.tone,
            onPick: pick && field && typeof place.row[field] === 'string' ? () => pick(place.row) : undefined,
          }))}
          eventsOutside={placed?.outside}
          regimes={
            props.regimes && {
              ...seriesRegimes(data.rows, props.regimes),
              label: props.regimes.label ?? i18n._(msg`状态`),
            }
          }
          reason={data.reason}
        />
      )
    }),
    createComponentImplementation(TreemapApi, ({ props }) => {
      const data = tableData(props.rows)
      const { onRow } = linkAction(env, data, props)
      return (
        <MarketHeat
          rows={data.rows}
          nameField={props.nameField}
          sizes={props.sizes}
          colors={props.colors}
          groups={props.groups ?? []}
          limit={props.limit}
          reason={data.reason}
          cn={data.cn}
          onRow={onRow}
        />
      )
    }),
    createComponentImplementation(WaterfallApi, ({ props }) => {
      const data = tableData(props.rows)
      const first = data.rows[0]
      const number = (field: string) => {
        const value = first?.[field]
        return typeof value === 'number' && Number.isFinite(value) ? value : 0
      }
      return (
        <WaterfallView
          label={props.label}
          bars={
            first
              ? waterfallBars(
                  { label: props.start.label, value: number(props.start.field) },
                  props.steps.map((step) => ({ label: step.label, value: number(step.field) })),
                  props.end,
                )
              : []
          }
          format={props.format}
          reason={data.reason}
        />
      )
    }),
    createComponentImplementation(BadgeApi, ({ props }) => {
      const text = plainText(props.text)
      // 指示灯（组件卡 StatusLED，#669）：取不到的、没列进 light 的都熄。
      if (props.light)
        return <StatusLight text={text || '—'} state={isUnavailable(props.text) ? 'off' : lightOf(props.light, text)} />
      return <BadgeView text={text} tone={props.tone} />
    }),
    createComponentImplementation(PlotApi, ({ props }) => (
      <Suspense fallback={<span className="kc-an-chart-empty">—</span>}>
        <PlotWithData
          spec={props.spec}
          data={props.data}
          params={isRecord(props.params) ? props.params : {}}
          label={props.label === undefined ? '' : plainText(props.label)}
        />
      </Suspense>
    )),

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
    createComponentImplementation(TextInputApi, ({ props }) => (
      <TextInputView
        label={plainText(props.label)}
        value={typeof props.value === 'string' ? props.value : ''}
        placeholder={props.placeholder}
        onValue={(value) => props.setValue(value)}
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
    createComponentImplementation(LadderApi, ({ props }) => {
      const data = tableData(props.rows)
      const link = linkTo(props.codeField)
      const byCode = new Map(data.rows.map((row) => [plainText(row[props.codeField]), row] as const))
      return data.rows.length === 0 ? (
        <p className="kc-an-table-reason">{data.reason ? <ReasonText reason={data.reason} /> : '—'}</p>
      ) : (
        <LadderBoard
          levels={ladderLevels(data.rows, props)}
          onPick={
            link
              ? (code) => {
                  const row = byCode.get(code)
                  if (row) link(row)
                }
              : undefined
          }
        />
      )
    }),
    createComponentImplementation(TimelineApi, ({ props }) => {
      const data = tableData(props.rows)
      const link = linkTo(props.symbolField, props.linkAs)
      const rowById = new Map(data.rows.map((row, i) => [i, row] as const))
      const events = timelineEvents(data.rows, props)
      return data.rows.length === 0 ? (
        <p className="kc-an-table-reason">{data.reason ? <ReasonText reason={data.reason} /> : '—'}</p>
      ) : (
        <TimelineStrip
          events={events}
          session={props.session as readonly (readonly [number, number])[] | undefined}
          label={props.label}
          onPick={
            link
              ? (event) => {
                  const row = rowById.get(Number(event.id.split(':').at(-1)))
                  if (row) link(row)
                }
              : undefined
          }
        />
      )
    }),
    createComponentImplementation(AttributionApi, ({ props }) => {
      const data = tableData(props.rows)
      return data.rows.length === 0 ? (
        <p className="kc-an-table-reason">{data.reason ? <ReasonText reason={data.reason} /> : '—'}</p>
      ) : (
        <AttributionChart title={props.title} items={attributionItems(data.rows, props)} format={props.format} />
      )
    }),
    createComponentImplementation(DateRangeApi, ({ props }) => (
      <DateRangeField
        value={asRange(props.value)}
        onValue={(range) => (props as { setValue?: (value: unknown) => void }).setValue?.(range)}
      />
    )),
    createComponentImplementation(CalendarApi, ({ props }) => {
      const data = tableData(props.rows)
      return data.rows.length === 0 ? (
        <p className="kc-an-table-reason">{data.reason ? <ReasonText reason={data.reason} /> : '—'}</p>
      ) : (
        <EventCalendarView events={calendarEvents(data.rows, props)} />
      )
    }),
    createComponentImplementation(RatingApi, ({ props }) => {
      const data = tableData(props.rows)
      // 没数时也挂着 RatingDial（只画空的那句）：换周期重取的那一下明细展开着的组不收起（#2665）。
      return (
        <RatingDial
          groups={ratingGroups(data.rows[0], props.groups)}
          items={ratingItems(data.rows[0], props.itemsField)}
          empty={<p className="kc-an-table-reason">{data.reason ? <ReasonText reason={data.reason} /> : '—'}</p>}
        />
      )
    }),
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
    // A 股的四个件（MarketPulse、ThemeCards、LimitTimeline、Sentiment，#2194）：登记与实现在 cn-catalog.tsx。
    ...createCnComponents(env),
    // 指数页的两个件（Candles、Intraday，#2661）：登记与实现在 index-catalog.tsx。
    ...createIndexComponents(env),
    ...kitComponents,
  ]
  return new Catalog(CATALOG_ID, '1.0', components, createFunctions(env))
}
