// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { standsOn, type Cells } from '../terrain-model'
import { reliefOf, ticksOf, type Scale } from './map-model'

const BANDS = 90

/** 左边的竖尺：刻度是净盈亏，旁边一层层的短线是全部结果落在哪；越长，落在那儿的组数越多。 */
export function Altitude({ cells, scale, net }: { cells: Cells; scale: Scale; net: number | null }) {
  const { t, i18n } = useLingui()
  const bands = useMemo(() => {
    const counts = new Array<number>(BANDS).fill(0)
    for (const cell of cells)
      if (standsOn(cell)) counts[Math.min(BANDS - 1, Math.floor(reliefOf(cell.net, scale) * BANDS))]!++
    const most = Math.max(1, ...counts)
    return counts.map((count) => count / most)
  }, [cells, scale])
  const top = (value: number) => `${(1 - reliefOf(value, scale)) * 100}%`
  const zero = scale.low < 0 && scale.high > 0
  return (
    <div className="kc-altitude" aria-hidden="true">
      <div>
        {bands.map((part, index) =>
          part > 0 ? (
            <i
              key={index}
              data-pnl={scale.low + ((index + 0.5) / BANDS) * (scale.high - scale.low) > 0 ? 'up' : 'down'}
              style={{ bottom: `${(index / BANDS) * 100}%`, width: `${4 + part * 34}px` }}
            />
          ) : null,
        )}
        {ticksOf(scale).map((value, index) => (
          <span key={value} data-long={index % 2 === 0 || undefined} style={{ top: top(value) }}>
            {index % 2 === 0 && Math.abs(value) > scale.step / 2
              ? i18n.number(value, { maximumFractionDigits: 1 })
              : ''}
          </span>
        ))}
        {zero && (
          <span data-zero="" style={{ top: top(0) }}>
            {t`保本`}
          </span>
        )}
        {net !== null && <b style={{ transform: `translateY(${top(net)})` }} />}
      </div>
    </div>
  )
}
