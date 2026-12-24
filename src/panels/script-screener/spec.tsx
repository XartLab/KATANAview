// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { FieldSpec, PanelSpec } from '../kit/types'
import { SCAN_INTERVALS } from './ScriptScreenerBody'
import { lazyBody } from '../kit/lazy-body'

const ScriptScreenerBody = lazyBody(() => import('./ScriptScreenerBody'), 'ScriptScreenerBody')

// 脚本扫描：目录「研究」组（照 TradingView Pine Screener，#1993）。拿一份脚本扫自选列表、涨停池或全市场（股票 / ETF，可选历史交易日），按脚本的输出与数值范围过滤（#2170）；
// 扫描在本机服务里跑同一份 WASM 运行时（决策记录 2026-11-15「脚本策略接口」）。范围、品种集、脚本、周期、交易日、条件、数值范围、评分列与只看前几只在面板上改，设置页里不列。

const fields = (): FieldSpec[] => [
  { key: 'scope', label: t`范围`, tab: 'view', type: 'text', default: 'list', maxLength: 16 },
  { key: 'asset', label: t`品种类型`, tab: 'view', type: 'text', default: 'stock', maxLength: 16 },
  { key: 'asOf', label: t`交易日`, tab: 'view', type: 'text', default: '', maxLength: 10 },
  { key: 'ranges', label: t`数值范围`, tab: 'view', type: 'text', default: '[]', maxLength: 1000 },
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
  // 评分列（空是认名字 score / 评分，「-」是不评分，其余是输出名；输出名最长 64 个字，definition.ts 的 MAX_TITLE，留余量写 80）与只看前几只（空是不截，最多四位：scan-model 的 MAX_TOP 9999）。
  { key: 'score', label: t`评分列`, tab: 'view', type: 'text', default: '', maxLength: 80 },
  { key: 'top', label: t`只看前几只`, tab: 'view', type: 'text', default: '', maxLength: 4 },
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
