// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 大盘指标与趋势强度（#2654，TSP 对齐表 D04、D05、D07；复盘吧 Z01 的涨跌中位与 ±5% 家数）。
// 数来自标准数据集 cn.marketStats 与 cn.marketTrend（市场包 wire/cn/market-stats.ts），口径在市场包 cn-market-stats.ts，完整写法在 docs/user/ashare-metrics.md。
// 表达照 TSP 看板的「大盘指标」「趋势强度」两张卡（tick-stock-panel frontend/src/components/dashboard/registry.tsx:113-180，MIT，提交 28c6fcb，2026-12-20 读）：
// 它只给当天的一排数；我们多给按交易日看往日（读存档，没存过写「没有存档」）、站上均线与新高新低的逐日走势和逐日表，缺的一格写「—」与原因。
// 件都是 KatanaUI 的：读数是 MetricCard（Readout），比例条是多段 GaugeBar（SegmentBar，涨红跌绿走语义色），表是 DataGrid（Table）。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以百分比列一律按小数写。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const transform = (input: unknown, steps: unknown[]) => ({ '@call': 'transform', args: { input, steps } })
const field = (table: unknown, column: string) => ({ '@call': 'field', args: { table, column } })
const literal = (text: string) => JSON.stringify(text)

/** 一格读数（KatanaUI MetricCard）：比例写一位小数、涨跌幅两位带正负色、家数整数、量比两位。 */
const readout = (
  id: string,
  label: string,
  table: unknown,
  column: string,
  kind: 'share' | 'change' | 'count' | 'ratio',
) => ({
  id,
  component: 'Readout',
  label,
  value: field(table, column),
  ...(kind === 'share'
    ? { format: 'percent', digits: 1, signed: false }
    : kind === 'change'
      ? { format: 'percent', digits: 2 }
      : kind === 'count'
        ? // 家数带千分位（price 格式给 0 位小数时按 en-US 分组），跟比例条图例里的家数同一个写法。
          { format: 'price', digits: 0, signed: false }
        : { format: 'number', digits: 2, signed: false }),
})

/**
 * 读数排成等宽列（Grid：每格至少 READOUT_MIN，放得下几列就几列），宽格子里一行排开，窄格子里换行也是整齐的列。
 * 依据: 推导：最长的标签「放量占比（≥1.5）」在 12px 正文下约 100px，加 MetricCard 左右内边距 2 × 8px，取 120px；
 * 560px 宽的格放 4 列，40 列宽的看板格（约 1600px）放 9 列一行排完（#2654 旧 PR 2026-12-04 截图实测 120px 时 7 格一行）。
 */
const READOUT_MIN = 120

/** 家数加千分位（表达式里没有 format；全市场只数不到一百万，拆一次就够）：4980 → 4,980。 */
const THOUSANDS = (column: string) =>
  `(${column} >= 1000 ? floor(${column} / 1000) + ',' + pad(toString(${column} % 1000), 3, '0', 'left') : toString(${column}))`

/**
 * 这一行由什么算的：一句小字。原因按 basis 在界面这一层用当前语言写，不显示数据集 missing 列的原文
 * （那一列给 Agent 与「原数」看，各数据源写法不一；旧 PR 设计评审：中文界面里漏出模拟源的英文）。
 */
const basisLine = (table: unknown) =>
  transform(table, [
    {
      calculate: `datum.date + ${literal(' · ')} + (datum.basis === 'snapshot' ? ${literal(t`全市场快照`)} : ${literal(t`当天无快照存档，由日线算，换手缺`)}) + ${literal(' · ')} + ${literal(t`有成交`)} + ' ' + ${THOUSANDS('datum.total')}`,
      as: 'line',
    },
  ])

/** 强势 · 其余 · 弱势三段要的「其余」：有成交的只数减去强弱两头。 */
const withMiddle = (table: unknown) =>
  transform(table, [{ calculate: 'datum.total - datum.strongUp - datum.strongDown', as: 'middle' }])

/**
 * 逐日表「缺什么」一列：按哪几列是空的、用当前语言写，不显示数据集 missing 列的原文（理由同 basisLine）。
 * 没有日线存档的那天整行是空；日线不满 60 天时 MA60 与新高新低是空；那天没存快照时高换手是空。
 */
