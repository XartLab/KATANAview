// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'
import { ReconcileBody } from './ReconcileBody'

// 对账与盈亏结构（#1952，产品稿「对账与盈亏结构」）：KATANA 自有面板。数据全从台账来；改动只有三个视图设置，走 panelAction。

export const reconcileSpec: PanelSpec = {
  kind: 'reconcile',
  settingsTitle: msg`对账`,
  tabs: [['view', msg({ message: '视图', context: '设置页签' })]],
  fields: [
    {
      key: 'window',
      label: msg`时间窗`,
      tab: 'view',
      type: 'enum',
      default: 'day',
      options: [
        ['day', msg`今日`],
        ['week', msg`本周`],
        ['month', msg`本月`],
      ],
    },
    {
      key: 'page',
      label: msg`页`,
      tab: 'view',
      type: 'enum',
      default: 'structure',
      options: [
        ['structure', msg`盈亏结构`],
        ['list', msg`对账列表`],
      ],
    },
    {
      key: 'account',
      label: msg`账户`,
      tab: 'view',
      type: 'enum',
      default: 'auto',
      options: [['auto', msg`自动（第一个交易所账户）`]],
      accounts: 'unarchived',
    },
  ],
  Body: ReconcileBody,
  dialogs: { ...LEDGER_DIALOGS },
  status: () => 'ready',
}
