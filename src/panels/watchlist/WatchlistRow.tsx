// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { productName, venueById } from '@katanaview/market'
import { Bell, Flag, StickyNote, X } from 'lucide-react'
import type { DragEvent, MouseEvent } from 'react'
import { translateText } from '../../i18n/translate-message'
import { AssetIcon } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { VenueLogo } from '../../ui/VenueLogo'
import { MARKET_LETTER, formatPrice, tickSplit, type ColumnId, type WatchRow } from '../kit/watchlist-model'
import { flagName } from '../kit/watchlist-name'
import type { FlagColor } from '../kit/watchlists'
import type { Flash, Tick } from './use-price-flash'
import { cell } from './watchlist-cells'

// 自选的一行（从 WatchlistTable 拆出来，行为不变）。两种样子：标准行（照 TradingView 自选不开 Table view 时的样子，
// 用户 2026-11-11 给的截图）：一行两层，左边旗标、圆图标、代码在上名称在下，右边现价在上、涨跌额与涨跌幅在下，选中的行是一圈描边；
// 表格行：一格一列。

export type WatchlistRowProps = {
  row: WatchRow
  /** aria-rowindex。 */
  index: number
  domId: string
  selected: boolean
  isCursor: boolean
  isOpened: boolean
  fired: boolean
  dragging: boolean
  /** 刚被品种搜索窗加进来或「去到」的行：亮 500 ms。 */
  found: boolean
  mark: 'before' | 'after' | null
  flash: Flash | undefined
  /** 最近一次价格变动（现价尾数着色）。 */
  tick: Tick | undefined
  onFlashDone: (ref: string) => void
  /** 生效的告警条数。 */
  bells: number
  flag: FlagColor | null
  note: string | undefined
  standard: boolean
  showLogo: boolean
  /** 表格行品种一格写名称（照 TradingView 的 SYMBOL DISPLAY › Name）：目录里只有基础币与计价币，名称写成「BTC / USDT」。 */
  byName: boolean
  comfortable: boolean
  /** 显示着的列（id）。 */
  columns: readonly { id: string }[]
  canDrag: boolean
  onClick: (event: MouseEvent, ref: string) => void
  onDragStart: (event: DragEvent<HTMLElement>, ref: string) => void
  onDragEnd: () => void
  onDragOver: (event: DragEvent<HTMLElement>, target: { ref: string }) => void
  onDrop: (event: DragEvent<HTMLElement>, target: { ref: string }) => void
  onRemove: (ref: string) => void
}

/** 现价：最近一次变动里变了的尾数按涨跌着色，留到下一次变动（照 TradingView，见 tickSplit）。 */
function PriceText({ text, row, tick }: { text: string; row: WatchRow; tick: Tick | undefined }) {
  if (!tick || !row.data) return text
  const [same, changed] = tickSplit(formatPrice(tick.from, row.precision), text)
  if (changed === '') return text
  return (
    <>
      {same}
      <span className={`kc-wl-tick is-${tick.up ? 'up' : 'down'}`}>{changed}</span>
    </>
  )
}

