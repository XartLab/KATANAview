// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { AliceReportsBody } from './AliceReportsBody'

// OpenAlice › Agent 报告（#662，决策记录 0037 的「宿主」）：OpenAlice 收件箱里的报告成为工作台里的一格，只读。
// 复用对话面板连着的那个 Agent（决策记录 0038），没有自己的连接与设置。

export const aliceReportsSpec: PanelSpec = {
  kind: 'aliceReports',
  settingsTitle: msg`Agent 报告`,
  tabs: [],
  fields: [],
  tools: [],
  Body: AliceReportsBody,
  status: () => 'ready',
}
