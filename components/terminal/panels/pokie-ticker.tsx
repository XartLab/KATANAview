'use client'

import { useEffect, useMemo, useState } from 'react'
import type { NewsItem, Quote } from '@/lib/market-data'
import {
  buildPokieTickerFixture,
  filterPokieTickerEvents,
  POKIE_TICKER_ALL,
  POKIE_TICKER_CATEGORIES,
  type PokieTickerCategory,
  type PokieTickerEvent,
} from '@/lib/pokie-ticker'
import { SENTIMENT_LABEL } from '@/lib/terminal-data'
import type { PanelSpec } from '@/lib/panel-spec'
import { PanelShell } from '../panel-shell'

type Props = {
  quote?: Quote
  news: NewsItem[]
  onClose?: () => void
}

function formatPrice(value: number | undefined): string {
  return value == null ? '—' : value.toFixed(2)
}

function eventClass(event: PokieTickerEvent): string {
  return `pokie-event-${event.impact}`
}

function pricePoint(candle: { low: number; high: number; close: number }, index: number, count: number, min: number, max: number) {
  const x = count <= 1 ? 50 : (index / (count - 1)) * 100
  const y = max === min ? 50 : 38 - ((candle.close - min) / (max - min)) * 34
  return `${x.toFixed(2)},${y.toFixed(2)}`
}

function EventDetails({ event }: { event: PokieTickerEvent }) {
  return (
    <div className="pokie-details" aria-label="事件详情">
      <div className="pokie-detail-heading">
        <span className={`pokie-impact ${eventClass(event)}`}>{SENTIMENT_LABEL[event.sentiment]}</span>
        <span className="pokie-detail-category">{event.category}</span>
        <span className="pokie-detail-source">{event.source} · {event.time}</span>
      </div>
      <p className="pokie-detail-headline">{event.headline}</p>
      <div className="pokie-price-range md-typescale-label-small">
        <span>关联价格区间</span>
        <b>{event.priceRange ? `${formatPrice(event.priceRange.low)} – ${formatPrice(event.priceRange.high)}` : '暂无对应 K 线'}</b>
        {event.priceChangePct != null && (
          <b className={event.priceChangePct >= 0 ? 'value-up' : 'value-down'}>
            {event.priceChangePct >= 0 ? '+' : ''}{event.priceChangePct.toFixed(2)}%
          </b>
        )}
      </div>
      <span className="pokie-provenance md-typescale-label-small">
        FIXTURE · 序号映射 · 非真实事件日期
      </span>
    </div>
  )
}

