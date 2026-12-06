// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'
import { DEFAULT_REPLAY } from './minute-signal-replay'

// 内置工具「盘中信号回放」（TSP G03 / G04，#2760）：一个 MinuteSignalReplay 件（选信号、区间、范围，列出每次触发与之后的表现，点一行图表跳到那一刻）。
// 品种绑联动组的 /symbol；范围选「自选」时件从宿主拿面板选的自选列表（AnalysisEnv.watchlist，不绑 /watchlist：列表空着时不该挡住整个工具）。参数整份写回 /params（渲染器给 setParams）。
// 口径与内置信号见市场包 cn-minute-signals.ts；取数与整理见 minute-signal-replay.ts。

export const cnMinuteSignals = (): AnalysisDefinition => ({
  title: t`盘中信号回放`,
  dataModel: { params: { ...DEFAULT_REPLAY } },
  components: [
    { id: 'root', component: 'Column', children: ['replay'] },
    {
      id: 'replay',
      component: 'MinuteSignalReplay',
      symbol: { '@path': '/symbol' },
      params: { '@path': '/params' },
    },
  ],
})
