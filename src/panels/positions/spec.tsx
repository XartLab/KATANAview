// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { lazyBody, lazyDialog } from '../kit/lazy-body'
import { todayField, regularTools } from '../kit/today-view'
const Positions = lazyBody(() => import('./PositionsBody'), 'PositionsBody')
import { groupTool } from '../kit/toolbar/common-tools'
import { anyOf } from '../kit/attention'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { addExecutionTool, importCsvTool, tableSettingsTool } from '../ledger-tables/ledger-tools'
import { positionColumnSpecs, positionFields } from './positions-columns'

// 仓位：目录「表格」组的「仓位」（ATAS X 新小部件 › 表格 › 仓位，#237）。列见 positions-columns.tsx。

export const positionsSpec: PanelSpec = {
  kind: 'positions',
  settingsTitle: msg`表格`,
  tabs: [['trading', msg({ message: '交易', context: '设置页签' })]],
  fields: [...positionFields, todayField],
  columns: positionColumnSpecs,
  tools: regularTools([groupTool, addExecutionTool, importCsvTool, tableSettingsTool]),
  Body: Positions,
  dialogs: {
    ...LEDGER_DIALOGS,
    close: lazyDialog(() => import('../ledger-tables/CloseDialog'), 'CloseDialog'),
    protect: lazyDialog(() => import('../ledger-tables/ProtectDialog'), 'ProtectDialog'),
    pnl: lazyDialog(() => import('./PnlFillsDialog'), 'PnlFillsDialog'),
    lots: lazyDialog(() => import('../ledger-tables/LotRemindersDialog'), 'LotRemindersDialog'),
  },
  status: () => 'ready',
  // 新成交会改仓位：哪个账户的都算（#2291）。
  attention: anyOf('fill'),
}
