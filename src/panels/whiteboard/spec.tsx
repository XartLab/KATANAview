// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { groupTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const WhiteboardBody = lazyBody(() => import('./WhiteboardBody'), 'WhiteboardBody')

// 研究白板（#319 的第一步）：无限画布，人和 AI 都能放东西；AI 的内容先是建议，人接受后才算数。内容与规则见 WhiteboardBody.tsx。
// 工具条只有联动（给「贴品种便签」取品种）；没有设置项。

export const whiteboardSpec: PanelSpec = {
  kind: 'whiteboard',
  settingsTitle: msg`研究白板`,
  tabs: [],
  fields: [],
  tools: [groupTool],
  Body: WhiteboardBody,
  status: () => 'ready',
}
