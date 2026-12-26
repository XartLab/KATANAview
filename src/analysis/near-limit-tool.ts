// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { NEAR_PICK } from './near-limit-model'

// 内置工具「临近涨停」（#2453 第 2 块「冲板监控」）：一个 NearLimit 件加一句口径。

export const cnNearLimit = (): AnalysisDefinition => ({
  title: t`临近涨停`,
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
      text: t`只列今天最高价距涨停 3% 以内的个股，每分钟取一次价格。价格到涨停价就算触板，不看封单；一分钟内触板又打开的，回看时不计入。「今天进过这个范围」里，开盘就涨停的个股打开后才计入。`,
    },
  ],
})
