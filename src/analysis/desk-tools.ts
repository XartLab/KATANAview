// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 「盘前盘中盘后」看板照用户认可的样例加的三格（#3124）：今天看什么、昨天涨停的今天、盘后报头。

const DATE = { date: { '@path': '/tradeDate' } }
const query = (dataset: string, params?: unknown) => ({
  '@call': 'query',
  args: { dataset, ...(params ? { params } : {}) },
})

export const cnFocusToday = (): AnalysisDefinition => ({
  title: t`今天看什么`,
  components: [
    { id: 'root', component: 'Column', children: ['focus', 'note'] },
    {
      id: 'focus',
      component: 'DeskFocus',
      themes: query('cn.themes', DATE),
      reasons: query('cn.limitUpReasons', DATE),
      ladder: query('cn.ladder', DATE),
      ...DATE,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`题材按涨停家数排序，个股按连板高度、首次封板时间排序。盘前显示上一交易日。小字是龙头的涨停原因，横条表示题材内涨停股的成交额合计。`,
    },
  ],
})

export const cnPrevToday = (): AnalysisDefinition => ({
  title: t`昨天涨停的`,
  components: [
    { id: 'root', component: 'Column', children: ['prev', 'note'] },
    {
      id: 'prev',
      component: 'PrevSealed',
      prev: query('cn.prevLimitUp', DATE),
      reasons: query('cn.limitUpReasons', DATE),
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`前一个交易日涨停的票，按那天几板分档；底色越深，今天涨跌越多，10% 到头。`,
    },
  ],
})

export const cnRecapHead = (): AnalysisDefinition => ({
  title: t`收盘一览`,
  components: [
    {
      id: 'root',
      component: 'RecapHead',
      indices: query('cn.indices', DATE),
      breadth: query('cn.breadth', DATE),
      sentiment: query('cn.sentiment', DATE),
      history: query('cn.sentimentHistory', { ...DATE, days: 20 }),
      intraday: query('cn.intraday', DATE),
      turnover: query('cn.turnoverProjection', DATE),
      reasons: query('cn.limitUpReasons', DATE),
      limitUp: query('cn.limitUp', DATE),
      ...DATE,
    },
  ],
})
