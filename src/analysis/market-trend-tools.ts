// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 大盘指标与趋势强度（#2654，TSP 对齐表 D04、D05、D07；复盘吧 Z01 的涨跌中位与 ±5% 家数）。
// 数来自本机服务的标准数据集 cn.marketStats 与 cn.marketTrend（市场包 wire/cn/market-stats.ts），口径在市场包 cn-market-stats.ts 与服务的 market-trend.ts。
// 表达照 TSP 看板的「大盘指标」「趋势强度」两张卡（frontend/src/components/dashboard/registry.tsx:113-180，clone 51f0929，2026-12-04 读）：
// 它只给当天的一排数；我们多给按交易日看往日（读存档，没存过写「没有存档」）、站上均线与新高新低的逐日走势和逐日表，缺的一格写「—」与原因。
// query 取的表里，单位是 % 的列已经换成小数（functions.ts），所以百分比列一律按小数写。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const transform = (input: unknown, steps: unknown[]) => ({ '@call': 'transform', args: { input, steps } })
const field = (table: unknown, column: string) => ({ '@call': 'field', args: { table, column } })
const literal = (text: string) => JSON.stringify(text)

/** 一格读数：上一行小字的名字，下一行大号的数（同「市场状态」的写法）。 */
const metric = (id: string, label: string, parts: unknown[]) => [
  { id, component: 'Column', gap: 'tight', children: [`${id}Label`, `${id}Value`] },
  { id: `${id}Label`, component: 'Text', variant: 'note', text: label },
  { id: `${id}Value`, component: 'Headline', parts },
]
const count = (table: unknown, column: string, tone?: 'up' | 'down' | 'accent') => ({
  value: field(table, column),
  format: 'number',
  digits: 0,
  signed: false,
  ...(tone ? { tone } : {}),
})
const percent = (table: unknown, column: string, signed = false, digits = 1) => ({
  value: field(table, column),
  format: 'percent',
  digits,
  ...(signed ? { tone: 'auto' } : { signed: false }),
})
const ratio = (table: unknown, column: string) => ({
  value: field(table, column),
  format: 'number',
  digits: 2,
  signed: false,
})

/** 强势 · 其余 · 弱势 三段的比例条要的「其余」：有成交的只数减去强弱两头。 */
const withMiddle = (table: unknown) =>
  transform(table, [{ calculate: 'datum.total - datum.strongUp - datum.strongDown', as: 'middle' }])

/**
 * 这一行由什么算的、缺什么：一句小字。原因按 basis 在界面这一层用当前语言写，不显示数据集 missing 列的原文
 * （那一列是给 Agent 与「原数」看的，各数据源写法不一，#2654 设计评审：中文界面里漏出模拟源的英文）。
 */
const basisLine = (table: unknown) =>
  transform(table, [
    {
      calculate: `datum.date + ${literal(' · ')} + (datum.basis === 'snapshot' ? ${literal(t`由全市场快照算`)} : ${literal(t`当天无快照存档，由日线算，换手缺`)}) + ${literal(' · ')} + ${literal(t`有成交`)} + ' ' + datum.total + ' ' + ${literal(t`只`)}`,
      as: 'line',
    },
  ])

/**
 * 读数排成等宽列（Grid：每格至少 120px，Grid 收的最小值，放得下几列就几列），宽格子里一行排开，窄格子里换行也是整齐的列。
 * 依据: 实测 2026-12-04 浏览器截图：24 列的趋势强度格约 960px，7 格读数在 120px 下一行排开（132px 时第 7 格单独掉到第二行）；
 * 最长的标签「放量占比（量比 ≥1.5）」约 128px，比格宽长时在格里折行，不挤别的格。
 */
const READOUT_MIN = 120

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

/** 大盘指标：某个交易日的一排读数（D04、D05）。 */
export const cnMarketStatsTool = (): AnalysisDefinition => {
  const stats = query('cn.marketStats', DATE)
  return {
    title: t`大盘指标`,
    components: [
      { id: 'root', component: 'Column', children: ['readouts', 'strength', 'basis', 'note'] },
      {
        id: 'readouts',
        component: 'Grid',
        min: READOUT_MIN,
        gap: 'space-2',
        children: ['breadth', 'strong', 'big', 'avg', 'median', 'turnover', 'hot', 'volume', 'surge'],
      },
      ...metric('breadth', t`涨 · 平 · 跌`, [
        count(stats, 'rising', 'up'),
        ' / ',
        count(stats, 'unchanged'),
        ' / ',
        count(stats, 'falling', 'down'),
      ]),
      ...metric('strong', t`强势 · 弱势（±3%）`, [
        count(stats, 'strongUp', 'up'),
        ' / ',
        count(stats, 'strongDown', 'down'),
      ]),
      ...metric('big', t`涨 >5% · 跌 >5%`, [count(stats, 'up5', 'up'), ' / ', count(stats, 'down5', 'down')]),
      ...metric('avg', t`平均涨跌`, [percent(stats, 'avgChange', true, 2)]),
      ...metric('median', t`中位涨跌`, [percent(stats, 'medianChange', true, 2)]),
      ...metric('turnover', t`平均换手`, [percent(stats, 'avgTurnover')]),
      ...metric('hot', t`高换手家数（≥5%）`, [count(stats, 'highTurnover')]),
      ...metric('volume', t`量比 均 · 中`, [ratio(stats, 'avgVolumeRatio'), ' · ', ratio(stats, 'medianVolumeRatio')]),
      ...metric('surge', t`放量占比（量比 ≥1.5）`, [percent(stats, 'highVolumeShare')]),
      {
        id: 'strength',
        component: 'SegmentBar',
        // 不写标题：条下面的图例已经写了「强势 · 其余 · 弱势」各几只，省一行高，格子按内容定高（#2654 设计评审）。
        rows: withMiddle(stats),
        segments: [
          { label: t`强势`, field: 'strongUp', tone: 'up' },
          { label: t`其余`, field: 'middle', tone: 'neutral' },
          { label: t`弱势`, field: 'strongDown', tone: 'down' },
        ],
      },
      { id: 'basis', component: 'Text', variant: 'body', text: field(basisLine(stats), 'line') },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`口径照 tick-stock-panel：强势、弱势是涨跌幅不低于 +3%、不高于 −3% 的只数；中位涨跌取排序后正中那只；高换手是换手率不低于 5%；放量是量比不低于 1.5；停牌（没有成交）不计。涨 >5%、跌 >5% 照复盘吧。当天读全市场快照；往日读那天收盘后存下的快照，没存过就由全市场日线存档算（日线没有流通股本，换手写「—」；量比是当日量 ÷ 前 5 日均量）；两样都没有写「没有存档」，不补、不拿别的日子顶。`,
      },
    ],
  }
}

