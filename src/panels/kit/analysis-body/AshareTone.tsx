// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import type { ReactNode } from 'react'
import { UpDownContext } from '../../../analysis/adapters/board-cell'
import { isAshareTool } from '../../../analysis/board'
import { ashareUpDown } from '../../../styles/appearance'
import { usePanelHost } from '../host'

/**
 * 不在看板里的 A 股工具（单独一份的面板、白板上的现算件）：没选过涨跌颜色时红涨绿跌，同 A 股看板（#3466，决策记录 0019）。
 * 外层不占布局（display: contents）；挂到 body 上的悬停卡从 UpDownContext 读同一个值。
 */
export function AshareTone({ settings, children }: { settings: Record<string, unknown>; children: ReactNode }) {
  const updown = useSelector(usePanelHost().store, (state) => ashareUpDown(state.prefs.appearance.updownChoice))
  const { tool, definition } = settings
  const tone = typeof tool === 'string' && !definition && isAshareTool(tool) ? updown : undefined
  return (
    <UpDownContext value={tone}>
      <div style={{ display: 'contents' }} data-updown={tone}>
        {children}
      </div>
    </UpDownContext>
  )
}
