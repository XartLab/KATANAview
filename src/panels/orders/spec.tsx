// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { Download } from 'lucide-react'
import { ToolButton } from '../kit/toolbar/PanelToolbar'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const OrderReportDialog = lazyDialog(() => import('./OrderReportDialog'), 'OrderReportDialog')
import { todayField, regularTools } from '../kit/today-view'
import { groupTool } from '../kit/toolbar/common-tools'
import { anyOf } from '../kit/attention'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { addExecutionTool, importCsvTool, tableSettingsTool } from '../ledger-tables/ledger-tools'
import { orderColumnSpecs, orderFields } from '../ledger-tables/orders-columns'

// 订单：目录「表格」组的「订单」（ATAS X 新小部件 › 表格 › 订单，#237）。列见 orders-columns.tsx。

export const ordersSpec: PanelSpec = {
  kind: 'orders',
  settingsTitle: msg`表格`,
  tabs: [],
  fields: [...orderFields, todayField],
  columns: orderColumnSpecs,
  tools: regularTools([
    groupTool,
    addExecutionTool,
    importCsvTool,
    {
      id: 'orderReport',
      label: msg`导出订单报告`,
      side: 'right',
      render: (ctx) => (
        <ToolButton
          label={t`导出订单报告`}
          title={t`导出所选账户的全部订单记录`}
          onClick={() => ctx.openPanelDialog('orderReport')}
        >
          <Download />
        </ToolButton>
      ),
      menu: (ctx) => ({ type: 'item', label: t`导出订单报告…`, onSelect: () => ctx.openPanelDialog('orderReport') }),
    },
    tableSettingsTool,
  ]),
  Body: lazyBody(() => import('./OrdersBody'), 'OrdersBody'),
  dialogs: { ...LEDGER_DIALOGS, orderReport: OrderReportDialog },
  status: () => 'ready',
  // 新成交会改委托的状态：哪个账户的都算（面板不按账户筛灯，#2291）。
  attention: anyOf('fill'),
}
