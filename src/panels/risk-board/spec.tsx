// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { lazyBody } from '../kit/lazy-body'

const RiskBoardBody = lazyBody(() => import('./RiskBoardBody'), 'RiskBoardBody')

// 风险看板：目录「量化」组（我们自己的，设计卡 RiskBoard，#338，决策记录 0021）。只读：限额在「表格 › 风险管理」里设，
// 这里没有面板设置。对话框带台账公共的一组：台账是旧格式只读时外框要弹整库导出和重置。

export const riskBoardSpec: PanelSpec = {
  kind: 'riskBoard',
  settingsTitle: msg`风险看板`,
  tabs: [],
  fields: [],
  tools: [],
  Body: RiskBoardBody,
  dialogs: { ...LEDGER_DIALOGS },
  status: () => 'ready',
}