const withReason = (table: unknown) => {
  const short = `(datum.aboveMa60 === null ? ${literal(t`不足 60 日，无 MA60 与新高新低`)} : '')`
  const turnover = `(datum.highTurnover === null ? ${literal(t`无快照存档，换手缺`)} : '')`
  return transform(table, [
    { calculate: short, as: 'reasonShort' },
    { calculate: turnover, as: 'reasonTurnover' },
    {
      calculate: `datum.total === null ? ${literal(t`没有日线存档`)} : datum.reasonShort && datum.reasonTurnover ? datum.reasonShort + ${literal(' · ')} + datum.reasonTurnover : datum.reasonShort + datum.reasonTurnover || null`,
      as: 'reason',
    },
  ])
}

/** 译文里天数的占位：整句一条译文（语序跟着语言走），数在表达式里换进去。 */
const COUNT = '{n}'

/** 两张逐日图的横轴：月-日，横排，挤了按 greedy 隔开（60 个交易日时一屏写得下约十个）。 */
const X_AXIS = {
  title: null,
  labelAngle: 0,
  labelOverlap: 'greedy',
  labelSeparation: 12,
  labelExpr: 'slice(datum.label, 5)',
}

/** 大盘指标：某个交易日的读数（D04、D05），跟着联动组的交易日看往日。 */
export const cnMarketStatsTool = (): AnalysisDefinition => {
  const stats = query('cn.marketStats', DATE)
  return {
    title: t`大盘指标`,
    components: [
      // 外面一层横排只为成组（views/reason-group.ts）：那天没有存档时，口径行、两根条、九格读数取的是同一张表，原因在这一组下面只写一次。
      { id: 'root', component: 'Column', children: ['group', 'note'] },
      { id: 'group', component: 'Row', children: ['body'] },
      { id: 'body', component: 'Column', gap: 'tight', children: ['basis', 'bars', 'readouts'] },
      // 两条比例条并排（窄格上下叠，Grid 自己换行）：涨平跌与强势其余弱势，条下写各段家数与占比，涨红跌绿。
      { id: 'bars', component: 'Grid', min: 240, gap: 'space-3', children: ['breadth', 'strength'] },
      {
        id: 'breadth',
        component: 'SegmentBar',
        label: t`涨 · 平 · 跌`,
        rows: stats,
        segments: [
          { label: t`上涨`, field: 'rising', tone: 'up' },
          { label: t`平盘`, field: 'unchanged', tone: 'neutral' },
          { label: t`下跌`, field: 'falling', tone: 'down' },
        ],
      },
      {
        id: 'strength',
        component: 'SegmentBar',
        label: t`强势 · 弱势（±3%）`,
        rows: withMiddle(stats),
        segments: [
          { label: t`强势`, field: 'strongUp', tone: 'up' },
          { label: t`其余`, field: 'middle', tone: 'neutral' },
          { label: t`弱势`, field: 'strongDown', tone: 'down' },
        ],
      },
      {
        id: 'readouts',
        component: 'Grid',
        min: READOUT_MIN,
        gap: 'space-2',
        children: ['avg', 'median', 'up5', 'down5', 'turnover', 'hot', 'ratio', 'ratioMedian', 'surge'],
      },
      readout('avg', t`平均涨跌幅`, stats, 'avgChange', 'change'),
      readout('median', t`中位涨跌幅`, stats, 'medianChange', 'change'),
      readout('up5', t`涨 >5%`, stats, 'up5', 'count'),
      readout('down5', t`跌 >5%`, stats, 'down5', 'count'),
      readout('turnover', t`平均换手`, stats, 'avgTurnover', 'share'),
      readout('hot', t`高换手（≥5%）`, stats, 'highTurnover', 'count'),
      readout('ratio', t`平均量比`, stats, 'avgVolumeRatio', 'ratio'),
      readout('ratioMedian', t`中位量比`, stats, 'medianVolumeRatio', 'ratio'),
      readout('surge', t`放量占比（≥1.5）`, stats, 'highVolumeShare', 'share'),
      // 口径行用 Headline（不用 Text）：Headline 取不到时把原因交给这一组，Text 会把原因当正文再写一遍。
      { id: 'basis', component: 'Headline', parts: [{ value: field(basisLine(stats), 'line'), format: 'text' }] },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`停牌不计；往日没存快照时由日线算，换手缺；两样都没存写「没有存档」，不补。`,
      },
    ],
  }
}

