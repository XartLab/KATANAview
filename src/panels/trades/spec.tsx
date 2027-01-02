// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { Download } from 'lucide-react'
import { todayField, regularTools } from '../kit/today-view'
import { groupTool } from '../kit/toolbar/common-tools'
import { anyOf } from '../kit/attention'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import type { PanelSpec, ToolSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import {
  addExecutionTool,
  dataTool,
  importCsvTool,
  pendingTool,
  tableSettingsTool,
} from '../ledger-tables/ledger-tools'
import { tradeColumnSpecs, tradeFields } from '../ledger-tables/trades-columns'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const ExportCsvDialog = lazyDialog(() => import('./ExportCsvDialog'), 'ExportCsvDialog')

const TradesBody = lazyBody(() => import('./TradesBody'), 'TradesBody')

// 交易：目录「表格」组的「交易」（ATAS X 新小部件 › 表格 › 交易，#237）。列见 trades-columns.tsx。
// 工具条的「台账」菜单里有整库导出、导入、重置（#237 决定）；「导出 CSV」按账户导出全部成交（ExportCsvDialog）；有 Agent 补录的待确认批次时，左边出现「待确认」。

/** 导出 CSV：按账户导出台账里的全部成交，对话框里选账户与区间、先看行数再下载。 */
const exportCsvTool: ToolSpec = {
  id: 'exportCsv',
  label: msg`导出 CSV`,
  side: 'right',
  render: (ctx) => (
    <ToolButton
      label={t`导出 CSV`}
      title={t({ message: '导出 CSV：按账户导出台账里的全部成交', context: 'tooltip' })}
      onClick={() => ctx.openPanelDialog('exportCsv')}
    >
      <Download />
    </ToolButton>
  ),
  menu: (ctx) => ({ type: 'item', label: t`导出 CSV…`, onSelect: () => ctx.openPanelDialog('exportCsv') }),
}

export const tradesSpec: PanelSpec = {
  kind: 'trades',
  settingsTitle: msg`表格`,
  tabs: [],
  fields: [...tradeFields, todayField],
  columns: tradeColumnSpecs,
  tools: regularTools([
    groupTool,
    pendingTool,
    addExecutionTool,
    importCsvTool,
    exportCsvTool,
    dataTool,
    tableSettingsTool,
  ]),
  Body: TradesBody,
  dialogs: { ...LEDGER_DIALOGS, exportCsv: ExportCsvDialog },
  status: () => 'ready',
  // 新成交进这张表：哪个账户的都算（#2291）。
  attention: anyOf('fill'),
}
