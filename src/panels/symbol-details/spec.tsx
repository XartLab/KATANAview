// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool } from '../kit/common-tools'
import { SymbolNoteDialog } from '../kit/SymbolNoteDialog'
import type { PanelSpec } from '../kit/types'
import { SymbolDetailsBody } from './SymbolDetailsBody'

// 品种详情（#1730）：自选下方的行情摘要，跟联动组的品种走。没有设置项；工具条只有联动（品种由组里别的面板定，TradingView 的详情区也没有自己的品种框）。
// 笔记按钮开品种笔记框（kit/SymbolNoteDialog）。内容次序与出处见 SymbolDetailsBody.tsx。

export const symbolDetailsSpec: PanelSpec = {
  kind: 'symbolDetails',
  tabs: [],
  fields: [],
  tools: [groupTool],
  titleBesideToolbar: true,
  Body: SymbolDetailsBody,
  dialogs: { symbolNote: SymbolNoteDialog },
  status: (instance) => (instance.symbol === null ? 'no-symbol' : 'disconnected'),
}
