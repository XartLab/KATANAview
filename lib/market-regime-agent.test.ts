import { describe, expect, it } from 'vitest'
import { runMarketRegimeAgent } from './market-regime-agent'
import type { Quote } from './market-data'

function quotes(changes: number[]): Quote[] {
  return changes.map((change, index) => ({
    symbol: `Q${index}`, name: `Q${index}`, market: 'CN', price: 100 + change,
    prevClose: 100, open: 100, high: 101, low: 99, volume: 1000,
  }))
}

describe('market regime agent', () => {
  const context = { provider: 'test snapshot', observedAt: '2026-09-01T00:00:00Z', evidenceId: 'snapshot-1' }

  it('classifies broad weakness as risk off with evidence context', () => {
    const result = runMarketRegimeAgent(quotes([-5, -4, -3, -2]), context)
    expect(result.regime).toBe('RISK_OFF')
    expect(result.confidence).toBeGreaterThan(0.5)
    expect(result.provenance).toEqual({ sourceMode: 'MARKET SNAPSHOT', ...context })
    expect(result.breadth.decliners).toBe(4)
  })

  it('does not promote a mixed snapshot to a directional regime', () => {
    const result = runMarketRegimeAgent(quotes([2, -2, 0, 1]), context)
    expect(result.regime).toBe('RANGE')
    expect(result.signals).toContain('涨跌分布未形成单边扩散')
  })
})
