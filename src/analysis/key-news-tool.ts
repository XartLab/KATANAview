// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「重点资讯」（#2712，复盘吧 Z33「重点资讯：按来源与时间，Top6 加更多」）：一个 KeyNews 件，口径收在件右上角的 ⓘ 里（KatanaUI 模式页「A 股分析格子」）。
// 数据只用仓库已接入的两路：东方财富 7×24 快讯 cn.news、巨潮公告 cn.announcements（最近一次收盘以来的最新 90 条）；新闻授权另在 #1819。
// /mine 是面板给的自选列表与持仓的品种（AnalysisBody），筛选存在 dataModel 的 params 里。

const query = (dataset: string, params: Record<string, unknown> = {}) => ({
  '@call': 'query',
  args: { dataset, params },
})

export const cnKeyNews = (): AnalysisDefinition => ({
  title: t`重点资讯`,
  dataModel: { params: { sources: [], keyOnly: false, mineOnly: false } },
  components: [
    { id: 'root', component: 'Column', children: ['news'] },
    {
      id: 'news',
      component: 'KeyNews',
      news: query('cn.news'),
      announcements: query('cn.announcements', { kind: 'all' }),
      mine: { '@path': '/mine' },
      params: { '@path': '/params' },
    },
  ],
})