export function WatchlistRow(props: WatchlistRowProps) {
  const {
    row,
    index,
    selected,
    flash,
    tick,
    bells,
    flag: rowFlag,
    note,
    standard,
    showLogo,
    byName,
    comfortable,
    columns,
  } = props
  const done = props.onFlashDone
  const venue = row.venue ? venueById(row.venue) : undefined
  const classes = [
    'kc-wl-row',
    selected ? 'is-selected' : '',
    props.isCursor ? 'is-cursor' : '',
    props.isOpened ? 'is-opened' : '',
    props.fired ? 'is-fired' : '',
    props.found ? 'is-found' : '',
    props.dragging ? 'is-dragging' : '',
    props.mark ? `is-drop-${props.mark}` : '',
  ]
    .filter(Boolean)
    .join(' ')
  const rowProps = {
    id: props.domId,
    'data-ref': row.ref,
    role: 'row',
    'aria-rowindex': index,
    'aria-selected': selected,
    draggable: props.canDrag,
    onClick: (event: MouseEvent) => props.onClick(event, row.ref),
    onDragStart: (event: DragEvent<HTMLElement>) => props.onDragStart(event, row.ref),
    onDragEnd: props.onDragEnd,
    onDragOver: (event: DragEvent<HTMLElement>) => props.onDragOver(event, { ref: row.ref }),
    onDrop: (event: DragEvent<HTMLElement>) => props.onDrop(event, { ref: row.ref }),
  }
  const removeButton = (
    <button
      type="button"
      tabIndex={-1}
      className="kc-wl-remove"
      aria-label={t`从列表移除：${row.code}`}
      title={t({ message: '从列表移除', context: 'tooltip' })}
      draggable={false}
      onClick={(event) => {
        event.stopPropagation()
        props.onRemove(row.ref)
      }}
    >
      <X aria-hidden="true" />
    </button>
  )
  const noteMark = note !== undefined && (
    <span className="kc-wl-note" title={note}>
      <StickyNote aria-hidden="true" />
      <span className="kc-visually-hidden">{t`有笔记`}</span>
    </span>
  )

  if (standard) {
    const price = cell(row, 'price')
    const amount = cell(row, 'changeAbs')
    const change = cell(row, 'change')
    const flashClass = flash ? ` is-flash-${flash.up ? 'up' : 'down'}` : ''
    const described = [
      row.base && row.quote ? `${row.base} / ${row.quote}` : null,
      row.product ? translateText(productName(row.product)) : null,
      venue ? translateText(venue.name) : row.venue,
    ]
      .filter(Boolean)
      .join(' · ')
    return (
      <div {...rowProps} className={`${classes} is-card`}>
        <div role="gridcell" className="kc-wl-card-symbol" title={described}>
          <span className={`kc-wl-card-flag${rowFlag ? ` is-flag-${rowFlag}` : ''}`} aria-hidden="true">
            {rowFlag && <Flag />}
          </span>
          {showLogo && (
            <span className="kc-wl-logo">
              {row.base ? <AssetIcon base={row.base} size={24} /> : <span className="kc-wl-logo-blank" />}
            </span>
          )}
          <span className="kc-wl-card-name">
            <span className="kc-wl-card-code">
              <b>{byName && row.base && row.quote ? `${row.base} / ${row.quote}` : row.code}</b>
              <Badges instrument={row} />
              {noteMark}
              {bells > 0 && (
                <span
                  className="kc-wl-bell"
                  title={t({ message: `${plural(bells, { other: '# 条提醒生效中' })}`, context: 'tooltip' })}
                >
                  <Bell aria-hidden="true" />
                  {bells}
                  <span className="kc-visually-hidden"> {t`${plural(bells, { other: '条提醒' })}`}</span>
                </span>
              )}
            </span>
            <small>{described}</small>
          </span>
          {removeButton}
        </div>
        <div role="gridcell" className="kc-wl-card-quote">
          <span
            key={flash?.seq}
            className={`kc-wl-card-last kc-wl-value${flashClass}`}
            onAnimationEnd={flash ? () => done(row.ref) : undefined}
          >
            <PriceText text={price.text} row={row} tick={tick} />
          </span>
          <span className={`kc-wl-card-change${change.tone ? ` is-${change.tone}` : ''}`}>
            <span>{amount.text}</span>
            <span>{change.text}</span>
          </span>
        </div>
      </div>
    )
  }

  return (
    <div {...rowProps} className={classes}>
      {columns.map((column) => {
        const columnId = column.id as ColumnId
        if (columnId === 'symbol') {
          const details = [
            row.code,
            venue ? translateText(venue.name) : row.venue,
            row.product ? translateText(productName(row.product)) : null,
            row.quote ? t`计价 ${row.quote}` : null,
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <div key={column.id} role="gridcell" className="kc-wl-symbol" title={details}>
              {showLogo && (
                <span className="kc-wl-logo">
                  {row.base ? (
                    <AssetIcon base={row.base} size={comfortable ? 22 : 18} />
                  ) : (
                    <span className="kc-wl-logo-blank" />
                  )}
                  {venue && (
                    <span className="kc-wl-venue-mark">
                      <VenueLogo venue={venue} size={comfortable ? 11 : 9} />
                    </span>
                  )}
                </span>
              )}
              <span className="kc-wl-name">
                <span className="kc-wl-pair">
                  <span className="kc-wl-pair-text">
                    {row.base && row.quote ? (
                      byName ? (
                        <b>{`${row.base} / ${row.quote}`}</b>
                      ) : (
                        <>
                          <b>{row.base}</b>
                          {row.quote}
                        </>
                      )
                    ) : (
                      <b>{row.code}</b>
                    )}
                    <Badges instrument={row} />
                    {row.members && (
                      <i
                        className="kc-wl-merged"
                        title={t({
                          message: `${plural(row.members.length, { other: '合并了 # 个市场' })}`,
                          context: 'tooltip',
                        })}
                      >
                        ×{row.members.length}
                      </i>
                    )}
                  </span>
                  {row.product && (
                    <>
                      <i className="kc-wl-type" aria-hidden="true">
                        {MARKET_LETTER[row.product]}
                      </i>
                      <span className="kc-visually-hidden">{translateText(productName(row.product))}</span>
                    </>
                  )}
                  {rowFlag && (
                    <span className={`kc-wl-flag is-flag-${rowFlag}`} title={flagName(rowFlag)}>
                      <Flag aria-hidden="true" />
                      <span className="kc-visually-hidden">{flagName(rowFlag)}</span>
                    </span>
                  )}
                  {noteMark}
                  {bells > 0 && (
                    <span
                      className="kc-wl-bell"
                      title={t({ message: `${plural(bells, { other: '# 条提醒生效中' })}`, context: 'tooltip' })}
                    >
                      <Bell aria-hidden="true" />
                      {bells}
                      <span className="kc-visually-hidden"> {t`${plural(bells, { other: '条提醒' })}`}</span>
                    </span>
                  )}
                </span>
                {comfortable && <small>{venue ? translateText(venue.name) : (row.venue ?? '')}</small>}
              </span>
              {/* 悬停出的移除钮（照 TradingView 自选行悬停的 ×，tradingview.com/chart，2026-11-11 实操）：相对整行绝对定位，不占列；
                  只移这一行。键盘走 Delete，所以不进 Tab 顺序。 */}
              {removeButton}
            </div>
          )
        }
        const { text, tone, title } = cell(row, columnId)
        const flashClass = columnId === 'price' && flash ? ` is-flash-${flash.up ? 'up' : 'down'}` : ''
        return (
          <div key={column.id} role="gridcell" className={`kc-wl-num${tone ? ` is-${tone}` : ''}`} title={title}>
            <span
              key={columnId === 'price' ? flash?.seq : undefined}
              className={`kc-wl-value${flashClass}`}
              onAnimationEnd={flash ? () => done(row.ref) : undefined}
            >
              {columnId === 'price' ? <PriceText text={text} row={row} tick={tick} /> : text}
            </span>
          </div>
        )
      })}
    </div>
  )
}
