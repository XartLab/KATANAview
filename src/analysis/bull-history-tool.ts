// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「历史牛股」（复盘吧 Z63 / Z102，#2990）：一个 BullHistory 件，排行是 cn.bullHistory，选中那只的走势是 cn.bullPath。
// 交易日绑联动组的 /tradeDate：复盘往日时只用到那天为止的日线存档。筛选与选中的票存在 dataModel 的 params 里。

const DATE = { '@path': '/tradeDate' }

export const cnBullHistory = (): AnalysisDefinition => ({
  title: t`历史牛股`,
  dataModel: { params: { days: '20', year: '', month: '', theme: '', exclude: '', pick: '' } },
  components: [
    { id: 'root', component: 'Column', children: ['bull'] },
    {
      id: 'bull',
      component: 'BullHistory',
      rows: {
        '@call': 'query',
        args: { dataset: 'cn.bullHistory', params: { days: { '@path': '/params/days' }, date: DATE } },
      },
      path: {
        '@call': 'query',
        args: { dataset: 'cn.bullPath', params: { symbol: { '@path': '/params/pick' }, date: DATE } },
      },
      params: { '@path': '/params' },
    },
  ],
})
