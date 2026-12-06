// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「封板盘口」（#2768，TSP L06 / L07 / L08）：涨停池、跌停池用五档盘口修正的封板状态，一个 SealBook 件加一句口径。
// 数据集是 cn.seals（本机服务在连续竞价时段批量取五档、记当天的走势；wire/cn/seals.ts），交易日绑联动组的 /tradeDate，点一行联动品种。

export const cnSealBook = (): AnalysisDefinition => ({
  title: t`封板盘口`,
  dataModel: { params: { side: 'up', metric: 'amount', sort: 'seal' } },
  components: [
    { id: 'root', component: 'Column', children: ['book', 'note'] },
    {
      id: 'book',
      component: 'SealBook',
      rows: { '@call': 'query', args: { dataset: 'cn.seals', params: { date: { '@path': '/tradeDate' } } } },
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`真封 = 对面在板价上清空、本方板价上有封单；对面还有挂单或板价上没有封单是假封。封单额 = 封单量 × 板价。骤减 = 相邻两次封单额降到一半以下（待定，#2769）。五档默认来自腾讯行情快照（公开网页数据，量按手换成股），本机服务盘中每 10 秒取一轮；往日的盘口没有存。`,
    },
  ],
})
