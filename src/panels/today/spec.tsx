// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { lazyBody } from '../kit/lazy-body'
import { groupTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
export const todaySpec: PanelSpec = {
  kind: 'today',
  settingsTitle: msg`今天怎么样`,
  tabs: [],
  fields: [],
  tools: [groupTool],
  Body: lazyBody(() => import('./TodayBody'), 'TodayBody'),
  status: () => 'ready',
}
