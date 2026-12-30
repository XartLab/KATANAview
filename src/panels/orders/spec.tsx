// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { lazyBody } from '../kit/lazy-body'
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
  tools: regularTools([groupTool, addExecutionTool, importCsvTool, tableSettingsTool]),
  Body: lazyBody(() => import('./OrdersBody'), 'OrdersBody'),
  dialogs: LEDGER_DIALOGS,
  status: () => 'ready',
  // 新成交会改委托的状态：哪个账户的都算（面板不按账户筛灯，#2291）。
  attention: anyOf('fill'),
}
