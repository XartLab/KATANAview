// SPDX-License-Identifier: AGPL-3.0-only
import type { PaneInfo } from '@katanaview/chart'
import { useState, type PointerEvent } from 'react'
import { liveCharts } from './live-charts'

// 框选放大（#687，照 TradingView 绘图栏的 Zoom In）：拿着这个工具时主图上盖一层，按住拖一个框，松手把可见时间范围
// 换成框的左右两边（价格轴照常自动缩放）；框太窄（不到 MIN_WIDTH）当成没拖，不动。放大一次工具就放下，Esc 取消。
// 盖层只盖主图窗格（不含价格轴），拖的时候引擎拿不到指针，不会顺手平移图表。

const MIN_WIDTH = 4

export function ZoomBox({ panel, pane, onDone }: { panel: string; pane: PaneInfo; onDone: () => void }) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const x = (event: PointerEvent<HTMLDivElement>) => event.clientX - event.currentTarget.getBoundingClientRect().left
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return
    setDrag(null)
    const api = liveCharts.get(panel)
    const left = Math.min(drag.from, x(event)) + pane.left
    const right = Math.max(drag.from, x(event)) + pane.left
    if (!api || right - left < MIN_WIDTH) return
    api.setVisibleLogicalRange({ from: api.coordinateToLogical(left), to: api.coordinateToLogical(right) })
    onDone()
  }
  return (
    <div
      className="kc-zoom-box"
      aria-hidden="true"
      style={{ top: pane.top, height: pane.height, left: pane.left, right: pane.right }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        setDrag({ from: x(event), to: x(event) })
      }}
      onPointerMove={(event) => drag && setDrag({ from: drag.from, to: x(event) })}
      onPointerUp={finish}
      onPointerCancel={() => setDrag(null)}
    >
      {drag && (
        <div
          className="kc-zoom-box-area"
          style={{ left: Math.min(drag.from, drag.to), width: Math.abs(drag.to - drag.from) }}
        />
      )}
    </div>
  )
}
