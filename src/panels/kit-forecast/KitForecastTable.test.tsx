import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { KitForecastTable } from './KitForecastTable'

const ready = {
  symbol: 'BTC-USDT-SWAP' as const,
  scale: '4h' as const,
  nativeScale: '1h' as const,
  status: 'ready' as const,
  mode: 'derived' as const,
  inputClose: 100,
  inputEnd: 1_800_000_000_000,
  generatedAt: 1_800_000_001_000,
  targetStart: 1_800_000_000_000,
  targetEnd: 1_800_014_400_000,
  samples: 16,
  close: { q05: 90, q50: 105, q95: 120 },
}

describe('KiT forecasts table', () => {
  it('identifies derived forecasts and their input and target times', () => {
    const html = renderToStaticMarkup(<KitForecastTable rows={[ready]} />)
    expect(html).toContain('BTC-USDT-SWAP')
    expect(html).toContain('1h 推导')
    expect(html).toContain('105')
    expect(html).toContain('UTC')
  })

  it('does not present stale projections as current', () => {
    const html = renderToStaticMarkup(<KitForecastTable rows={[{ ...ready, status: 'stale' }]} />)
    expect(html).toContain('已过期')
    expect(html).not.toContain('105')
  })
})
