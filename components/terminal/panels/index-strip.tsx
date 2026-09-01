'use client'

import type { IndexQuote } from '@/lib/market-data'
import { buildIndexStrip } from '@/lib/short-term-market'
import { PanelShell } from '../panel-shell'

function Sparkline({ series, positive }: { series: readonly number[]; positive: boolean }) {
  if (series.length < 2) return <span className="index-strip-unavailable">NO SERIES</span>
  const min = Math.min(...series)
  const range = Math.max(...series) - min || 1
  const points = series.map((value, index) => `${(index / (series.length - 1)) * 100},${100 - ((value - min) / range) * 100}`).join(' ')
  return <svg className="index-strip-sparkline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points={points} className={positive ? 'is-up' : 'is-down'} /></svg>
}

export function IndexStripPanel({ indices, seriesBySymbol, onClose }: { indices: readonly IndexQuote[]; seriesBySymbol: ReadonlyMap<string, readonly number[]>; onClose?: () => void }) {
  const items = buildIndexStrip(indices, seriesBySymbol)
  return (
    <PanelShell icon="show_chart" title="指数条带" hint={`${items.length} 个指数`} metadata="市场基准" status="SNAPSHOT" onClose={onClose} density="dense" bodyClassName="index-strip-body">
      <div className="index-strip-grid" role="list" aria-label="指数行情">
        {items.map((item) => {
          const positive = item.changePct >= 0
          return (
            <article className="index-strip-item" key={item.symbol} role="listitem">
              <div className="index-strip-heading"><span>{item.name}</span><strong className={positive ? 'value-up' : 'value-down'}>{positive ? '+' : ''}{item.changePct.toFixed(2)}%</strong></div>
              <div className="index-strip-value">{item.price.toLocaleString('zh-CN')}</div>
              <Sparkline series={item.series} positive={positive} />
            </article>
          )
        })}
      </div>
    </PanelShell>
  )
}

export const INDEX_STRIP_SPEC = {
  type: 'indexstrip',
  component: IndexStripPanel,
  meta: { label: '指数条带', icon: 'show_chart', w: 12, h: 8, minW: 6, minH: 5, lane: { tier: 'WARM', transport: 'amarket', mode: 'SNAPSHOT' } },
  commands: ['IDX'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
} as const
