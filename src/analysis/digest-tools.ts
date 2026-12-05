// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { DIGEST_WINDOWS } from './digest-model'

// 每日数据汇总与收盘今昨对比的内置工具（#2681，复盘吧 Z104「每日股票数据汇总」、Z41「收盘速览」的昨日对比）。
// 数来自本机服务的 cn.dailyDigest（市场包 wire/cn/digest.ts）；画法在 DailyDigest、CloseCompare 两个件里（adapters/）。
// 都按看板的交易日（/tradeDate）取：复盘往日时只到那天为止（PIT），服务与件各守一道。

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
      t`全是本机服务自己存的，没存到的日子写「—」，悬停日期看缺什么，不补、不插值。炸板率 = 炸板 ÷（涨停 + 炸板）；赚钱效应 = 昨日涨停今天的平均涨跌幅；温度是情绪总分（规则评分，未用历史校准）。主力净买额没有逐日来源，不做这一列。`,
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
      rows: query('cn.dailyDigest', { ...DATE, days: 2 }),
      through: { '@path': '/tradeDate' },
    },
    note(
      'note',
      t`颜色是好坏、箭头是方向：跌停、下跌家数、炸板率变多算变差，成交额只给方向。百分比项的差值是百分点（pp）。`,
    ),
  ],
})
