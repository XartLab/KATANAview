// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const CnWatchRulesBody = lazyBody(() => import('./CnWatchRulesBody'), 'CnWatchRulesBody')

// A 股异动规则（#3038）：目录「量化」组，跟运行中心一起。规则与判定在本机服务里，面板只建、改、看结论；没有面板设置。

export const cnWatchRulesSpec: PanelSpec = {
  kind: 'cnWatchRules',
  settingsTitle: msg`A 股异动规则`,
  tabs: [],
  fields: [],
  tools: [],
  Body: CnWatchRulesBody,
  status: () => 'ready',
}
