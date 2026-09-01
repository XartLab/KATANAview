import { computeBreadth, type BreadthStats } from './market-breadth'
import type { Quote } from './market-data'

export type MarketRegime = 'TREND' | 'RANGE' | 'RISK_EXPANSION' | 'RISK_OFF'

export type MarketRegimeResult = {
  regime: MarketRegime
  confidence: number
  breadth: BreadthStats
  signals: string[]
  provenance: {
    sourceMode: 'MARKET SNAPSHOT'
    provider: string
    observedAt: string
    evidenceId: string
  }
}

export function runMarketRegimeAgent(
  quotes: Quote[],
  context: { provider: string; observedAt: string; evidenceId: string },
): MarketRegimeResult {
  const breadth = computeBreadth(quotes)
  const advancerRatio = breadth.total ? breadth.advancers / breadth.total : 0
  const declinerRatio = breadth.total ? breadth.decliners / breadth.total : 0
  const signals: string[] = []
  let regime: MarketRegime = 'RANGE'
  let confidence = 0.5

  if (declinerRatio >= 0.65 || breadth.avgPct <= -1) {
    regime = 'RISK_OFF'
    confidence = Math.min(0.98, 0.55 + Math.max(declinerRatio, Math.abs(breadth.avgPct) / 5) * 0.4)
    signals.push('下跌扩散占主导', '平均涨跌幅偏弱')
  } else if (declinerRatio >= 0.5 || breadth.limitDown > breadth.limitUp * 2) {
    regime = 'RISK_EXPANSION'
    confidence = 0.68
    signals.push('下跌家数超过上涨家数', '涨跌停结构偏弱')
  } else if (advancerRatio >= 0.6 && breadth.avgPct > 0.3) {
    regime = 'TREND'
    confidence = Math.min(0.96, 0.55 + advancerRatio * 0.4)
    signals.push('上涨扩散占主导', '平均涨跌幅偏强')
  } else {
    signals.push('涨跌分布未形成单边扩散')
  }

  return {
    regime,
    confidence: Number(confidence.toFixed(2)),
    breadth,
    signals,
    provenance: { sourceMode: 'MARKET SNAPSHOT', ...context },
  }
}
