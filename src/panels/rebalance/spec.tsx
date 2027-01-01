// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { groupTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { addExecutionTool, importCsvTool, tableSettingsTool } from '../ledger-tables/ledger-tools'
import { rebalanceColumnSpecs, rebalanceFields } from './rebalance-columns'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const EditTargetDialog = lazyDialog(() => import('./EditTargetDialog'), 'EditTargetDialog')
const NewTargetDialog = lazyDialog(() => import('./NewTargetDialog'), 'NewTargetDialog')

const RebalanceBody = lazyBody(() => import('./RebalanceBody'), 'RebalanceBody')

// 再平衡台：目录里挨着「仓位」（RebalanceDesk 卡，#337）。目标组合在个人偏好里（决策记录 0022），面板只记看哪个与漂移阈值。

export const rebalanceSpec: PanelSpec = {
  kind: 'rebalanceDesk',
  settingsTitle: msg`再平衡台`,
  tabs: [],
  fields: rebalanceFields,
  columns: rebalanceColumnSpecs,
  tools: [groupTool, addExecutionTool, importCsvTool, tableSettingsTool],
  Body: RebalanceBody,
  dialogs: { ...LEDGER_DIALOGS, newTarget: NewTargetDialog, editTarget: EditTargetDialog },
  // 台账不要连接；行情没到的行写「无行情」
  status: () => 'ready',
}
