// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「重点资讯」（复盘吧 Z33）：一个 KeyNews 件，数据是 cn.keyNews（快讯与公告归并后的事）。
// /mine 是面板给的自选与持仓的品种（AnalysisBody），筛选存在 dataModel 的 params 里。

export const cnKeyNews = (): AnalysisDefinition => ({
  title: t`重点资讯`,
  dataModel: { params: { sources: [], keyOnly: false, mineOnly: false } },
  components: [
    { id: 'root', component: 'Column', children: ['news'] },
    {
      id: 'news',
      component: 'KeyNews',
      news: { '@call': 'query', args: { dataset: 'cn.keyNews', params: {} } },
      mine: { '@path': '/mine' },
      params: { '@path': '/params' },
    },
  ],
})
