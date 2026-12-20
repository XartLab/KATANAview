// SPDX-License-Identifier: AGPL-3.0-only
import { translateText } from '../../i18n/translate-message'
import { useLingui } from '@lingui/react/macro'
import { venueById } from '@katanaview/market/catalog'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Badges } from '../../ui/Badges'
import { VenueLogo } from '../../ui/VenueLogo'
import type { PanelContext } from '../kit/types'
import { formatAmount, formatChange, formatPrice } from '../kit/symbol/watchlist-model'
import type { HotMetric, HotRanked } from './hot-lists'

// 热门榜的表（#464，照 TradingView 自选表打开的热门榜：只读、不能增删、不能排序，名次就是榜单的顺序）。
// 外观与自选的表一样（kc-wl-*）；列：品种、价格、涨跌幅、榜单自己的那一列。点一行、上下键、Enter 都是在联动的图上打开它
// （跟自选一样走 ctx.dispatch 的换品种）。语义是 ARIA grid，焦点停在表上，aria-activedescendant 指着键盘所在的那一行。

const DASH = '—'

function metricText(metric: HotMetric | null, count: (n: number) => string): string {
  if (!metric) return DASH
  switch (metric.kind) {
    case 'amount':
      return formatAmount(metric.value)
    case 'percent':
      return formatChange(metric.value)
    case 'rate':
      return `${metric.value.toFixed(2)}%`
    case 'streak':
      return count(metric.value)
  }
}

export function HotListTable({
  ctx,
  rows,
  metricLabel,
  precisionOf,
  listName,
}: {
  ctx: PanelContext
  rows: readonly HotRanked[]
  metricLabel: string
  /** 一行价格的小数位；null 是按有效数字显示（加密）。 */
  precisionOf: (ref: string) => number | null
  listName: string
}) {
  const { t } = useLingui()
  const id = useId()
  const grid = useRef<HTMLDivElement>(null)
  const opened = ctx.instance.symbol
  const comfortable = ctx.settings.density !== 'compact'
  const standard = ctx.settings.layout === 'standard'
  const [cursor, setCursor] = useState<string | null>(null)
  const order = rows.map((item) => item.row.ref)
  const active = cursor !== null && order.includes(cursor) ? cursor : null
  const rowId = (ref: string) => `${id}-${order.indexOf(ref)}`
  const open = (ref: string) => {
    setCursor(ref)
    ctx.dispatch({ type: 'symbol', symbol: ref })
  }
  const move = (to: number, andOpen: boolean) => {
    const ref = order[Math.min(order.length - 1, Math.max(0, to))]
    if (ref === undefined) return
    setCursor(ref)
    if (andOpen) ctx.dispatch({ type: 'symbol', symbol: ref })
    document.getElementById(rowId(ref))?.scrollIntoView({ block: 'nearest' })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const at = active === null ? -1 : order.indexOf(active)
    switch (event.key) {
      case 'ArrowDown':
        move(at + 1, true)
        break
      case 'ArrowUp':
        move(at < 0 ? 0 : at - 1, true)
        break
      case 'Home':
        move(0, false)
        break
      case 'End':
        move(order.length - 1, false)
        break
      case 'Enter':
        if (active !== null) open(active)
        break
      default:
        return
    }
    event.preventDefault()
  }
  const count = (n: number) => t`${n} 板`
  const template = standard
    ? 'minmax(140px, 180fr) minmax(88px, 110fr) minmax(76px, 90fr)'
    : 'minmax(140px, 180fr) minmax(88px, 110fr) minmax(76px, 90fr) minmax(76px, 100fr)'
  const heads = [t`品种`, t`价格`, t`涨跌幅`, ...(standard ? [] : [metricLabel])]

  return (
    <div
      ref={grid}
      tabIndex={0}
      role="grid"
      aria-label={t`热门榜「${listName}」：上下键挑一行并在图上打开，Enter 打开`}
      aria-rowcount={rows.length + 1}
      aria-activedescendant={active !== null ? rowId(active) : undefined}
      className={`kc-wl-grid kc-hot-grid${comfortable ? '' : ' is-compact'}`}
      data-group={ctx.instance.group ?? ''}
      style={{ gridTemplateColumns: template }}
      onKeyDown={onKeyDown}
    >
      <div role="row" aria-rowindex={1} className="kc-wl-head" hidden={standard}>
        {heads.map((text, index) => (
          <div key={text} role="columnheader" className={`kc-wl-col${index === 0 ? '' : ' is-end'}`}>
            <span>{text}</span>
          </div>
        ))}
      </div>
      {rows.map(({ row, metric }, index) => {
        const venue = row.venue ? venueById(row.venue) : undefined
        const tone =
          row.changePercent === null
            ? undefined
            : row.changePercent > 0
              ? 'up'
              : row.changePercent < 0
                ? 'down'
                : undefined
        const classes = ['kc-wl-row', row.ref === active ? 'is-cursor' : '', row.ref === opened ? 'is-opened' : '']
          .filter(Boolean)
          .join(' ')
        return (
          <div
            key={row.ref}
            id={rowId(row.ref)}
            data-ref={row.ref}
            role="row"
            aria-rowindex={index + 2}
            className={classes}
            onClick={() => {
              open(row.ref)
              grid.current?.focus()
            }}
          >
            <div
              role="gridcell"
              className="kc-wl-symbol"
              title={`${row.name} · ${row.code}${venue ? ` · ${translateText(venue.name)}` : ''}`}
            >
              <span className="kc-hot-rank" aria-hidden="true">
                {index + 1}
              </span>
              {venue && (
                <span className="kc-hot-venue">
                  <VenueLogo venue={venue} size={comfortable ? 16 : 12} />
                </span>
              )}
              <span className="kc-wl-name">
                <span className="kc-wl-pair">
                  <span className="kc-wl-pair-text">
                    <b>{row.name}</b>
                    <Badges instrument={row} />
                  </span>
                </span>
                {comfortable && <small>{row.code}</small>}
              </span>
            </div>
            <div role="gridcell" className="kc-wl-num">
              <span className="kc-wl-value">
                {row.last === null ? DASH : formatPrice(row.last, precisionOf(row.ref))}
              </span>
            </div>
            <div role="gridcell" className={`kc-wl-num${tone ? ` is-${tone}` : ''}`}>
              <span className="kc-wl-value">{row.changePercent === null ? DASH : formatChange(row.changePercent)}</span>
            </div>
            {!standard && (
              <div role="gridcell" className="kc-wl-num">
                <span className="kc-wl-value">{metricText(metric, count)}</span>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
