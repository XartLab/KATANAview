// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「封板盘口」（#2768，TSP L06 / L07 / L08）：涨停池、跌停池用五档盘口修正的封板状态，一个 SealBook 件加一句口径。
// 说明只写一两行：窄格里它占的高要留给列表（#2768 走查第三轮）。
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
      text: t`真封：对面在板价上清空、本方板价上有封单，否则是假封。封单额 = 封单量 × 板价。骤减的线待定（#2769）。五档来自腾讯行情快照，盘中每 10 秒一轮，往日不存。`,
    },
  ],
})
