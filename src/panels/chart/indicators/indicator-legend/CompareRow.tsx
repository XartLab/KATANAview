// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { translateText } from '../../../../i18n/translate-message'
import { AgentMark } from '../../../../ui/AgentMark'
import { VenueLogo } from '../../../../ui/VenueLogo'
import { LayerActions } from './LayerActions'
import type { CompareRowModel, LegendRowActions } from './legend-contract'
import { LegendValues } from './LegendValues'

/**
 * 比较的品种在图例里一行（照 TradingView 比较品种的图例）：代码（用它的线的颜色）、交易所 logo、十字线那根的收盘价（品种自己的小数位）；
 * 接不上、没数据时写原因。悬停出设置 / 眼睛 / 移除。
 */
export function CompareRow({ row, actions }: { row: CompareRowModel; actions: LegendRowActions }) {
  const { t } = useLingui()
  let values: ReactNode = null
  if (row.note) values = <span className="kc-legend-note">{row.note}</span>
  else if (!row.hidden && row.value !== null) values = <span className="kc-legend-kv">{row.value}</span>
  return (
    <div className={`kc-legend-row is-compare${row.hidden ? ' is-hidden' : ''}`}>
      <b style={{ color: row.color }}>{row.code}</b>
      {row.agent && (
        <AgentMark agent={row.agent.agent} at={row.agent.at} what="layer" onVerify={() => actions.onVerify(row.id)} />
      )}
      {row.venue && (
        <span className="kc-legend-mark" title={translateText(row.venue.name)}>
          <VenueLogo venue={row.venue} size={14} />
        </span>
      )}
      {values && <LegendValues>{values}</LegendValues>}
      <LayerActions id={row.id} hidden={row.hidden} settings={t`设置`} actions={actions} />
    </div>
  )
}
