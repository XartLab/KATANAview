// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const ObjectTreeBody = lazyBody(() => import('./ObjectTreeBody'), 'ObjectTreeBody')

// 对象树：目录「面板」组（照 OpenMarket Panels › Objects、TradingView 的 Object tree，#633）。没有面板设置；
// 跟哪张图由联动组定（object-tree-model.ts），列表与动作和图表的对象树对话框共用（kit/ObjectTreeList）。

export const objectTreeSpec: PanelSpec = {
  kind: 'objects',
  settingsTitle: msg`对象树`,
  tabs: [],
  fields: [],
  tools: [],
  Body: ObjectTreeBody,
  status: () => 'ready',
}
