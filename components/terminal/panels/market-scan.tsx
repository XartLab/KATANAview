'use client'

import { useMemo, useState } from 'react'
import type { Quote } from '@/lib/market-data'
import { buildMarketScan } from '@/lib/short-term-market'
import { PanelShell } from '../panel-shell'

type Direction = 'up' | 'down'

export function MarketScanPanel({ quotes, onClose }: { quotes: readonly Quote[]; onClose?: () => void }) {
  const [direction, setDirection] = useState<Direction>('up')
  const rows = useMemo(() => buildMarketScan(quotes, direction).slice(0, 12), [quotes, direction])
  return (
    <PanelShell icon="bolt" title="快涨快跌扫描" hint={`${rows.length} 个结果`} metadata="实时快照" status="SYNTHETIC FIXTURE · SNAPSHOT" onClose={onClose} density="dense" bodyClassName="market-scan-body">
      <div className="market-scan-toolbar" role="group" aria-label="扫描方向">
        <button type="button" className={direction === 'up' ? 'is-active' : ''} onClick={() => setDirection('up')}>快速上涨</button>
        <button type="button" className={direction === 'down' ? 'is-active' : ''} onClick={() => setDirection('down')}>快速下跌</button>
      </div>
      <div className="market-scan-list" role="list" aria-label={direction === 'up' ? '快速上涨列表' : '快速下跌列表'}>
        {rows.length === 0 ? <p className="market-scan-empty">当前快照无匹配标的</p> : rows.map((row) => (
          <div className="market-scan-row" key={row.symbol} role="listitem">
            <span><strong>{row.symbol}</strong><small>{row.name}</small></span>
            <span className={row.changePct >= 0 ? 'value-up' : 'value-down'}>{row.changePct >= 0 ? '+' : ''}{row.changePct.toFixed(2)}%</span>
            <small>{(row.volume / 1_000_000).toFixed(1)}M</small>
          </div>
        ))}
      </div>
    </PanelShell>
  )
}

export const MARKET_SCAN_SPEC = {
  type: 'marketscan',
  component: MarketScanPanel,
  meta: { label: '快涨快跌扫描', icon: 'bolt', w: 4, h: 10, minW: 3, minH: 6, lane: { tier: 'WARM', transport: 'amarket', mode: 'SNAPSHOT' } },
  commands: ['SCAN'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
} as const
