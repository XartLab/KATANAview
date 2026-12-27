// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { ChartApi } from '@katanaview/chart'
import { useEffect, useEffectEvent, useState } from 'react'
import { createPortal } from 'react-dom'
import { LiquidationDistance } from '../../ledger-tables/LiquidationDistance'
import { Stale } from '../../ledger-tables/Stale'
import {
  leverageText,
  liquidationHint,
  liquidationText,
  marginText,
  ratioText,
  type PositionRisk,
} from '../../ledger-tables/position-risk'

/** 卡片离线的距离：TP、SL 把手贴着线的上下各一格，不能盖住它们。 */
const HANDLE_GAP = 36

/** 停在仓位线上写出这份仓位的强平价、距离、保证金和保证金率：跟账户页、仓位簿同一份读数。lines 的键是线的 id。 */
export function PositionHover({ api, lines }: { api: ChartApi | null; lines: ReadonlyMap<string, PositionRisk> }) {
  const { t } = useLingui()
  const [at, setAt] = useState<{ id: string; x: number; y: number } | null>(null)
  const move = useEffectEvent((event: PointerEvent, chart: ChartApi) => {
    const box = chart.element.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    // 标签条上的小块（✕、TP、SL）命中的 id 是「线的 id 加后缀」，也算停在这条线上；按着键是在拖，不弹
    const hit = event.buttons === 0 ? chart.hitAt(x, y) : null
    const id = hit === null ? undefined : [...lines.keys()].find((line) => hit === line || hit.startsWith(`${line}:`))
    setAt(id === undefined ? null : { id, x, y })
  })
  useEffect(() => {
    if (!api) return
    const chart = api
    const onMove = (event: PointerEvent) => move(event, chart)
    const leave = () => setAt(null)
    chart.element.addEventListener('pointermove', onMove)
    chart.element.addEventListener('pointerdown', leave)
    chart.element.addEventListener('pointerleave', leave)
    return () => {
      chart.element.removeEventListener('pointermove', onMove)
      chart.element.removeEventListener('pointerdown', leave)
      chart.element.removeEventListener('pointerleave', leave)
    }
  }, [api])
  const risk = at && lines.get(at.id)
  if (!api || !at || !risk) return null
  const right = at.x > api.element.clientWidth / 2
  const below = at.y < 150
  return createPortal(
    <div
      className="kc-position-hover"
      role="tooltip"
      style={{
        [right ? 'right' : 'left']: right ? api.element.clientWidth - at.x + 12 : at.x + 12,
        [below ? 'top' : 'bottom']: below ? at.y + HANDLE_GAP : api.element.clientHeight - at.y + HANDLE_GAP,
      }}
    >
      <dl>
        <dt>{t`强平价`}</dt>
        <dd>
          <Stale at={risk.stoppedAt}>{liquidationText(risk)}</Stale>
        </dd>
        <dt>{t`强平距离`}</dt>
        <dd>
          <LiquidationDistance risk={risk} />
        </dd>
        <dt>{t`保证金`}</dt>
        <dd>{[marginText(risk), leverageText(risk)].filter(Boolean).join(' · ')}</dd>
        <dt>{t`保证金率`}</dt>
        <dd>{ratioText(risk)}</dd>
      </dl>
      <p>{liquidationHint(risk)}</p>
    </div>,
    api.element,
  )
}
