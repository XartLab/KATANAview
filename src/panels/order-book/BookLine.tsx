// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useRef } from 'react'
import { X } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import { bookPress } from './book-trading'
import { type DomAction } from '../ledger-tables/click-orders'
import type { MineCell } from '../kit/market/dom-model'
import { heatColor, sizeStyle, totalWidth } from './heat-colors'
import { useValueFlash } from '@katana-ui/react'
import { formatDelta, type DomRow } from '../kit/market/dom-model'
import type { Settings } from '../kit/types'
import type { BookFrame } from './book-model'

export type BookFormat = {
  trade: {
    account: string | undefined
    step: number
    forceStop: boolean
    act: (action: DomAction) => void
    mine: Map<number, MineCell>
  } | null
  price: (value: number) => string
  amount: (value: number) => string
  columns: { id: string; label: string }[]
  notes: Map<number, string>
  settings: Settings
}

export function BookLine({
  row,
  side,
  frame,
  format,
  marked,
  linkedHover = false,
  onPick,
  onHover,
}: {
  row: DomRow
  side: 'bid' | 'ask'
  frame: BookFrame
  format: BookFormat
  marked: boolean
  linkedHover?: boolean
  onPick: () => void
  onHover?: (price: number | null) => void
}) {
  const { price, amount, settings, columns, notes } = format
  const trade = format.trade
  const mine = trade?.mine.get(row.index)
  const press = useRef<ReturnType<typeof bookPress> | null>(null)
  const account = useRef<string | undefined>(undefined)
  const size = side === 'bid' ? row.bidLevel : row.askLevel
  const total = side === 'bid' ? row.bid : row.ask
  const pull = frame.pullStack?.[side].get(row.index) ?? 0
  const flash = useValueFlash(size, { enabled: !!settings.flash })
  const ratio = frame.maxSize[side] > 0 ? (size ?? 0) / frame.maxSize[side] : 0
  const graduated = !!settings.graduated
  const bar = sizeStyle(ratio, Number(settings.barWidth), Number(settings.barOpacity), graduated)
  const tone =
    settings.heatmap && size !== null && frame.heat ? heatColor(String(settings.heatTheme), size, frame.heat) : null
  const showSize = settings.bars === 'single' || settings.bars === 'both'
  const showTotal = settings.bars === 'total' || settings.bars === 'both'
  const number = (n: number | null | undefined) => (n == null ? '' : amount(n))
  const content = (id: string) => {
    switch (id) {
      case 'price':
        return price(row.price)
      case 'size':
        return number(size)
      case 'total':
        return size == null ? '' : number(total)
      case 'last':
        return number(row.last?.amount)
      case 'delta':
        return row.delta == null ? '' : formatDelta(row.delta)
      case 'combined':
        return row.combined
          ? [number(row.combined.change), number(row.combined.traded)].filter(Boolean).join(' / ')
          : ''
      case 'profile':
        return number(row.volume)
      case 'footprint':
        return row.volume == null ? '' : [number(row.sells) || '0', number(row.buys) || '0'].join(' × ')
      case 'note':
        return notes.get(row.index) ?? ''
      case 'bidLevel':
      case 'askLevel':
      case 'buys':
      case 'sells':
      case 'volume':
      case 'inside':
      case 'above':
      case 'below':
      case 'change':
        return number(row[id])
      default:
        return ''
    }
  }
  const big = Number(settings.big) > 0 && (size ?? 0) >= Number(settings.big)
  const cellStyle = (id: string) => {
    if (id === side + 'Level' && tone) return { backgroundColor: 'color-mix(in srgb, ' + tone + ' 60%, transparent)' }
    if (!graduated) return undefined
    if (id === 'price' && size === null) return { opacity: 0.4 }
    if (id === 'size')
      return { opacity: big ? 1 : bar.text, fontSize: 'calc(var(--ob-font) + ' + (ratio * 2 - 1) + 'px)' }
    return undefined
  }
  const cells = columns.map(({ id, label }) => ({ id, label, value: content(id) }))
  return (
    <div
      role="row"
      className="kc-ob-row"
      data-empty={size == null || undefined}
      data-big={big || undefined}
      data-marked={marked || undefined}
      data-linked-hover={linkedHover || undefined}
      data-ticks={trade ? row.index * trade.step : undefined}
      onPointerEnter={onHover ? () => onHover(row.price) : undefined}
      onClick={trade ? undefined : onPick}
      onContextMenu={
        trade
          ? (e) => {
              e.preventDefault()
              e.stopPropagation()
            }
          : undefined
      }
      onPointerDown={
        trade
          ? (e) => {
              if (e.button !== 0 && e.button !== 2) return

              e.currentTarget.setPointerCapture(e.pointerId)
              account.current = trade.account
              press.current = bookPress(
                { x: e.clientX, y: e.clientY },
                frame,
                side,
                row.index * trade.step,
                e.button === 2 || trade.forceStop,
                mine?.ids,
              )
            }
          : undefined
      }
      onLostPointerCapture={() => {
        press.current = null
      }}
      onPointerCancel={() => {
        press.current = null
      }}
      onPointerMove={(e) => {
        press.current?.move({ x: e.clientX, y: e.clientY })
        onHover?.(row.price)
      }}
      onPointerUp={(e) => {
        const start = press.current
        press.current = null
        if (!start || !trade || account.current !== trade.account || start.ticks !== row.index * trade.step) return
        const action = start.release({ x: e.clientX, y: e.clientY }, () => {
          const target = e.currentTarget.ownerDocument
            .elementFromPoint(e.clientX, e.clientY)
            ?.closest<HTMLElement>('.kc-ob-row')
          if (!target || target.closest('.kc-order-book') !== e.currentTarget.closest('.kc-order-book')) return null
          return Number(target.dataset.ticks)
        })
        if (action) trade.act(action)
      }}
      title={
        settings.tips
          ? cells
              .filter((c) => c.value)
              .map((c) => c.label + ' ' + c.value)
              .join(' · ')
          : undefined
      }
    >
      {showTotal && total !== null && frame.maxTotal > 0 && (
        <i className="kc-ob-bar kc-ob-total" style={{ width: totalWidth(total, frame.maxTotal) + '%' }} />
      )}
      {showSize && size !== null && (
        <i
          className="kc-ob-bar kc-ob-size"
          style={{
            width: bar.width,
            opacity: bar.alpha,
          }}
        />
      )}
      {/* OpenMarket 盘口（2026-12-22）左边依次标记方向、热力与挂撤方向，三者独立。 */}
      {graduated && (
        <i
          className="kc-ob-heat"
          style={{ backgroundColor: 'var(--ob-tone)', insetBlock: 3, opacity: 0.18, borderRadius: '0 2px 2px 0' }}
        />
      )}
      {tone && <i className="kc-ob-heat" style={{ backgroundColor: tone, width: 6, borderRadius: '0 2px 2px 0' }} />}
      {settings.pullStack !== false && size !== null && pull !== 0 && frame.maxChange > 0 && (
        <i
          className="kc-ob-heat"
          style={{
            left: 7,
            backgroundColor: pull > 0 ? 'var(--ob-bid)' : 'var(--ob-ask)',
            opacity: 0.3 + 0.55 * Math.sqrt(Math.abs(pull) / frame.maxChange),
          }}
        />
      )}
      {cells.map(({ id, value }) => (
        <span
          key={id === 'size' ? id + flash.key : id}
          role="cell"
          data-col={id}
          className={id === 'size' ? 'k-live-flash' : undefined}
          data-flash={id === 'size' ? (flash.flash ?? undefined) : undefined}
          style={cellStyle(id)}
        >
          {id === 'profile' && row.volume != null && frame.maxVolume > 0 && (
            <i className="kc-ob-bar" style={{ width: (row.volume / frame.maxVolume) * 100 + '%' }} />
          )}
          {value}
        </span>
      ))}
      {trade && mine && (
        <div
          className="kc-ob-mine"
          onPointerDown={(e) => {
            if ((e.target as Element).closest('button')) e.stopPropagation()
          }}
        >
          {amount(mine.buy + mine.sell)}
          <IconButton label={t`撤该档`} onClick={() => trade.act({ type: 'cancel', ids: mine.ids, seq: 0 })}>
            <X />
          </IconButton>
        </div>
      )}
    </div>
  )
}
