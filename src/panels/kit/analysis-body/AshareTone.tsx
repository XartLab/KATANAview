// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useMemo, type ReactNode } from 'react'
import { UpDownContext } from '../../../analysis/adapters/board-cell'
import { isAshareTool } from '../../../analysis/board'
import { queriedDatasets } from '../../../analysis/definition'
import { usePackTools } from '../../../analysis/pack-tools'
import { activeTool, type MyTool } from '../../../analysis/tools'
import { parseSaved } from '../../../analysis/view-switch'
import { ashareUpDown } from '../../../styles/appearance'
import { usePanelHost } from '../host'

/**
 * 这一件是不是 A 股的：每个查询都确认取的是 cn.* 才算（白板卡片只有定义、没有工具编号；混着别的市场的、认不出数据集的都不算）。
 * 一个查询都没有、又没给定义的内置工具按编号认，同看板。
 */
function isAshare(tool: unknown, definition: unknown, saved: unknown, mine: readonly MyTool[]): boolean {
  const active = activeTool(tool, definition, mine)
  const queried = active.definition ? queriedDatasets(active.definition, parseSaved(saved)) : []
  if (queried.length > 0) return queried.every((id) => id?.startsWith('cn.'))
  return !definition && typeof tool === 'string' && isAshareTool(tool)
}

/**
 * 不在看板里的 A 股工具（单独一份的面板、白板上的现算件）：没选过涨跌颜色时红涨绿跌，同 A 股看板（#3466，决策记录 0019）。
 * 外层不占布局（display: contents）；挂到 body 上的悬停卡从 UpDownContext 读同一个值。
 */
export function AshareTone({ settings, children }: { settings: Record<string, unknown>; children: ReactNode }) {
  const host = usePanelHost()
  const updown = useSelector(host.store, (state) => ashareUpDown(state.prefs.appearance.updownChoice))
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  // 扩展工具装好、热重载后定义才有：跟正文一样订阅它。
  const extensionTools = usePackTools()
  const { tool, definition, params } = settings
  const ashare = useMemo(
    () => isAshare(tool, definition, params, mine),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [tool, definition, params, mine, extensionTools],
  )
  const tone = ashare ? updown : undefined
  return (
    <UpDownContext value={tone}>
      <div style={{ display: 'contents' }} data-updown={tone}>
        {children}
      </div>
    </UpDownContext>
  )
}
