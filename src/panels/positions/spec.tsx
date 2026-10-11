import { groupTool } from '../kit/common-tools'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { addExecutionTool, importCsvTool, tableSettingsTool } from '../ledger-tables/ledger-tools'
import { positionColumnSpecs, positionFields } from './positions-columns'
import { PositionsBody } from './PositionsBody'

// 仓位：目录「表格」组的「仓位」（ATAS X 新小部件 › 表格 › 仓位，#237）。列见 positions-columns.tsx。

export const positionsSpec: PanelSpec = {
  kind: 'positions',
  settingsTitle: '表格',
  tabs: [],
  fields: positionFields,
  columns: positionColumnSpecs,
  tools: [groupTool, addExecutionTool, importCsvTool, tableSettingsTool],
  Body: PositionsBody,
  dialogs: LEDGER_DIALOGS,
  status: () => 'ready',
}
