// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool } from '../kit/common-tools'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { addExecutionTool, importCsvTool, tableSettingsTool } from '../ledger-tables/ledger-tools'
import { CloseDialog } from '../ledger-tables/CloseDialog'
import { positionColumnSpecs, positionFields } from './positions-columns'
import { PositionsBody } from './PositionsBody'

// 仓位：目录「表格」组的「仓位」（ATAS X 新小部件 › 表格 › 仓位，#237）。列见 positions-columns.tsx。

export const positionsSpec: PanelSpec = {
  kind: 'positions',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.settingsTitle / tabs 还是 string（各面板规格一起搬迁时改成描述符）
  settingsTitle: '表格',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上：tabs 的名字还是 string
  tabs: [['trading', '交易']],
  fields: positionFields,
  columns: positionColumnSpecs,
  tools: [groupTool, addExecutionTool, importCsvTool, tableSettingsTool],
  Body: PositionsBody,
  dialogs: { ...LEDGER_DIALOGS, close: CloseDialog },
  status: () => 'ready',
}
