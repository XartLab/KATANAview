// SPDX-License-Identifier: AGPL-3.0-only
import type { HudAnchor, PaneInfo, StudyReadout } from '@katanaview/chart'
import { useState, type CSSProperties } from 'react'
import { HudStack } from './HudStack'
import { useHudInset } from './use-hud-inset'

/** 左上角的卡放进主图例的列里（排在图例下面，图例长了它跟着往下让），这里只管另外三个角。 */
const CORNERS: readonly HudAnchor[] = ['top-right', 'bottom-left', 'bottom-right']

/**
 * 主图上右上、左下、右下三个角的 HUD 卡（#589）：一层盖在主图上（让开左右价格轴），卡贴在它的角上。
 * last：主图下面没有副图，底边就是时间轴，底下两角往上让开导航按钮与「回到最新」按钮。主图收成细条时不画。
 * 右上角那一叠卡的宽告诉主图例（use-hud-inset.ts），图例在它左边截住，两者不重叠；同一个角上的状态牌、绘图提示在时，卡排到它们下面。
 */
export function ChartHud({
  studies,
  pane,
  last,
}: {
  studies: readonly StudyReadout[] | undefined
  pane: PaneInfo | undefined
  last: boolean
}) {
  const [topRight, setTopRight] = useState<HTMLDivElement | null>(null)
  useHudInset(topRight)
  if (!pane || pane.collapsed || !studies?.some((item) => item.hud && item.hud.anchor !== 'top-left')) return null
  return (
    <div
      className={`kc-hud-layer${last ? ' is-last' : ''}`}
      style={
        {
          top: pane.top,
          height: pane.height,
          left: pane.left,
          right: pane.right,
          '--hud-layer-top': `${pane.top}px`,
        } as CSSProperties
      }
    >
      {CORNERS.map((anchor) => (
        <HudStack
          key={anchor}
          studies={studies}
          anchor={anchor}
          {...(anchor === 'top-right' ? { ref: setTopRight } : {})}
        />
      ))}
    </div>
  )
}
