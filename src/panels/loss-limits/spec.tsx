// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const LossLimitsBody = lazyBody(() => import('./LossLimitsBody'), 'LossLimitsBody')

// 风险管理：目录「表格」组的「风险管理」（ATAS X 新小部件 › 表格 › 风险管理），内容是设计卡 LossLimits（#338，决策记录 0021）。
// 没有面板设置：限额存在风控存储里（每个账户自己的限额），不跟着工作区走。对话框带台账公共的一组：台账是旧格式只读时外框要弹整库导出和重置。

export const lossLimitsSpec: PanelSpec = {
  kind: 'riskManager',
  settingsTitle: msg`风险管理`,
  tabs: [],
  fields: [],
  tools: [],
  Body: LossLimitsBody,
  dialogs: { ...LEDGER_DIALOGS },
  // 台账与风控存储都在本机，不需要连接。
  status: () => 'ready',
}
