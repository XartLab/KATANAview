// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Segmented } from '../../ui/Segmented'
import type { PanelContext } from '../kit/types'
import { ownerOptions, ownerText, type Owner } from './attribution'

// 订单表、交易表上方的策略筛选：全部 / 每个策略实例 / 手动……，每项带行数。只有一种来源时不画（没有可筛的）。
// 选中的存在面板设置 strategy 里（ctx.dispatch，跟改设置、Agent 的 panelAction 同一条路）。

const ALL = 'all'

export function StrategyBar<Row extends { owner: Owner }>({
  ctx,
  rows,
  value,
}: {
  ctx: PanelContext
  rows: readonly Row[]
  value: string
}) {
  const { t } = useLingui()
  const options = ownerOptions(rows)
  if (options.length < 2) return null
  const current = options.some((option) => option.key === value) ? value : ALL
  return (
    <div className="kc-pb-bar kc-own-bar">
      <span className="kc-pb-bar-label">{t`策略`}</span>
      <Segmented
        size="sm"
        label={t`按策略筛选`}
        value={current}
        options={[
          [ALL, t`全部 ${rows.length}`],
          ...options.map((option) => [option.key, `${ownerText(option.owner)} ${option.count}`] as const),
        ]}
        onValue={(next) => {
          if (next !== '') ctx.dispatch({ type: 'set', key: 'strategy', value: next === ALL ? '' : next })
        }}
      />
    </div>
  )
}
