// SPDX-License-Identifier: AGPL-3.0-only
import { BookVenues } from '../kit/market/book-venues'
import { usePanelTrading } from '../ledger-tables/use-panel-trading'
import { useStopKey } from '../ledger-tables/use-stop-key'
import { mineByIndex } from '../ledger-tables/click-orders'
import { currentRendering, useThemeRevision } from '../../styles/appearance'
import { followTheme } from '../kit/market/follow-theme'
import { useLingui } from '@lingui/react/macro'
import { pricePrecision } from '@katanaview/market/rules'
import { parseDec } from '@katanaview/ledger'
import { Eraser, ChevronsUp, ChevronsDown } from 'lucide-react'
import { useCallback, useContext, useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react'
import { BookControls } from './BookControls'
import { BookTicker } from './BookTicker'
import { bookCenters } from './book-commands'
import { IconButton } from '../../ui/IconButton'
import { resolveColumns } from '../kit/config'
import { columnLabel } from '../kit/table/label-text'
import { DropdownTool } from '../kit/toolbar/MenuEntries'
import { resolveGrouping, priceDecimals } from '../kit/toolbar/grouping'
import { formatAmount, type DomRow } from '../kit/market/dom-model'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { BookTrade } from './BookTrade'
import { BookSide } from './BookSide'
import { useHoverPrice } from '../kit/use-hover-price'
import { useBook, type Source } from './use-book'

import { ladderWindow, useLadderRange } from '../kit/market/use-ladder-range'

export function LiveBook({ ctx, resolved }: { ctx: PanelContext; resolved: Source }) {
  // 字号跟全局文字大小走：改了要重渲染。
  useThemeRevision()
  const { t } = useLingui()
  const [height, setHeight] = useState(0)
  const raw = ctx.settings
  const { textScale } = currentRendering()
  const vertical = raw.layout !== 'split' && raw.mode === 'both'
  const axisLink = useLadderRange(ctx, vertical)
  const rowHeight = Math.max(Number(raw.rowHeight), Math.round(Number(raw.fontSize) * textScale))
  const capacity = Math.max(1, Math.floor(height / rowHeight / (vertical ? 2 : 1)))
  const count = Math.min(capacity, Math.trunc(Number(raw.levels)) || capacity)
  const linked = ladderWindow(axisLink.range, resolved.instrument.tickSize, count * 2)
  const s: typeof raw = linked ? { ...raw, emptyLevels: true, fixedCenter: false } : raw
  const { instrument, quote } = resolved
  const {
    tick,
    step: normalStep,
    options,
  } = resolveGrouping(instrument.tickSize, quote?.last ?? null, Number(s.grouping))
  const step = linked?.step ?? normalStep
  const [cursor, setCursor] = useState<{ shift: number; index: number | null; key: string } | null>(null)
  const axis = [step, s.mode, s.layout, s.fixedCenter, s.emptyLevels].join('/')
  const offset = cursor?.key === axis ? cursor.shift : 0
  const anchor = cursor?.key === axis ? cursor.index : null
  const [markedTicks, mark] = useState<number | null>(null)
  const marked = markedTicks === null ? null : Math.round(markedTicks / step)
  const viewport = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const middle = useRef<HTMLDivElement>(null)
  const { frame, clear, offline } = useBook(resolved, s, step, count, offset, anchor, linked?.top)
  const last = frame?.midPrice ?? frame?.last?.price
  const direction = frame?.direction
  const hasData = !!frame && (frame.asks.length > 0 || frame.bids.length > 0)
  const recenter = () => {
    setCursor(null)
    if (linked) axisLink.center(last ?? quote?.last)
  }
  const centerCommand = useEffectEvent(recenter)
  useEffect(() => {
    const id = ctx.instance.id
    bookCenters.set(id, () => centerCommand())
    return () => {
      bookCenters.delete(id)
    }
  }, [ctx.instance.id])
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    // 回中箭头比中间价行矮，切换时不把省出的空间计成新的一档，避免来回抖动。
    let centerHeight = middle.current?.offsetHeight ?? 0
    const resize = new ResizeObserver(() => {
      if (middle.current && !middle.current.dataset.away) centerHeight = middle.current.offsetHeight
      setHeight(el.clientHeight - centerHeight)
    })
    resize.observe(el)
    if (middle.current) resize.observe(middle.current)
    return () => resize.disconnect()
  }, [hasData, vertical])
  useEffect(() => {
    if (!offset || !s.autoCenter) return
    const timer = setTimeout(() => setCursor(null), Number(s.autoCenter) * 1000)
    return () => clearTimeout(timer)
  }, [offset, s.autoCenter, cursor])
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns)
    .filter((c) => c.visible && !c.id.startsWith('dom_'))
    .map((c) => ({ ...c, label: columnLabel(ctx.spec.columns, c.id) ?? c.id }))
  const decimals = priceDecimals(tick, pricePrecision(instrument), step)
  const digits = Number(s.digits)
  const places = digits < 0 ? (parseDec(String(instrument.qtyStep))?.decimalPlaces() ?? null) : digits
  const amount = (v: number) =>
    s.abbreviate && s.graduated && Math.abs(v) >= 1000
      ? (v / (Math.abs(v) >= 1e9 ? 1e9 : Math.abs(v) >= 1e6 ? 1e6 : 1000)).toFixed(digits < 0 ? 2 : digits) +
        (Math.abs(v) >= 1e9 ? 'B' : Math.abs(v) >= 1e6 ? 'M' : 'K')
      : s.abbreviate && !s.graduated
        ? formatAmount(v, { abbreviate: true, digits })
        : places === null
          ? String(Number(v.toPrecision(12)))
          : v.toFixed(places)
  const price = (v: number) => v.toFixed(decimals)
  const notes = new Map<number, string>()
  for (const pair of String(s.notes).split(/[;；]/)) {
    const [key, value] = pair.split('=')
    if (key?.trim() && value?.trim() && Number.isFinite(Number(key)))
      notes.set(Math.round(Number(key) / (step * tick)), value.trim())
  }
  const symbol = resolved.symbol
  const { linkedPrice, publish: publishHover } = useHoverPrice(ctx, symbol)
  const hoveringBook = useRef(false)
  const handleRowHover = useCallback(
    (price: number | null) => {
      hoveringBook.current = price !== null
      publishHover(price)
    },
    [publishHover],
  )
  const clearRowHover = useCallback(() => {
    if (!hoveringBook.current) return
    hoveringBook.current = false
    publishHover(null)
  }, [publishHover])
  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      if (!hoveringBook.current) return
      const box = viewport.current
      if (!box || (e.target instanceof Node && !box.contains(e.target))) {
        clearRowHover()
      }
    }
    window.addEventListener('pointermove', onWindowPointerMove, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove, { capture: true })
      hoveringBook.current = false
    }
  }, [clearRowHover])
  const aggregate = useContext(BookVenues)
  const enabled = s.view === 'book' && !aggregate && s.click === 'trade'
  const trading = usePanelTrading(ctx, symbol, instrument, quote?.last ?? null)
  const root = useRef<HTMLDivElement>(null)
  const forceStop = useStopKey(enabled, root)
  const format = {
    columns,
    price,
    amount,
    notes,
    settings: s,
    trade: enabled
      ? { account: trading.account?.id, step, forceStop, act: trading.act, mine: mineByIndex(trading.marks, step) }
      : null,
  }
  const scroll = (shift: number) => {
    if (!frame || shift === 0) {
      recenter()
      return
    }
    const clipped = Math.max(frame.minOffset, Math.min(frame.maxOffset, shift))
    const index =
      vertical && !s.fixedCenter && s.emptyLevels && frame.bestIndex !== null ? frame.bestIndex + clipped : null
    setCursor(clipped ? { shift: clipped, index, key: axis } : null)
  }
  const move = (by: number) => {
    if (linked) return axisLink.pan(by * linked.unit)
    if (!frame) return
    setCursor((old) => {
      const prev = old?.key === axis ? old : null
      const priceAnchor =
        vertical && !s.fixedCenter && s.emptyLevels && frame.bestIndex != null ? frame.bestIndex : null
      const from = priceAnchor !== null && prev?.index != null ? prev.index - priceAnchor : (prev?.shift ?? 0)
      const shift = Math.min(frame.maxOffset, Math.max(frame.minOffset, from + by))
      return shift ? { shift, index: priceAnchor === null ? null : priceAnchor + shift, key: axis } : null
    })
  }
  const pick = (r: DomRow) => {
    if (s.click === 'mark') mark(marked === r.index ? null : r.index * step)
    if (s.click === 'center' && frame) {
      if (linked) return axisLink.center(r.price)
      const rows = frame.asks.includes(r) ? frame.asks : frame.bids
      const pos = rows.indexOf(r)
      if (pos >= 0) {
        const shift =
          vertical && !s.fixedCenter
            ? frame.offset + count - (rows === frame.asks ? pos + 1 : frame.asks.length + pos)
            : rows === frame.asks
              ? Math.max(0, frame.offset) + pos
              : Math.min(0, frame.offset) - pos
        scroll(Math.min(frame.maxOffset, Math.max(frame.minOffset, shift)))
      }
    }
  }
  const scale = (by: number) => {
    const value = options[options.indexOf(normalStep) + by]
    if (value !== undefined) {
      if (linked) ctx.dispatch({ type: 'set', key: 'linkPriceAxis', value: false })
      ctx.dispatch({ type: 'set', key: 'grouping', value })
      scroll(0)
    }
  }
  // 价格梯一格一格移动。保留 Shift 横向滚动和浏览器 Ctrl 缩放。
  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!event.deltaY || event.shiftKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const by = Math.sign(event.deltaY)
    if (event.altKey) scale(by)
    else move(-by)
  })
  useEffect(() => {
    const el = grid.current
    if (!el) return
    const handle = (event: WheelEvent) => wheel(event)
    el.addEventListener('wheel', handle, { passive: false })
    return () => el.removeEventListener('wheel', handle)
  }, [hasData])
  const referenceColumns = s.graduated && columns.map((c) => c.id + c.width).join('/') === 'price125/size125/total80'
  const colors = followTheme(s)
  const style = {
    '--ob-grid': referenceColumns
      ? 'minmax(0,1fr) minmax(0,1fr) 80px'
      : columns.map((c) => 'minmax(0,' + c.width + 'fr)').join(' '),
    '--ob-row':
      (s.graduated && !s.levels && height > 0 ? Math.max(rowHeight, height / count / (vertical ? 2 : 1)) : rowHeight) +
      'px',
    '--ob-font': Math.round(Number(s.fontSize) * textScale) + 'px',
    '--ob-last': Math.round(Number(s.lastSize) * textScale) + 'px',
    '--ob-bid': colors.bidColor || 'var(--bid)',
    '--ob-ask': colors.askColor || 'var(--ask)',
    '--ob-text': 'var(--ink-100)',
    '--ob-bg': colors.background || 'var(--kc-book-ground)',
    '--ob-opacity': Number(s.barOpacity) / 100,
    '--ob-big': s.highlight || 'var(--signal-orange)',
    '--ob-line': (s.line ? s.lineWidth : 0) + 'px solid ' + (s.lineColor || 'var(--line-100)'),
    '--ob-min': columns.length * Math.max(1, Number(s.fontSize)) * textScale * 4 + 'px',
  } as CSSProperties
  const [showSpread, rotate] = useState(false)
  const cycle = !!(s.view === 'book' && s.rotate && s.share && s.spread && frame?.spread != null)
  useEffect(() => {
    if (!cycle) return
    // OpenMarket 订单簿 route-utils（2026-12-22）副行每 3 秒轮换。
    const timer = setInterval(() => rotate((value) => !value), 3000)
    return () => clearInterval(timer)
  }, [cycle])
  const share = frame?.share
  const away = vertical && !s.fixedCenter && frame && Math.abs(frame.offset) >= count ? Math.sign(frame.offset) : 0
  const balance =
    share == null ? null : (
      <span className="kc-ob-share">
        {t`失衡`} {(share * 100).toFixed(1)}% {t`买`} · {((1 - share) * 100).toFixed(1)}% {t`卖`}
      </span>
    )
  const mid = (
    <div
      ref={middle}
      className="kc-ob-mid"
      data-away={away || undefined}
      data-side={direction}
      data-center={!!s.center}
    >
      {away ? (
        <IconButton label={t`回到最新价`} onClick={() => scroll(0)}>
          {away > 0 ? <ChevronsDown /> : <ChevronsUp />}
        </IconButton>
      ) : (
        last != null && (
          <strong key={last} data-side={direction}>
            {last.toFixed(Math.max(2, pricePrecision(instrument)))}{' '}
            {direction === 'buy' ? '▲' : direction === 'sell' ? '▼' : ''}
          </strong>
        )
      )}
      {!away && (
        <div key={String(cycle && showSpread)}>
          {s.share && (!cycle || !showSpread) && balance}
          {s.spread && (!cycle || showSpread) && frame?.spread != null && (
            <span>
              {t`价差`} {frame.spread.toFixed(Math.max(2, pricePrecision(instrument)))}{' '}
              {frame.midPrice ? '(' + ((100 * frame.spread) / frame.midPrice).toFixed(3) + '%)' : ''}
            </span>
          )}
        </div>
      )}
    </div>
  )
  const header = (
    <div role="row" className="kc-ob-cols">
      {columns.map((c) => (
        <span key={c.id} role="columnheader" data-col={c.id}>
          {c.label}
        </span>
      ))}
    </div>
  )
  const linkedMatch = (() => {
    if (!frame || linkedPrice === null) return null
    const maxGap = step * tick * 1.0001
    let best: { side: 'ask' | 'bid'; index: number; gap: number } | null = null
    for (const row of frame.asks) {
      const gap = Math.abs(row.price - linkedPrice)
      if (gap <= maxGap && (!best || gap < best.gap)) best = { side: 'ask', index: row.index, gap }
    }
    for (const row of frame.bids) {
      const gap = Math.abs(row.price - linkedPrice)
      if (gap <= maxGap && (!best || gap < best.gap)) best = { side: 'bid', index: row.index, gap }
    }
    return best
  })()
  const common = { format, marked, pick, onHover: handleRowHover }
  return (
    <div
      ref={root}
      className="kc-order-book"
      style={style}
      data-hover={!!s.hover}
      data-split={s.layout === 'split' && s.mode === 'both'}
    >
      {s.view === 'book' && (
        <BookControls ctx={ctx} linkedStep={linked?.step}>
          <DropdownTool
            title={t`回中与成交统计`}
            label={<Eraser />}
            entries={[
              { type: 'item', label: t`回到中间`, onSelect: () => scroll(0) },
              { type: 'separator' },
              { type: 'item', label: t`清除当前成交`, onSelect: () => clear('trades') },
              { type: 'item', label: t`恢复成交`, onSelect: () => clear('restore') },
              { type: 'item', label: t`清除挂单增减`, onSelect: () => clear('changes') },
              { type: 'item', label: t`重置成交分布`, onSelect: () => clear('reset') },
            ]}
          />
        </BookControls>
      )}
      {s.view === 'book' && !!s.ticker && <BookTicker key={resolved.source.id} resolved={resolved} />}
      {offline ? (
        <PanelState tag={t`未连接`} title={t`订单簿连接已断开`} />
      ) : !frame ? (
        <PanelState tag={t`加载中`} title={t`正在等订单簿`} />
      ) : !hasData ? (
        <PanelState tag={t`暂无数据`} title={t`当前没有挂单`} />
      ) : (
        <div className="kc-ob-scroll">
          <div
            className="kc-ob-grid"
            ref={grid}
            role="table"
            aria-label={t`订单簿`}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Home') scroll(0)
              else if (e.key === 'ArrowUp') move(1)
              else if (e.key === 'ArrowDown') move(-1)
              else if (e.key === '+' || e.key === '=') scale(1)
              else if (e.key === '-') scale(-1)
              else return
              e.preventDefault()
            }}
          >
            {s.header && (
              <div className="kc-ob-head">
                {header}
                {s.layout === 'split' && s.mode === 'both' && header}
              </div>
            )}
            <div
              className="kc-ob-viewport"
              ref={viewport}
              data-fixed={(vertical && !!s.fixedCenter) || undefined}
              onPointerLeave={clearRowHover}
            >
              {vertical ? (
                <>
                  <BookSide
                    {...common}
                    frame={frame}
                    side="ask"
                    linkedIndex={linkedMatch?.side === 'ask' ? linkedMatch.index : null}
                  />
                  {mid}
                  <BookSide
                    {...common}
                    frame={frame}
                    side="bid"
                    linkedIndex={linkedMatch?.side === 'bid' ? linkedMatch.index : null}
                  />
                </>
              ) : (
                <>
                  {mid}
                  <div className="kc-ob-split">
                    {s.mode !== 'asks' && (
                      <BookSide
                        {...common}
                        frame={frame}
                        side="bid"
                        linkedIndex={linkedMatch?.side === 'bid' ? linkedMatch.index : null}
                      />
                    )}
                    {s.mode !== 'bids' && (
                      <BookSide
                        {...common}
                        frame={frame}
                        side="ask"
                        linkedIndex={linkedMatch?.side === 'ask' ? linkedMatch.index : null}
                      />
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {enabled && <BookTrade ctx={ctx} symbol={symbol} trading={trading} base={instrument.base} />}
    </div>
  )
}
