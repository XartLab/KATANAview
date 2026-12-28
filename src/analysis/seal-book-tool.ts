// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { THIN_DEFAULT } from './seal-hold-model'

// 内置工具「封板盘口」（TSP L06 / L07 / L08）：cn.seals 一张表，两种画法（「封得牢吗」与明细，#3124），交易日绑联动组的 /tradeDate，点一行联动品种。口径见 docs/user/ashare-metrics.md。

export const cnSealBook = (): AnalysisDefinition => ({
  title: t`封板盘口`,
  dataModel: { params: { view: 'hold', thin: String(THIN_DEFAULT), side: 'up', metric: 'amount', sort: 'seal' } },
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
      text: t`剩几成 = 此刻封单额 ÷ 今天到此刻最多的时候。真封：对面在板价上清空、本方板价上有封单；否则是假封。封单额 = 封单量 × 板价。`,
    },
  ],
})
