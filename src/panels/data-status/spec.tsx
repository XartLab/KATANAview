// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { PanelSpec } from '../kit/types'
import { DataStatusBody } from './DataStatusBody'

// 数据（#2377）：本地仓库里每个数据集的来源、覆盖、缺口与最近取数，缺口旁有「重新取」；按配置接的数据源只列声明。没有面板设置。

export const dataStatusSpec: PanelSpec = {
  kind: 'dataStatus',
  settingsTitle: msg`数据`,
  tabs: [],
  fields: [],
  tools: [],
  Body: DataStatusBody,
  status: () => 'ready',
}
