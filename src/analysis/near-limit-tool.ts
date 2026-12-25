// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { NEAR_PICK } from './near-limit-model'

// 内置工具「快要封板的票」（#2453 第 2 块「冲板监控」）：一个 NearLimit 件加一句口径。

export const cnNearLimit = (): AnalysisDefinition => ({
  title: t`快要封板的票`,
  dataModel: { params: { ...NEAR_PICK } },
  components: [
    { id: 'root', component: 'Column', children: ['near', 'note'] },
    {
      id: 'near',
      component: 'NearLimit',
      near: { '@call': 'query', args: { dataset: 'cn.nearLimit', params: { date: { '@path': '/tradeDate' } } } },
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`只列今天最高价离涨停到过 3% 以内的票，每分钟看一次价格；到了涨停价就算碰板，不看封单；一分钟之内碰一下又打开的，往回拖时不算。「到过这么近的」数的是今天的票，开盘就在涨停价上的，打开以后才算。`,
    },
  ],
})