function PriceSequence({
  candles,
  events,
  selectedId,
  onSelect,
}: {
  candles: { low: number; high: number; close: number }[]
  events: PokieTickerEvent[]
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  if (candles.length === 0) return <div className="pokie-empty" role="status">暂无可用价格序列</div>

  const lows = candles.map((candle) => candle.low)
  const highs = candles.map((candle) => candle.high)
  const min = Math.min(...lows)
  const max = Math.max(...highs)
  const points = candles.map((candle, index) => pricePoint(candle, index, candles.length, min, max)).join(' ')

  return (
    <div
      className="pokie-chart-wrap"
      aria-label="价格序列与事件标记"
      style={{ position: 'relative', minHeight: 180, overflow: 'hidden' }}
    >
      <svg
        className="pokie-price-chart"
        viewBox="0 0 100 40"
        role="img"
        aria-label="FIXTURE 价格序列"
        style={{ display: 'block', width: '100%', height: 180 }}
      >
        <polyline points={points} fill="none" stroke="var(--md-sys-color-primary)" strokeWidth="0.7" vectorEffect="non-scaling-stroke" />
      </svg>
      {events.map((event) => {
        if (event.candleIndex == null || event.candleIndex < 0 || event.candleIndex >= candles.length) return null
        const candle = candles[event.candleIndex]
        const x = candles.length <= 1 ? 50 : (event.candleIndex / (candles.length - 1)) * 100
        const y = max === min ? 50 : 5 + ((max - candle.high) / (max - min)) * 80
        return (
          <button
            type="button"
            className={`pokie-marker ${eventClass(event)}`}
            key={event.id}
            style={{
              left: `${x}%`,
              top: `${y}%`,
              position: 'absolute',
              transform: 'translate(-50%, -50%)',
              border: 0,
              padding: 0,
              background: 'transparent',
              color: event.impact === 'positive'
                ? 'var(--term-up)'
                : event.impact === 'negative'
                  ? 'var(--term-down)'
                  : 'var(--md-sys-color-outline)',
              cursor: 'pointer',
            }}
            aria-label={`锁定事件：${event.headline}`}
            aria-pressed={selectedId === event.id}
            onClick={() => onSelect(event.id)}
          >
            <span aria-hidden="true">●</span>
          </button>
        )
      })}
      <span className="pokie-chart-source">FIXTURE · 序号映射</span>
    </div>
  )
}

export function PokieTickerPanel({ quote, news, onClose }: Props) {
  const [category, setCategory] = useState<PokieTickerCategory>(POKIE_TICKER_ALL)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  useEffect(() => {
    queueMicrotask(() => {
      setCategory(POKIE_TICKER_ALL)
      setSelectedId(null)
    })
  }, [quote?.symbol])

  const fixture = useMemo(
    () => buildPokieTickerFixture(quote?.symbol ?? '', '1M', quote?.price ?? 0, news),
    [news, quote?.price, quote?.symbol],
  )
  const events = useMemo(
    () => filterPokieTickerEvents(fixture.events, category),
    [category, fixture.events],
  )

  useEffect(() => {
    if (selectedId && !fixture.events.some((event) => event.id === selectedId)) {
      queueMicrotask(() => setSelectedId(null))
    }
  }, [fixture.events, selectedId])

  const selectedEvent = events.find((event) => event.id === selectedId) ?? null
  const toggleSelected = (id: string) => setSelectedId((current) => current === id ? null : id)

  return (
    <PanelShell
      icon="timeline"
      title={`事件驱动 · ${quote?.symbol ?? '未知品种'}`}
      hint="PokieTicker Web"
      onClose={onClose}
      headerExtra={<span className="pokie-source-badge">FIXTURE</span>}
      bodyClassName="pokie-body"
    >
      {!quote ? (
        <div className="pokie-empty" role="status">暂无可用交易品种</div>
      ) : (
        <>
          <div className="pokie-toolbar" role="group" aria-label="事件类别筛选">
            {POKIE_TICKER_CATEGORIES.map((item) => (
              <md-filled-tonal-button
                key={item}
                class={`pokie-filter ${category === item ? 'is-active' : ''}`}
                aria-pressed={category === item}
                onClick={() => setCategory(item)}
              >
                {item}
              </md-filled-tonal-button>
            ))}
          </div>

          <PriceSequence candles={fixture.candles} events={events} selectedId={selectedId} onSelect={toggleSelected} />

          <div className="pokie-event-heading">
            <span className="md-typescale-label-medium">事件脉络</span>
            <span className="pokie-event-count md-typescale-label-small">{events.length} 条 fixture 事件</span>
          </div>

          {events.length === 0 ? (
            <div className="pokie-empty" role="status">
              当前品种没有可用 fixture 价格序列或事件；切换到已有品种查看数据。
            </div>
          ) : (
            <md-list class="pokie-event-list" aria-label="事件列表">
              {events.map((event) => (
                <md-list-item
                  type="button"
                  key={event.id}
                  class={`pokie-event-row ${selectedId === event.id ? 'is-selected' : ''}`}
                  aria-pressed={selectedId === event.id}
                  onClick={() => toggleSelected(event.id)}
                >
                  <md-icon slot="start" className={`pokie-event-indicator ${eventClass(event)}`} aria-hidden="true">fiber_manual_record</md-icon>
                  <span slot="headline" className="pokie-event-title">{event.headline}</span>
                  <span slot="supporting-text" className="pokie-event-meta">{event.category} · {event.source} · {event.time}</span>
                  <span slot="trailing-supporting-text" className={`pokie-event-change ${event.priceChangePct == null ? '' : event.priceChangePct >= 0 ? 'value-up' : 'value-down'}`}>
                    {event.priceChangePct == null ? '—' : `${event.priceChangePct >= 0 ? '+' : ''}${event.priceChangePct.toFixed(1)}%`}
                  </span>
                </md-list-item>
              ))}
            </md-list>
          )}

          {selectedEvent && <EventDetails event={selectedEvent} />}
          <p className="pokie-disclaimer md-typescale-label-small">
            情绪与事件解释是本地 fixture hypothesis，仅供参考，不构成投资建议。
          </p>
        </>
      )}
    </PanelShell>
  )
}

export const POKIE_TICKER_SPEC: PanelSpec<'pokieticker'> = {
  type: 'pokieticker',
  component: PokieTickerPanel,
  meta: {
    label: '事件驱动',
    icon: 'timeline',
    w: 6,
    h: 13,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['POKIE', 'WHY'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}
