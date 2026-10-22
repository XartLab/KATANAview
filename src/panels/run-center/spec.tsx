// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelSpec } from '../kit/types'
import { RunCenterBody } from './RunCenterBody'

// 运行中心：目录「量化」组（我们自己的，#409）。先接外部引擎（Nautilus）的实时运行：状态、计划与移动止损、持仓、挂单、成交、停止；
// 回测导入（vectorbt）以后加。没有面板设置。连不连得上引擎由面板自己写在头上，不靠外框的状态。

export const runCenterSpec: PanelSpec = {
  kind: 'runCenter',
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- PanelSpec.settingsTitle 还是 string（各面板规格一起搬迁时改成 msg 描述符）
  settingsTitle: '运行中心',
  tabs: [],
  fields: [],
  tools: [],
  Body: RunCenterBody,
  status: () => 'ready',
}
