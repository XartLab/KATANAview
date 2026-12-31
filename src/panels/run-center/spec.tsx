// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { groupTool } from '../kit/toolbar/common-tools'
import { lazyBody, lazyDialog } from '../kit/lazy-body'

const RunCenterBody = lazyBody(() => import('./RunCenterBody'), 'RunCenterBody')

// 运行中心：目录「量化」组（我们自己的，#409）。先接外部引擎（Nautilus）的实时运行：状态、计划与移动止损、持仓、挂单、成交、停止；
// 回测导入（vectorbt）以后加。没有面板设置。连不连得上引擎由面板自己写在头上，不靠外框的状态。
// 标题栏能选联动组：挂策略时品种先取同组图表的品种。

export const runCenterSpec: PanelSpec = {
  kind: 'runCenter',
  settingsTitle: msg`运行中心`,
  tabs: [],
  fields: [],
  tools: [groupTool],
  Body: RunCenterBody,
  dialogs: {
    trace: lazyDialog(() => import('../ledger-tables/OrderTraceDialog'), 'OrderTraceDialog'),
    fillCheck: lazyDialog(() => import('../ledger-tables/FillCheckDialog'), 'FillCheckDialog'),
  },
  status: () => 'ready',
}
