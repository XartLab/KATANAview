// SPDX-License-Identifier: AGPL-3.0-only
import { groupTool } from '../kit/common-tools'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { addExecutionTool, importCsvTool, tableSettingsTool } from '../ledger-tables/ledger-tools'
import { orderColumnSpecs, orderFields } from '../ledger-tables/orders-columns'
import { OrdersBody } from './OrdersBody'

// 订单：目录「表格」组的「订单」（ATAS X 新小部件 › 表格 › 订单，#237）。列见 orders-columns.tsx。

export const ordersSpec: PanelSpec = {
  kind: 'orders',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.settingsTitle / tabs 还是 string（各面板规格一起搬迁时改成描述符）
  settingsTitle: '表格',
  tabs: [],
  fields: orderFields,
  columns: orderColumnSpecs,
  tools: [groupTool, addExecutionTool, importCsvTool, tableSettingsTool],
  Body: OrdersBody,
  dialogs: LEDGER_DIALOGS,
  status: () => 'ready',
}
