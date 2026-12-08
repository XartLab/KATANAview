// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「主线排行」（#2688，TSP E09 / E12、复盘吧 Z06）：一个 MainlineBoard 件（排行表、近 N 日热力条、展开看涨停个股）加一句口径。
// 数据集 cn.mainline 由本机服务从每天存的涨停原因与涨停池算（wire/cn/mainline.ts），交易日绑联动组的 /tradeDate。

const DAYS = { '@path': '/params/days' }
const DATE = { '@path': '/tradeDate' }

export const cnMainline = (): AnalysisDefinition => ({
  title: t`主线排行`,
  dataModel: { params: { days: '10' } },
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['board', 'note'] },
    {
      id: 'board',
      component: 'MainlineBoard',
      rows: { '@call': 'query', args: { dataset: 'cn.mainline', params: { days: DAYS, date: DATE } } },
      days: DAYS,
      date: DATE,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      // E12 口径提示：写我们真实的口径（TSP 用今天的概念成分回看历史，页面上提示归属漂移；我们没有这个问题，但有存档的天数限制）。
      text: t`题材是每只票当天的涨停原因（同花顺原文按「+」拆），用当天的归属，不回看、没有归属漂移；板数是东方财富的连板数，哪天没取到涨停池就按涨停原因里的「N天M板」估、件里标出那几天。主线分照 tick-stock-panel：当天涨停家数、最高板、梯队档位数、二板以上家数各自排名后按 35/25/25/15 加权，当天不足 3 家的题材不参与，ST 不算。上游涨停原因只留约 30 天，本机收盘后存一份；装机前与没存下的日子写「—」，不补。`,
    },
  ],
})
