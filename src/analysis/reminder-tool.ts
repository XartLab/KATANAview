// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「今日重要提醒」（#2474、#2745，复盘吧 Z98）：一个 ReminderList 件，数据是 cn.announcements 里归得进类的公告。
// /mine 是面板给的自选与持仓的品种（AnalysisBody），类别、搜索、次序、分组存在 /params 里。

export const cnReminders = (): AnalysisDefinition => ({
  title: t`今日重要提醒`,
  dataModel: { params: { types: [], mineOnly: false, q: '', order: 'desc', grouped: true } },
  components: [
    { id: 'root', component: 'Column', children: ['list'] },
    {
      id: 'list',
      component: 'ReminderList',
      rows: {
        '@call': 'query',
        args: { dataset: 'cn.announcements', params: { date: { '@path': '/tradeDate' }, kind: 'reminders' } },
      },
      mine: { '@path': '/mine' },
      params: { '@path': '/params' },
    },
  ],
})