/** 趋势强度：站上均线占比、60 日新高新低的读数与逐日走势（D07），加逐日表（含 D05 的平均、中位涨跌与 ±5% 家数）。 */
export const cnMarketTrendTool = (): AnalysisDefinition => {
  const rows = query('cn.marketTrend', { ...DATE, days: { '@path': '/params/window' } })
  // 最后一天：区间里最晚那天（联动组的交易日，没选是存档里最新那天），那天没存过时各格写「—」。
  const last = transform(rows, [
    { window: [{ op: 'row_number', as: 'back' }], sort: [{ field: 'date', order: 'descending' }] },
    { filter: 'datum.back === 1' },
  ])
  return {
    title: t`趋势强度`,
    dataModel: { params: { window: '60' } },
    components: [
      {
        id: 'root',
        component: 'Column',
        children: ['controls', 'readoutGroup', 'maTitle', 'ma', 'maGap', 'extremesTitle', 'extremes', 'table', 'note'],
      },
      { id: 'controls', component: 'Row', children: ['window'] },
      // 读数外面一层横排只为成组：取不到时原因在这一排下面写一次（同大盘指标）。
      { id: 'readoutGroup', component: 'Row', children: ['readouts'] },
      {
        id: 'window',
        component: 'Select',
        label: t`区间`,
        value: { '@path': '/params/window' },
        options: [
          { value: '20', label: t`近 20 个交易日` },
          { value: '60', label: t`近 60 个交易日` },
          { value: '120', label: t`近 120 个交易日` },
          { value: '250', label: t`近 250 个交易日` },
        ],
      },
      {
        id: 'readouts',
        component: 'Grid',
        min: READOUT_MIN,
        gap: 'space-2',
        // 七格：24 列宽的看板格（约 950px）在 120px 下一行正好七格；高换手要快照存档、往日多是「—」，放在大盘指标与逐日表里。
        children: ['ma5', 'ma20', 'ma60', 'high', 'low', 'hl', 'surge'],
      },
      readout('ma5', t`站上 MA5`, last, 'aboveMa5', 'share'),
      readout('ma20', t`站上 MA20`, last, 'aboveMa20', 'share'),
      readout('ma60', t`站上 MA60`, last, 'aboveMa60', 'share'),
      readout('high', t`60 日新高`, last, 'newHigh60', 'count'),
      readout('low', t`60 日新低`, last, 'newLow60', 'count'),
      readout('hl', t`高低比`, last, 'highLowRatio', 'share'),
      readout('surge', t`放量占比（≥1.5）`, last, 'highVolumeShare', 'share'),
      // Plot 的 label 只给读屏，看板里不画标题：另放一行字。
      { id: 'maTitle', component: 'Text', variant: 'body', text: t`站上均线的占比` },
      {
        id: 'ma',
        component: 'Plot',
        label: t`站上均线的占比`,
        spec: {
          data: { name: 'rows' },
          height: 140,
          layer: [
            // 纵轴固定 0–100%，刻度只写 0 / 50% / 100%（旧 PR 设计评审：按数据取最大最小时刻度是 80.00%、20.26% 这种怪数），
            // 50% 是一半票站上、一半没站上的分界，画一条淡色参考线。
            {
              mark: { type: 'line', strokeWidth: 1.5, filled: false, fillOpacity: 0, interpolate: 'monotone' },
              encoding: {
                x: { field: 'date', type: 'ordinal', axis: X_AXIS },
                y: {
                  field: 'share',
                  type: 'quantitative',
                  scale: { domain: [0, 1] },
                  axis: { title: null, values: [0, 0.5, 1], format: '.0%', grid: false, labelOverlap: false },
                },
                // 三条线只分「哪一条」，用不带涨跌意味的蓝紫青（plot-theme 的 range.neutral）：系列色的橙绿挨着涨红跌绿的读数会被读成涨跌。
                color: {
                  field: 'line',
                  type: 'nominal',
                  sort: null,
                  scale: { range: 'neutral' },
                  legend: { title: null, orient: 'bottom' },
                },
              },
            },
            { mark: { type: 'rule', strokeDash: [3, 3], opacity: 0.4 }, encoding: { y: { datum: 0.5 } } },
          ],
        },
        data: {
          rows: transform(rows, [
            { fold: ['aboveMa5', 'aboveMa20', 'aboveMa60'], as: ['key', 'share'] },
            { calculate: "upper(replace(datum.key, 'above', ''))", as: 'line' },
          ]),
        },
      },
      // 区间前段日线不满 60 天时 MA60 那条线从第一个有数的点画起，这里写一句为什么前面没有（没有这种日子时是空串，不占地方）。
      {
        id: 'maGap',
        component: 'Text',
        variant: 'body',
        text: field(
          transform(rows, [
            { filter: 'datum.aboveMa5 !== null && datum.aboveMa60 === null' },
            { aggregate: [{ op: 'count', as: 'n' }] },
            {
              calculate: `datum.n > 0 ? replace(${literal(t`前 ${COUNT} 天日线不足 60 日，没有 MA60`)}, ${literal(COUNT)}, '' + datum.n) : ''`,
              as: 'line',
            },
          ]),
          'line',
        ),
      },
      { id: 'extremesTitle', component: 'Text', variant: 'body', text: t`60 日新高（向上）与新低（向下）家数` },
      {
        id: 'extremes',
        component: 'Plot',
        label: t`60 日新高（向上）与新低（向下）家数`,
        spec: {
          data: { name: 'rows' },
          height: 140,
          encoding: { x: { field: 'date', type: 'ordinal', axis: X_AXIS } },
          layer: [
            {
              mark: { type: 'bar' },
              encoding: {
                // 新低画成负的，纵轴写绝对值：一眼看出哪边多，不用对两种颜色的柱高。y 只放在柱这一层：
                // 放在外层时 Vega-Lite 在共用的数据上先滤掉 signed 为空的行，下面那层也就看不到缺数的日子了。
                y: {
                  field: 'signed',
                  type: 'quantitative',
                  axis: { title: null, tickCount: 4, labelExpr: 'abs(datum.value)' },
                },
                // 涨跌语义色（plot-theme 的 range.soft：柱这类大面积用 200 档的涨红跌绿，跟着涨跌约定换）。
                color: {
                  field: 'side',
                  type: 'nominal',
                  scale: { domain: ['up', 'down'], range: 'soft' },
                  legend: null,
                },
              },
            },
            // 看不见的一层零线点：缺数的日子 signed 是 null，柱子那层会把它从横轴上去掉；这一层每天都有，横轴上照样留着那一天（空着）。
            { mark: { type: 'tick', opacity: 0 }, encoding: { y: { datum: 0 } } },
          ],
        },
        data: {
          rows: transform(rows, [
            { fold: ['newHigh60', 'newLow60'], as: ['which', 'count'] },
            { calculate: "datum.which === 'newHigh60' ? 'up' : 'down'", as: 'side' },
            {
              calculate: "datum.count === null ? null : datum.which === 'newHigh60' ? datum.count : -datum.count",
              as: 'signed',
            },
          ]),
        },
      },
      {
        id: 'table',
        component: 'Table',
        rows: withReason(rows),
        sortBy: 'date',
        descending: true,
        // 不设 limit：区间最长 250 个交易日，表在格子里滚，一行都不省（#2656 审查：limit 200 会悄悄切掉最早 50 天）。
        empty: t`日线存档里还没有交易日`,
        columns: [
          { key: 'date', label: t`日期`, format: 'text', pin: true },
          { key: 'aboveMa5', label: t`MA5 上`, format: 'percent', digits: 1, signed: false },
          { key: 'aboveMa20', label: t`MA20 上`, format: 'percent', digits: 1, signed: false },
          { key: 'aboveMa60', label: t`MA60 上`, format: 'percent', digits: 1, signed: false },
          { key: 'newHigh60', label: t`新高`, format: 'price', digits: 0, signed: false },
          { key: 'newLow60', label: t`新低`, format: 'price', digits: 0, signed: false },
          { key: 'highLowRatio', label: t`高低比`, format: 'percent', digits: 0, signed: false },
          { key: 'avgChange', label: t`平均涨跌幅`, format: 'percent' },
          { key: 'medianChange', label: t`中位涨跌幅`, format: 'percent' },
          { key: 'up5', label: t`涨 >5%`, format: 'price', digits: 0, signed: false },
          { key: 'down5', label: t`跌 >5%`, format: 'price', digits: 0, signed: false },
          { key: 'strongUp', label: t`强势`, format: 'price', digits: 0, signed: false },
          { key: 'strongDown', label: t`弱势`, format: 'price', digits: 0, signed: false },
          { key: 'highVolumeShare', label: t`放量占比`, format: 'percent', digits: 1, signed: false },
          { key: 'highTurnover', label: t`高换手`, format: 'price', digits: 0, signed: false },
          { key: 'reason', label: t`缺什么`, format: 'text' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`由本机全市场日线存档算；缺日的票不判，没存过的日子写「—」与原因，不补。`,
      },
    ],
  }
}