/** 趋势强度：站上均线占比、60 日新高新低的读数与逐日走势（D07），加逐日表（含 D05 的平均、中位涨跌与 ±5% 家数）。 */
export const cnMarketTrendTool = (): AnalysisDefinition => {
  const rows = query('cn.marketTrend', { ...DATE, days: { '@path': '/params/window' } })
  // 最后一天：存档里最新那天，那天没存过时各格写「—」。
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
        children: ['controls', 'readouts', 'maTitle', 'ma', 'maGap', 'extremesTitle', 'extremes', 'table', 'note'],
      },
      { id: 'controls', component: 'Row', children: ['window'] },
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
        children: ['ma5', 'ma20', 'ma60', 'extreme', 'hl', 'surge', 'turnover'],
      },
      ...metric('ma5', t`站上 MA5`, [percent(last, 'aboveMa5')]),
      ...metric('ma20', t`站上 MA20`, [percent(last, 'aboveMa20')]),
      ...metric('ma60', t`站上 MA60`, [percent(last, 'aboveMa60')]),
      ...metric('extreme', t`60 日新高 · 新低`, [
        count(last, 'newHigh60', 'up'),
        ' / ',
        count(last, 'newLow60', 'down'),
      ]),
      ...metric('hl', t`高低比`, [percent(last, 'highLowRatio')]),
      ...metric('surge', t`放量占比`, [percent(last, 'highVolumeShare')]),
      ...metric('turnover', t`高换手家数（≥5%）`, [count(last, 'highTurnover')]),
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
            // 纵轴固定 0–100%，刻度只写 0 / 50% / 100%（#2654 设计评审：按数据取最大最小时刻度是 80.00%、20.26% 这种怪数），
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
                color: { field: 'line', type: 'nominal', sort: null, legend: { title: null, orient: 'bottom' } },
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
          encoding: {
            x: {
              field: 'date',
              type: 'ordinal',
              axis: X_AXIS,
            },
          },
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
            // 没存日线的那天 count 是 null，signed 也留 null：横轴上照样有这一天（空着），不把缺口挤掉。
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
          { key: 'newHigh60', label: t`新高`, format: 'number', digits: 0, signed: false },
          { key: 'newLow60', label: t`新低`, format: 'number', digits: 0, signed: false },
          { key: 'highLowRatio', label: t`高低比`, format: 'percent', digits: 0, signed: false },
          { key: 'avgChange', label: t`平均涨跌`, format: 'percent', pin: true },
          { key: 'medianChange', label: t`中位涨跌`, format: 'percent' },
          { key: 'up5', label: t`涨 >5%`, format: 'number', digits: 0, signed: false },
          { key: 'down5', label: t`跌 >5%`, format: 'number', digits: 0, signed: false },
          { key: 'strongUp', label: t`强势`, format: 'number', digits: 0, signed: false },
          { key: 'strongDown', label: t`弱势`, format: 'number', digits: 0, signed: false },
          { key: 'highVolumeShare', label: t`放量占比`, format: 'percent', digits: 1, signed: false },
          { key: 'highTurnover', label: t`高换手`, format: 'number', digits: 0, signed: false },
          { key: 'reason', label: t`缺什么`, format: 'text' },
        ],
      },
      {
        id: 'note',
        component: 'Text',
        variant: 'note',
        text: t`每个交易日一行，由本机存的全市场日线算（通达信盘后包，最近 260 个交易日）。站上均线 = 收盘不低于 N 日均线的只数 ÷ 当天有成交的只数；60 日新高 / 新低 = 收盘不低于 / 不高于近 60 个交易日（含当天）收盘的最高 / 最低；高低比 = 新高 ÷（新高 + 新低）。价格按交易所昨收换成同一口径，除权日不当大跌。窗口里缺日的票不判；存档不满 60 天时 MA60 与新高新低写「—」。高换手要流通股本，只有那天存过全市场快照才有。没存过的日子各格写「—」与原因，不补、不插值。`,
      },
    ],
  }
}
