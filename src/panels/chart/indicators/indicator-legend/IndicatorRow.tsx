// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { AgentMark } from '../../../../ui/AgentMark'
import { LayerActions } from './LayerActions'
import type { IndicatorRowModel, LegendRowActions } from './legend-contract'
import { LegendValues } from './LegendValues'

/** 图例里的一个指标：名字照 TradingView（短名 + 参数），后面是各条线在十字线那根的值（用线的颜色）；悬停出设置 / 眼睛 / 移除。 */
export function IndicatorRow({ row, actions }: { row: IndicatorRowModel; actions: LegendRowActions }) {
  const { t } = useLingui()
  const shown = row.values
  let values: ReactNode = null
  // 值关了（设置 › 状态栏）只留名字；原因（还不能算、没有主动买卖）不是值，照写。
  if (shown.kind === 'note') values = <span className="kc-legend-note">{shown.text}</span>
  else if (!row.showValues) values = null
  else if (shown.kind === 'empty') values = <span className="kc-legend-kv">—</span>
  else if (shown.kind === 'values')
    values = (
      <>
        {shown.values.map((value) => (
          <span
            key={value.key}
            className="kc-legend-kv"
            style={{ color: value.color }}
            title={value.title}
            data-hover-key={value.key}
          >
            {value.text}
          </span>
        ))}
        {shown.note && <span className="kc-legend-note">{shown.note}</span>}
      </>
    )
  return (
    <div
      className={`kc-legend-row${row.hidden ? ' is-hidden' : ''}${row.background ? ' has-bg' : ''}`}
      style={row.background ? { background: row.background } : undefined}
      data-hover-layer={row.id}
    >
      <span title={row.fullName}>{row.title}</span>
      {row.agent && (
        <AgentMark agent={row.agent.agent} at={row.agent.at} what="layer" onVerify={() => actions.onVerify(row.id)} />
      )}
      {values && <LegendValues>{values}</LegendValues>}
      <LayerActions id={row.id} hidden={row.hidden} settings={t`指标设置`} scriptId={row.scriptId} actions={actions} />
    </div>
  )
}
