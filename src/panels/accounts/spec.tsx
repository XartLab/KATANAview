// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { lazyBody, lazyDialog } from '../kit/lazy-body'
import { groupTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { addExecutionTool, importCsvTool, tableSettingsTool, privacyTool } from '../ledger-tables/ledger-tools'
import { accountColumnSpecs, accountFields } from './accounts-columns'

// 账户：目录「表格」组的「账户」（ATAS X 新小部件 › 表格 › 账户，#237）。列和隐私开关见 accounts-columns.tsx。

export const accountsSpec: PanelSpec = {
  kind: 'accounts',
  settingsTitle: msg`表格`,
  tabs: [],
  fields: accountFields,
  columns: accountColumnSpecs,
  tools: [groupTool, privacyTool, addExecutionTool, importCsvTool, tableSettingsTool],
  Body: lazyBody(() => import('./AccountsBody'), 'AccountsBody'),
  dialogs: {
    ...LEDGER_DIALOGS,
    position: lazyDialog(() => import('./AccountPositionDialog'), 'AccountPositionDialog'),
    brackets: lazyDialog(() => import('./OrderBracketsDialog'), 'OrderBracketsDialog'),
    fillCheck: lazyDialog(() => import('../ledger-tables/FillCheckDialog'), 'FillCheckDialog'),
    // 持仓提醒（#3067）：仓位页底下的「设持仓提醒…」打开。
    lots: lazyDialog(() => import('../ledger-tables/LotRemindersDialog'), 'LotRemindersDialog'),
  },
  // 台账不要连接；浮动盈亏才要行情，没有行情那一格写「—」。
  status: () => 'ready',
}
