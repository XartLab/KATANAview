// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「重点资讯」（#2712，复盘吧 Z33「重点资讯：按来源与时间，Top6 加更多」）：一个 KeyNews 件加一句口径。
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
    { id: 'root', component: 'Column', children: ['news', 'note'] },
    {
      id: 'news',
      component: 'KeyNews',
      news: query('cn.news'),
      announcements: query('cn.announcements', { kind: 'all' }),
      mine: { '@path': '/mine' },
      params: { '@path': '/params' },
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`重点按规则判，不用模型：来源标红的、标题含监管或政策关键字的（证监会、交易所、央行、国务院、降准降息等）、涉及自选或持仓的。同一事件多条合成一条：标题去掉标点后相同，或字面相似且数字一致。首屏是最新的 6 条重点。标题与正文是上游原文。`,
    },
  ],
})
