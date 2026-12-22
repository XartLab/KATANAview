// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { segmentTool } from '../kit/toolbar/common-tools'
import type { PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'

const DataPanelBody = lazyBody(() => import('./DataPanelBody'), 'DataPanelBody')

// 数据（#2377）：本地仓库里每个数据集的来源、覆盖、缺口与最近取数，缺口旁有「重新取」；按配置接的数据源只列声明。
// 「体检」页（#2787）：A 股日 K 自检、停牌、分钟缺口与批量重取。切页是设置 page（工具条上的分段按钮），不进设置窗（view 不在 tabs 里）。
// 「盘后」页（#2998）：A 股盘后管道的状态、各阶段进度、运行记录与「现在跑」。

const PAGES = [
  ['datasets', msg`数据集`],
  ['health', msg`体检`],
  ['close', msg`盘后`],
] as const

export const dataStatusSpec: PanelSpec = {
  kind: 'dataStatus',
  settingsTitle: msg`数据`,
  tabs: [],
  fields: [{ key: 'page', label: msg`页`, tab: 'view', type: 'enum', default: 'datasets', options: PAGES }],
  tools: [segmentTool('page', msg`页`, PAGES)],
  Body: DataPanelBody,
  status: () => 'ready',
}
