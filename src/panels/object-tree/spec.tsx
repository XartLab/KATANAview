// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelSpec } from '../kit/types'
import { ObjectTreeBody } from './ObjectTreeBody'

// 对象树：目录「面板」组（照 OpenMarket Panels › Objects、TradingView 的 Object tree，#633）。没有面板设置；
// 跟哪张图由联动组定（object-tree-model.ts），列表与动作和图表的对象树对话框共用（kit/ObjectTreeList）。

export const objectTreeSpec: PanelSpec = {
  kind: 'objects',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.settingsTitle 还是 string（各面板规格一起搬迁时改成 msg 描述符）
  settingsTitle: '对象树',
  tabs: [],
  fields: [],
  tools: [],
  Body: ObjectTreeBody,
  status: () => 'ready',
}
