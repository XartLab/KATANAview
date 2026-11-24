// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 题材热点：由涨停原因 cn.limitUpReasons 按「+」拆题材归并算的标准数据集。算法是市场包的纯函数（cn-themes.ts），
// 真实源与模拟源跑同一份。它的输入不是四池，所以不放进 CN_DERIVED（真实源与模拟源拿 CN_DERIVED 去按四池算）。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/**
 * 题材热点：一个题材一行，按带这个题材的涨停只数从多到少（同数首封早的在前，再按题材名），rank 从 1 起。
 * maxStreak 是成员里最高的连板数；leader 是龙头（连板最高，同高取首封最早）；members 是成员名字，连板高到低、首封早到晚，最多 6 个。
 */
export const CN_THEMES: DatasetDefinition = {
  id: 'cn.themes',
  name: 'Limit-up themes',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('theme', 'Theme', 'text', 'key'),
    field('count', 'Limit-ups', 'number', 'value'),
    field('maxStreak', 'Highest tier', 'number', 'value'),
    field('leader', 'Leader', 'text', 'label'),
    field('leaderSymbol', 'Leader symbol', 'text', 'category'),
    field('firstSealedAt', 'First sealed', 'time', 'time'),
    field('members', 'Members', 'text', 'label'),
  ],
}

/**
 * 题材轮动矩阵：一个题材一行，day1 到 day5 是最近 5 个交易日（旧到新，day5 是 date 那天）里带这个题材的涨停只数，
 * 那天没有数据的是空；total 是 5 天合计。
 */
export const CN_THEME_MATRIX: DatasetDefinition = {
  id: 'cn.themeMatrix',
  name: 'Theme rotation',
  shape: 'matrix',
  params: cnTradeDateParams,
  fields: [
    field('theme', 'Theme', 'text', 'key'),
    field('day1', 'Limit-ups, day -4', 'number', 'value'),
    field('day2', 'Limit-ups, day -3', 'number', 'value'),
    field('day3', 'Limit-ups, day -2', 'number', 'value'),
    field('day4', 'Limit-ups, day -1', 'number', 'value'),
    field('day5', 'Limit-ups, day 0', 'number', 'value'),
    field('total', 'Total', 'number', 'value'),
  ],
}
