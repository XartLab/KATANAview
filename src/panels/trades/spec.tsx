// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool } from '../kit/common-tools'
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
import { TradesBody } from './TradesBody'

// 交易：目录「表格」组的「交易」（ATAS X 新小部件 › 表格 › 交易，#237）。列见 trades-columns.tsx。
// 工具条的「台账」菜单里有整库导出、导入、重置（#237 决定）；有 Agent 补录的待确认批次时，左边出现「待确认」。

export const tradesSpec: PanelSpec = {
  kind: 'trades',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.settingsTitle / tabs 还是 string（各面板规格一起搬迁时改成描述符）
  settingsTitle: '表格',
  tabs: [],
  fields: tradeFields,
  columns: tradeColumnSpecs,
  tools: [groupTool, pendingTool, addExecutionTool, importCsvTool, dataTool, tableSettingsTool],
  Body: TradesBody,
  dialogs: LEDGER_DIALOGS,
  status: () => 'ready',
}
