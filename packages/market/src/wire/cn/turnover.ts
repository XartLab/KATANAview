// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 两市预测成交（#2739，复盘吧 Z90 顶条的「预测成交」）：所选交易日每分钟一行，此刻的两市累计成交额除以「过去几个交易日在这一分钟的典型完成比例」。
// 两市 = 上证综指 + 深证综指的成交额（同 cn.intraday 与涨跌分布的两市成交，深证成指只是 500 只成分股的，不够两市）。
// 算法与门槛在 cn-limit-desk.ts（projectTurnover、turnoverProjectionRows），真实源与模拟源共用。名字与列名用英文（决策记录 0034）。
// PIT：节奏只用严格早于所选那天、已经收盘的交易日，不用当天；行的 time 是那一分钟，表的 asOf 是最后一分钟。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/**
 * 每分钟一行，从早到晚，只到已有的点（盘中到此刻；回放时界面按游标取那一分钟的行）。
 * ratio 是 r(t)（几天节奏在这一分钟的中位数，0 到 1）；projected 是预测全天，status 不是 ok 时为空：
 * too_early 开盘太早（r(t) < 0.05）、few_days 节奏不足 3 天、no_data 这一分钟累计取不到。profileDays 是用了几天，prevTotal 是最近一个节奏日的全天成交额。
 */
export const CN_TURNOVER_PROJECTION: DatasetDefinition = {
  id: 'cn.turnoverProjection',
  name: 'Turnover projection',
  shape: 'series',
  params: cnTradeDateParams,
  fields: [
    field('time', 'Time', 'time', 'time'),
    field('clock', 'Clock', 'text', 'category'),
    field('cumAmount', 'Cumulative turnover', 'number', 'value', 'CNY'),
    field('ratio', 'Typical completion', 'number', 'value'),
    field('projected', 'Projected turnover', 'number', 'value', 'CNY'),
    field('profileDays', 'Profile days', 'number', 'value'),
    field('status', 'Status', 'text', 'category'),
    field('prevTotal', 'Previous day turnover', 'number', 'value', 'CNY'),
  ],
}
