// SPDX-License-Identifier: AGPL-3.0-only
import { dec, ZERO } from '@katanaview/ledger'
import { I18nProvider } from '@lingui/react'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { i18n } from '../../src/i18n/i18n'
import { CostPane } from '../../src/panels/run-center/strategy/CostPane'
import type { CostFill } from '../../src/panels/run-center/strategy/execution-cost'
import { fillKey } from '../../src/panels/run-center/strategy/selection'
import type { BoardFill, StrategyInstance, StrategyView } from '../../src/panels/run-center/strategy/types'
import '../../src/panels/run-center/strategy/views.css'

import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@katana-ui/tokens/tokens.css'
import '../../src/styles/base.css'
import '../../src/ui/ui.css'
import '@katana-ui/react/ui.css'

/**
 * 运行中心「成交与成本」（#1992）的浏览器测试页：一批写死的成交（本机网关的单有到达价、缺基准的、缺规格的），不连任何服务。
 * 用 ?w=460&h=300 调面板宽高，?truncated=1 当作快照被截断；点到成交会在下面写「图上定位到」，真应用里这一步是图表跳到那一刻。
 */
type Spec = {
  id: string
  instrument: string
  side: 'buy' | 'sell'
  bench: string
  basis?: 'mid' | 'last' | 'mark'
  fills: [qty: string, price: string][]
  hasSpec?: boolean
  quote?: string
}
const T0 = Date.UTC(2026, 11, 1, 2, 10)
const SPECS: Spec[] = [
  {
    id: 'C001',
    instrument: 'ETHUSDT-PERP.OKX',
    side: 'sell',
    bench: '3000',
    fills: [
      ['5', '2998.2'],
      ['5', '2998'],
    ],
  },
  {
    id: 'C002',
    instrument: 'ETHUSDT-PERP.OKX',
    side: 'sell',
    bench: '3010',
    fills: [
      ['3', '3008.1'],
      ['3', '3008'],
    ],
  },
  { id: 'C003', instrument: 'ETHUSDT-PERP.OKX', side: 'buy', bench: '3000', fills: [['0.2', '3000.9']] },
  { id: 'C004', instrument: 'ETHUSDT-PERP.OKX', side: 'buy', bench: '3000', fills: [['0.3', '3001.2']] },
  {
    id: 'C005',
    instrument: 'ETHUSDT-PERP.OKX',
    side: 'sell',
    bench: '3005',
    fills: [
      ['4', '3003.2'],
      ['4', '3003'],
    ],
  },
  { id: 'C006', instrument: 'ETHUSDT-PERP.BINANCE', side: 'buy', bench: '3000', fills: [['0.5', '3000.3']] },
  { id: 'C007', instrument: 'ETHUSDT-PERP.BINANCE', side: 'buy', bench: '3000', fills: [['0.4', '2999.9']] },
  {
    id: 'C008',
    instrument: 'ETHUSDT-PERP.OKX',
    side: 'buy',
    bench: '3000',
    fills: [
      ['2', '3001.5'],
      ['2', '3001.4'],
    ],
  },
  { id: 'C009', instrument: 'ETHUSDT-PERP.OKX', side: 'buy', bench: '3000', basis: 'last', fills: [['0.3', '3000.6']] },
  { id: 'C010', instrument: 'ETHUSDT-PERP.OKX', side: 'buy', bench: '3000', basis: 'last', fills: [['0.3', '3000.9']] },
  { id: 'M001', instrument: 'ETHUSDT-PERP.OKX', side: 'buy', bench: '', fills: [['1', '3002']] },
  { id: 'S001', instrument: 'XRPUSDT-PERP.OKX', side: 'buy', bench: '0.5', hasSpec: false, fills: [['100', '0.5003']] },
]

function build(mixedFees: boolean) {
  const costFills: CostFill[] = []
  const board: BoardFill[] = []
  SPECS.forEach((spec, index) => {
    spec.fills.forEach(([qty, price], at) => {
      const notional = dec(qty).times(price)
      const fill: BoardFill = {
        strategyId: 'trend',
        instrumentId: spec.instrument,
        clientOrderId: spec.id,
        venueOrderId: null,
        orderSide: spec.side === 'buy' ? 'BUY' : 'SELL',
        tradeId: `${spec.id}-${at}`,
        lastQty: qty,
        lastPx: price,
        commission: null,
        commissionCurrency: null,
        tsEvent: T0 + index * 600_000 + at * 1000,
      }
      board.push(fill)
      costFills.push({
        key: fillKey(fill),
        order: JSON.stringify([spec.instrument, spec.id]),
        instrument: spec.instrument,
        side: spec.side,
        time: fill.tsEvent,
        qty,
        price,
        fees: [
          { kind: 'commission', amount: notional.times('0.0002').decimalPlaces(4).toFixed(), currency: 'USDT' },
          ...(mixedFees && spec.id === 'C003'
            ? [{ kind: 'commission' as const, amount: '0.00001', currency: 'ETH' }]
            : []),
        ],
        bench: spec.bench
          ? {
              price: spec.bench,
              basis: spec.basis ?? 'mid',
              time: fill.tsEvent! - 400,
              dataTime: fill.tsEvent! - 400 - 38,
            }
          : null,
        spec: spec.hasSpec === false ? null : { kind: 'linear', contractSize: '1', quote: 'USDT' },
      })
    })
  })
  return { costFills, board }
}

function RunCostStory() {
  const params = new URLSearchParams(location.search)
  const width = Number(params.get('w') ?? 460)
  const height = Number(params.get('h') ?? 0)
  const [located, setLocated] = useState('—')
  const { costFills, board } = build(params.get('fees') !== 'quote')
  const selected = {
    id: 'trend-eth',
    fills: board,
    fillsTruncated: params.get('truncated') === '1',
  } as unknown as StrategyInstance
  const view = {
    selected,
    costFills,
    pickFill: (fill: BoardFill) => setLocated(`成交 ${fill.tradeId}`),
    pickOrder: (order: { clientOrderId: string }) => setLocated(`订单 ${order.clientOrderId}`),
  } as unknown as StrategyView
  return (
    <I18nProvider i18n={i18n}>
      <div
        className="kc-run-tabs"
        style={{ width, ...(height ? { height, overflow: 'auto' } : {}), border: '1px solid var(--line-100)' }}
        data-testid="run-cost-story"
      >
        <div className="kc-run-pane" data-view="trades">
          <CostPane
            view={view}
            gross={new Map([['USDT', dec('2400').plus(ZERO)]])}
            fills={<p className="kc-run-empty">成交明细（真应用里是逐笔成交表）</p>}
          />
        </div>
      </div>
      <p aria-live="polite" data-testid="located">
        图上定位到：{located}
      </p>
    </I18nProvider>
  )
}

createRoot(document.getElementById('root')!).render(<RunCostStory />)
