// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { DIGEST_WINDOWS } from './digest-model'

// 每日数据汇总与今昨对比的内置工具（复盘吧 Z104、Z41）：cn.dailyDigest、cn.closeCompare，按看板的交易日（/tradeDate）取，复盘往日只到那天为止。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: Record<string, unknown>) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})
const note = (id: string, text: string) => ({ id, component: 'Text', variant: 'note', text })

/** 每日数据汇总：最近 20 / 60 / 120 个交易日，一天一行；题材标签点开看个股、导出通达信板块。 */
export const cnDailyDigest = (): AnalysisDefinition => ({
  title: t`每日数据汇总`,
  // pickDate 不给初值：没选题材时取涨停原因的参数里没有 date（取最近一天的，件不用它），给空串参数就不合法。
  dataModel: { params: { days: '20', pickTheme: '' } },
  components: [
    { id: 'root', component: 'Column', children: ['controls', 'board', 'note'] },
    { id: 'controls', component: 'Row', children: ['days'] },
    {
      id: 'days',
      component: 'Select',
      label: t`区间`,
      value: { '@path': '/params/days' },
      options: DIGEST_WINDOWS.map((value) => ({ value, label: t`近 ${value} 日` })),
    },
    {
      id: 'board',
      component: 'DailyDigest',
      rows: query('cn.dailyDigest', { ...DATE, days: { '@path': '/params/days' } }),
      members: query('cn.limitUpReasons', { date: { '@path': '/params/pickDate' } }),
      pickDate: { '@path': '/params/pickDate' },
      pickTheme: { '@path': '/params/pickTheme' },
      through: { '@path': '/tradeDate' },
    },
    note(
      'note',
      t`没存到的日子写「—」，悬停日期看缺什么。炸板率 = 炸板 ÷（涨停 + 炸板），赚钱效应是昨日涨停今天的平均涨跌幅。`,
    ),
  ],
})

/** 收盘今昨对比：今天与上一交易日并排，每项差值、方向与好坏。 */
export const cnCloseCompare = (): AnalysisDefinition => ({
  title: t`今昨对比`,
  components: [
    { id: 'root', component: 'Column', children: ['compare', 'note'] },
    {
      id: 'compare',
      component: 'CloseCompare',
      rows: query('cn.closeCompare', DATE),
    },
    note('note', t`颜色是好坏、箭头是方向；成交额只给方向。`),
  ],
})
