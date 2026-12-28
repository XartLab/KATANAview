// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { activeTool } from '../../analysis/tools'
import { usePanelHost } from '../kit/host'
import { SymbolBlock } from '../kit/symbol/SymbolBlock'
import type { PanelContext } from '../kit/types'

// 分析面板工具条上的品种框：工具的定义里用到联动品种（/symbol）才出现。看全市场的工具（A 股盘面那几个）不用它，
// 不出现就把头上的宽度让给工具名与交易日（#782：数据密度）。做法跟 AnalysisListPicker 一样。
export function AnalysisSymbolBlock({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  if (!activeTool(ctx.settings.tool, ctx.settings.definition, mine).keys.has('symbol')) return null
  return <SymbolBlock ctx={ctx} />
}
