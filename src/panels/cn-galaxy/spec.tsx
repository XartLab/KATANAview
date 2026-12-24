// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import { groupTool } from '../kit/toolbar/common-tools'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { lazyBody } from '../kit/lazy-body'
import { GROUPINGS, SIZE_METRICS } from './cn-galaxy-model'

const CnGalaxyBody = lazyBody(() => import('./CnGalaxyBody'), 'CnGalaxyBody')

// 全市场星系（#3129）：目录「A 股」组。全市场快照 cn.snapshot 的每只票一个圆，按交易所板块、涨跌档或市值五分位聚团，
// 面积是总市值或成交额，颜色是涨跌（跟涨跌配色走）。图上方读数、图下最强最弱三团与成交额前五，点团聚焦、点股票联动同组面板。
// 功能参照 Arc Pro「Customer galaxy」（uiarc.dev，2026-12-24 读，只看页面）与复盘吧「题材星图」；件是 KatanaUI 的 SymbolGalaxy。
// 分组方式与大小口径在面板上切，存在面板设置里。

const fields = (): FieldSpec[] => [
  {
    key: 'grouping',
    label: t`分组`,
    tab: 'view',
    type: 'enum',
    default: 'exchange',
    options: GROUPINGS.map((id) => [id, id] as const),
  },
  {
    key: 'size',
    label: t`大小`,
    tab: 'view',
    type: 'enum',
    default: 'cap',
    options: SIZE_METRICS.map((id) => [id, id] as const),
  },
]

export const cnGalaxySpec: PanelSpec = {
  kind: 'cnGalaxy',
  settingsTitle: msg`全市场星系`,
  tabs: [],
  get fields() {
    return fields()
  },
  tools: [groupTool],
  Body: CnGalaxyBody,
  status: () => 'ready',
}
