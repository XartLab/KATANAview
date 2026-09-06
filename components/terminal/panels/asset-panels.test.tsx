// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PortfolioAnalyticsPanel } from './portfolio-analytics'
import { FinancialsPanel } from './financials'
import { FundamentalMetricsPanel } from './fundamental-metrics'
import { OptionChainPanel } from './option-chain'
import { OptionsAnalyticsPanel } from './options-analytics'
import { FxMonitorPanel } from './fx-monitor'
import { HeatmapPanel } from './heatmap'
import { SectorRotationPanel } from './sector-rotation'
import { ALL_QUOTES, INITIAL_QUOTES } from '@/lib/market-data'

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true

const quote = INITIAL_QUOTES[0]!
const etf = {
  ...quote,
  symbol: 'SPY',
  name: '标普500 ETF',
  market: 'AMEX',
  universe: 'etf' as const,
  price: 562.18,
}
const forex = ALL_QUOTES.find((candidate) => candidate.symbol === 'EURUSD')!
const commodity = ALL_QUOTES.find((candidate) => candidate.symbol === 'WTI')!
const crypto = ALL_QUOTES.find((candidate) => candidate.symbol === 'BTC-USDT')!

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('asset and derivative panel surfaces', () => {
  it('keeps portfolio and ETF detail panels mounted at desktop and narrow widths', async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width
      await act(async () => root.render(<PortfolioAnalyticsPanel />))
      expect(host.textContent).toContain('组合分析')
      expect(host.textContent).toContain('PAPER · SYNTHETIC FIXTURE')
      await act(async () => root.render(<FinancialsPanel quote={etf} />))
      expect(host.textContent).toContain('财务报表 · SPY')
      // 非 A 股交易品种：财务面板显式「不适用」，不再有 fixture 报表
      expect(host.textContent).toContain('不适用于当前交易品种')
      await act(async () => root.render(<FundamentalMetricsPanel quote={etf} />))
      expect(host.textContent).toContain('基本面 · SPY')
    }
  })

  it('keeps FNO and cross-asset research controls mounted at both widths', async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width
      await act(async () => root.render(<OptionChainPanel quote={etf} />))
      expect(host.textContent).toContain('期权链 · SPY')
      await act(async () => root.render(<OptionsAnalyticsPanel quote={etf} />))
      expect(host.textContent).toContain('期权分析 · SPY')
      await act(async () => root.render(<FxMonitorPanel />))
      expect(host.textContent).toContain('外汇监控')
      await act(async () => root.render(<FinancialsPanel quote={commodity} />))
      expect(host.textContent).toContain('财务报表 · WTI')
      await act(async () => root.render(<FinancialsPanel quote={crypto} />))
      expect(host.textContent).toContain('财务报表 · BTC-USDT')
      await act(async () => root.render(<HeatmapPanel onSelect={vi.fn()} />))
      expect(host.textContent).toContain('热力图')
      await act(async () => root.render(<SectorRotationPanel onSelect={vi.fn()} />))
      expect(host.textContent).toContain('板块轮动 RRG')
    }
  })
})
