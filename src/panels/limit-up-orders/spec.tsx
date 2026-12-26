// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { lazyBody } from '../kit/lazy-body'
import type { PanelSpec } from '../kit/types'
import { LEDGER_DIALOGS } from '../ledger-tables/ledger-dialogs'

const LimitUpBody = lazyBody(() => import('./LimitUpBody'), 'LimitUpBody')

// 打板（#2453）：按规则选票、写草稿、人点确认才下，只进本机 A 股模拟账户。规则与草稿都存在本机服务里，不跟工作区走，所以没有面板设置。

export const limitUpOrdersSpec: PanelSpec = {
  kind: 'limitUpOrders',
  settingsTitle: msg`打板`,
  tabs: [],
  fields: [],
  tools: [],
  Body: LimitUpBody,
  dialogs: { ...LEDGER_DIALOGS },
  // 规则、草稿、模拟账户都在本机服务里；没连上由面板自己写明。
  status: () => 'ready',
}
