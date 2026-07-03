'use client'

// K线画廊：单根 OHLC 卡片（移植自 OpenTerminalUI CandlestickGallery，
// 保留文本 OHLC 结构，另加一根迷你 SVG 蜡烛；CN 约定红涨绿跌）

import type { CandleGalleryItem } from '@/lib/viz-data'
import styles from './viz.module.css'

function MiniCandle({ item, bullish }: { item: CandleGalleryItem; bullish: boolean }) {
  const H = 56
  const span = item.high - item.low || 1
  const y = (v: number) => 4 + ((item.high - v) / span) * (H - 8)
  const bodyTop = y(Math.max(item.open, item.close))
  const bodyBot = y(Math.min(item.open, item.close))
  const color = bullish ? 'var(--term-up)' : 'var(--term-down)'
  return (
    <svg width={16} height={H} viewBox={`0 0 16 ${H}`} className={styles.candleSvg} aria-hidden="true">
      <line x1={8} y1={y(item.high)} x2={8} y2={y(item.low)} style={{ stroke: color }} strokeWidth={1} />
      <rect
        x={3}
        y={bodyTop}
        width={10}
        height={Math.max(1, bodyBot - bodyTop)}
        style={{ fill: bullish ? color : 'transparent', stroke: color }}
        strokeWidth={1}
      />
    </svg>
  )
}

export function CandlestickGallery({ data }: { data: CandleGalleryItem[] }) {
  if (!data.length) return <div className={styles.empty}>暂无K线数据</div>
  return (
    <div className={styles.scroll}>
      <div className={styles.candleGrid}>
        {data.slice(0, 8).map((item) => {
          const bullish = item.close >= item.open
          return (
            <div key={item.label} className={`${styles.card} ${styles.candleCard}`}>
              <MiniCandle item={item} bullish={bullish} />
              <div>
                <div className={`${styles.cardLabel} md-typescale-label-small`}>
                  {item.label} {item.name}
                </div>
                <div
                  className={`${styles.candleOhlc} md-typescale-body-small ${bullish ? 'value-up' : 'value-down'}`}
                >
                  开 {item.open} 高 {item.high}
                  <br />
                  低 {item.low} 收 {item.close}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
