// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { SCAN_INTERVALS, ScriptScreenerBody } from './ScriptScreenerBody'

// 脚本扫描：目录「研究」组（照 TradingView Pine Screener，#1993）。拿一份脚本扫一张自选列表，按脚本的输出过滤；
// 扫描在本机服务里跑同一份 WASM 运行时（决策记录 2026-11-15「脚本策略接口」）。品种集、脚本、周期、条件在面板上改，设置页里不列。

const fields = (): FieldSpec[] => [
  { key: 'list', label: t`品种集`, tab: 'view', type: 'text', default: '', maxLength: 64 },
  { key: 'script', label: t`脚本`, tab: 'view', type: 'text', default: '', maxLength: 80 },
  {
    key: 'interval',
    label: t`周期`,
    tab: 'view',
    type: 'enum',
    default: 'D',
    options: SCAN_INTERVALS.map((value) => [value, value] as const),
  },
  { key: 'conditions', label: t`条件`, tab: 'view', type: 'text', default: '[]', maxLength: 4000 },
]

export const scriptScreenerSpec: PanelSpec = {
  kind: 'scriptScreener',
  settingsTitle: msg`脚本扫描`,
  tabs: [],
  get fields() {
    return fields()
  },
  tools: [],
  Body: ScriptScreenerBody,
  status: () => 'ready',
}
