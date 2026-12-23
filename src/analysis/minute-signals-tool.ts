// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 内置工具「分钟信号」（#3043，TSP G03「盘中信号（分钟 K）」、G04「盘中信号回放验证」）：一个 MinuteSignals 件，两页——
// 今天：联动组品种逐分钟的读数（cn.minuteFeatures，每分钟刷新）；回放：条件、标的（自选或手填）、区间 → 触发列表与覆盖（cn.minuteReplay，点了才取）。
// 口径见 docs/user/ashare-metrics.md 的「分钟信号」。

export const cnMinuteSignals = (): AnalysisDefinition => ({
  title: t`分钟信号`,
  // replay 要在默认参数里声明：面板重开时 mergeParams 只认这里有的键（AnalysisSurface.tsx），不写就丢了回放设置（#3046 评审）。
  dataModel: { params: { page: 'today', replay: {} } },
  components: [
    { id: 'root', component: 'Column', children: ['signals'] },
    {
      id: 'signals',
      component: 'MinuteSignals',
      rows: {
        '@call': 'query',
        args: { dataset: 'cn.minuteFeatures', params: { symbol: { '@path': '/symbol' } } },
      },
      symbol: { '@path': '/symbol' },
      watchlist: { '@path': '/watchlist' },
      params: { '@path': '/params' },
    },
  ],
})
