// SPDX-License-Identifier: AGPL-3.0-only
import type { CSSProperties } from 'react'

const CANDLES = [
  [2, 7, 16, true],
  [10, 5, 12, true],
  [18, 6, 14, false],
  [26, 9, 18, false],
  [34, 3, 13, true],
] as const

export function Candles({ up, down }: { up: string; down: string }) {
  return (
    <svg className="kc-onb-candles" viewBox="0 0 40 22" aria-hidden="true">
      {CANDLES.map(([x, top, bottom, rises], index) => (
        <g key={x} style={{ fill: rises ? up : down, '--order': index } as CSSProperties}>
          <rect x={x + 2} y={top - 3} width="1" height={bottom - top + 6} />
          <rect x={x} y={top} width="5" height={bottom - top} />
        </g>
      ))}
    </svg>
  )
}
