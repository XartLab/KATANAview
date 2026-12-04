// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股偏离异动的标准数据集（#2659，TSP 对齐表 A04）：字段与单位只在这里定义；算法在市场包 cn-deviation.ts，来源在服务的 deviation.ts。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const PERCENT = '%'

export const cnDeviationParams = cnTradeDateParams

/**
 * 偏离异动：一只股票一行，只列接近度到「观察」（≥ 0.5）以上的，和判不了的（新股、旧 ST 规则、停牌前已在观察以上）；按档位与接近度排。
 * 偏离值 = 最近 N 个有行情的交易日（个股涨跌幅 − 对应基准指数涨跌幅）之和，百分比；接近度 = |偏离| ÷ 该方向阈值，向下为负（无单位，1 是到阈值）。
 * 阈值与基准随品种的交易规则（板块、ST、日期）。nextUp / nextDown 是明天至少涨（跌）多少会让某个窗口触发（按明天基准不动估），
 * nextUpReach 是 certain（跌停也触发）、possible、impossible（超过涨停）。status：triggered、edge、watch、na；na 的原因在 reason：
 * suspended（今天停牌，数是停牌前的）、newListing（上市不设涨跌幅的那几天不计，天数不够）、stLegacy（旧 ST 特别规定，阈值待核对）、
 * noBenchmark（基准指数那天没数）、archiveGap（存档缺日）、short（存档天数不够）；算出来的行里 reason 是那几个空窗口的原因。
 */
export const CN_DEVIATION: DatasetDefinition<typeof cnDeviationParams> = {
  id: 'cn.deviation',
  name: 'Abnormal-fluctuation deviation',
  shape: 'table',
  params: cnDeviationParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('st', 'ST', 'boolean', 'category'),
    field('last', 'Close', 'number', 'value', 'CNY'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('date', 'Date', 'text', 'category'),
    field('benchmark', 'Benchmark index', 'text', 'category'),
    field('dev3', '3-day deviation', 'number', 'percent', PERCENT),
    field('dev10', '10-day deviation', 'number', 'percent', PERCENT),
    field('dev30', '30-day deviation', 'number', 'percent', PERCENT),
    field('close3', '3-day closeness', 'number', 'value'),
    field('close10', '10-day closeness', 'number', 'value'),
    field('close30', '30-day closeness', 'number', 'value'),
    field('closeness', 'Closeness', 'number', 'value'),
    field('window', 'Closest window (days)', 'number', 'value'),
    field('threshold', 'Threshold', 'number', 'percent', PERCENT),
    field('status', 'Status', 'text', 'category'),
    field('reason', 'Reason', 'text', 'category'),
    field('nextUp', 'Rise needed tomorrow', 'number', 'percent', PERCENT),
    field('nextUpDays', 'Window for rise', 'number', 'value'),
    field('nextUpReach', 'Rise reachable', 'text', 'category'),
    field('nextDown', 'Fall needed tomorrow', 'number', 'percent', PERCENT),
    field('nextDownDays', 'Window for fall', 'number', 'value'),
    field('nextDownReach', 'Fall reachable', 'text', 'category'),
    field('limitPercent', 'Price limit tomorrow', 'number', 'percent', PERCENT),
  ],
}
