// SPDX-License-Identifier: AGPL-3.0-only
import { useId } from 'react'
import type { DomRow } from '../kit/market/dom-model'
import { totalWidth } from './heat-colors'
import type { BookFrame } from './book-model'
import { BookLine, type BookFormat } from './BookLine'

export function BookSide({
  frame,
  format,
  side,
  marked,
  linkedIndex = null,
  pick,
  onHover,
}: {
  frame: BookFrame
  format: BookFormat
  side: 'ask' | 'bid'
  marked: number | null
  linkedIndex?: number | null
  pick: (row: DomRow) => void
  onHover?: (price: number | null) => void
}) {
  const rows = side === 'ask' ? frame.asks : frame.bids
  const gradient = useId()
  if (!rows.length) return null
  // OpenMarket 盘口（2026-12-22），阶梯线在两侧共用同一量尺，从远端向盘口中线渐隐。
  const path =
    format.settings.stair && frame.maxTotal > 0
      ? rows
          .map((row, i) => {
            const x = 100 - totalWidth(row[side] ?? 0, frame.maxTotal)
            return (i ? 'H' + x : 'M' + x + ' 0') + 'V' + (i + 1)
          })
          .join(' ')
      : null
  return (
    <div className="kc-ob-side" data-side={side} role="rowgroup">
      {rows.map((row) => (
        <BookLine
          key={row.index}
          row={row}
          frame={frame}
          side={side}
          format={format}
          marked={marked === row.index}
          linkedHover={linkedIndex === row.index}
          onPick={() => pick(row)}
          onHover={onHover}
        />
      ))}
      {path && (
        <svg aria-hidden="true" viewBox={'0 0 100 ' + rows.length} preserveAspectRatio="none" style={{ opacity: 1 }}>
          <defs>
            <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2={rows.length}>
              <stop
                offset="0"
                stopColor="currentColor"
                stopOpacity={side === 'ask' && format.settings.layout !== 'split' ? 1 : 0.5}
              />
              <stop
                offset="1"
                stopColor="currentColor"
                stopOpacity={side === 'ask' && format.settings.layout !== 'split' ? 0.5 : 1}
              />
            </linearGradient>
          </defs>
          <path d={path} vectorEffect="non-scaling-stroke" fill="none" stroke={'url(#' + gradient + ')'} />
        </svg>
      )}
    </div>
  )
}
