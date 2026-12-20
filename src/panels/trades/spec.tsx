// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { groupTool } from '../kit/toolbar/common-tools'
import { anyOf } from '../kit/attention'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import {
  addExecutionTool,
  dataTool,
  importCsvTool,
  pendingTool,
  tableSettingsTool,
} from '../ledger-tables/ledger-tools'
import { tradeColumnSpecs, tradeFields } from '../ledger-tables/trades-columns'
import { lazyBody } from '../kit/lazy-body'

const TradesBody = lazyBody(() => import('./TradesBody'), 'TradesBody')

// 交易：目录「表格」组的「交易」（ATAS X 新小部件 › 表格 › 交易，#237）。列见 trades-columns.tsx。
// 工具条的「台账」菜单里有整库导出、导入、重置（#237 决定）；有 Agent 补录的待确认批次时，左边出现「待确认」。

export const tradesSpec: PanelSpec = {
  kind: 'trades',
  settingsTitle: msg`表格`,
  tabs: [],
  fields: tradeFields,
  columns: tradeColumnSpecs,
  tools: [groupTool, pendingTool, addExecutionTool, importCsvTool, dataTool, tableSettingsTool],
  Body: TradesBody,
  dialogs: LEDGER_DIALOGS,
  status: () => 'ready',
  // 新成交进这张表：哪个账户的都算（#2291）。
  attention: anyOf('fill'),
}
