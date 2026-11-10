// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool, symbolTool } from '../kit/common-tools'
import { SymbolNoteDialog } from '../kit/SymbolNoteDialog'
import type { PanelSpec } from '../kit/types'
import { SymbolDetailsBody } from './SymbolDetailsBody'

// 品种详情：照 TradingView 自选面板下面的 Symbol details（tradingview.com/chart，2026-11-11 实操）。是单独的面板，
// 默认跟自选、图表同在联动组 A：自选里点一行它就换。没有设置项。

export const symbolDetailsSpec: PanelSpec = {
  kind: 'symbolDetails',
  tabs: [],
  fields: [],
  tools: [groupTool, symbolTool],
  dialogs: { symbolNote: SymbolNoteDialog },
  Body: SymbolDetailsBody,
  status: () => 'ready',
}
