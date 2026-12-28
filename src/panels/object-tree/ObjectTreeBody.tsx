// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { Select } from '../../ui/Select'
import { objectTreeHandlers, useChartObjects } from '../kit/drawing/chart-objects'
import { usePanelHost } from '../kit/host'
import { ObjectTreeList } from '../kit/toolbar/ObjectTreeList'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { pickChart, targetCharts } from './object-tree-model'

// 对象树面板（目录「面板 › 对象树」，照 TradingView 右侧栏的 Object tree、OpenMarket Objects）：常驻地列出一张图上的对象。
// 跟哪张图见 object-tree-model.ts；对象由那张图自己登记（kit/chart-objects），指标与比较品种经 panelAction 改，绘图经那张图的绘图层改。

export function ObjectTreeBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const workspaces = useSelector(host.store, (state) => state.workspace)
  const charts = targetCharts(workspaces, ctx.workspaceId, ctx.instance)
  const [chosen, setChosen] = useState<string | null>(null)
  const chart = pickChart(charts, chosen)
  const objects = useChartObjects(chart?.id ?? null)
  if (!chart) {
    return (
      <PanelState title={ctx.instance.group ? t`同组没有图表` : t`工作区里没有图表`}>
        <p>
          {ctx.instance.group
            ? t`把一张图表放进这个联动组，对象树就列出它上面的指标和绘图。`
            : t`加一张图表，对象树就列出它上面的指标和绘图。`}
        </p>
      </PanelState>
    )
  }
  const chartName = (id: string) => {
    const entry = charts.find((c) => c.id === id)
    const index = charts.findIndex((c) => c.id === id) + 1
    return entry?.title ?? entry?.symbol ?? t`图表 ${index}`
  }
  const handlers = objects ? objectTreeHandlers((action) => host.panelAction(chart.id, action), objects.drawings) : null
  return (
    <div className="kc-object-tree">
      {charts.length > 1 && (
        <Select
          label={t`跟哪张图`}
          value={chart.id}
          options={charts.map((c) => [c.id, chartName(c.id)] as const)}
          onValue={setChosen}
        />
      )}
      {objects && handlers ? (
        <ObjectTreeList rows={objects.rows} {...handlers} />
      ) : (
        <PanelState title={t`图表没在显示`}>
          <p>{t`切到那张图表所在的标签页，对象就会列出来。`}</p>
        </PanelState>
      )}
    </div>
  )
}
