import { generateCandles, INITIAL_NEWS, type NewsItem, type Timeframe } from './market-data'

export type NewsImpact = { direction: 'bullish' | 'bearish' | 'neutral'; score: number; rationale: string }
export type NewsAnalysisEvent = {
  id: string; headline: string; source: string; time: string; category: string; title: string
  impact: NewsImpact; candleIndex: number
}
export type RangeExplanation = { changePct: number; direction: 'up' | 'down' | 'flat'; drivers: string[] }
export type SimilarEvent = { eventId: string; title: string; similarity: number; outcome: string }
export type Forecast = { horizon: string; direction: 'up' | 'down' | 'flat'; probability: number; expectedChangePct: number; method: string }
export type NewsAnalysis = {
  symbol: string; timeframe: Timeframe; events: NewsAnalysisEvent[]; rangeExplanation: RangeExplanation
  similarEvents: SimilarEvent[]; forecast: Forecast
  provenance: { sourceMode: 'FIXTURE PLAYBACK'; provider: string; evidenceId: string; generatedAt: string }
}

export const NEWS_ANALYSIS_FIXTURE: NewsItem[] = INITIAL_NEWS

function classify(title: string): NewsImpact {
  const bullish = /利好|上涨|突破|增长|积极|降息|获批|回购|超预期|bull|rise|growth/i.test(title)
  const bearish = /利空|下跌|暴跌|风险|制裁|加息|亏损|调查|跌破|干预|bear|fall|risk/i.test(title)
  if (bullish && !bearish) return { direction: 'bullish', score: 0.72, rationale: '标题包含正向催化词' }
  if (bearish && !bullish) return { direction: 'bearish', score: -0.72, rationale: '标题包含负向风险词' }
  return { direction: 'neutral', score: 0, rationale: '未识别到明确方向词' }
}

export function analyzeNews(symbol: string, timeframe: Timeframe = '1D'): NewsAnalysis {
  const candles = generateCandles(symbol, timeframe, 100)
  const events: NewsAnalysisEvent[] = NEWS_ANALYSIS_FIXTURE.map((news, index) => ({
    id: news.id, headline: news.headline, source: news.source, time: news.time, category: news.tag, title: news.headline,
    impact: classify(news.headline), candleIndex: Math.min(index * 8, candles.length - 1),
  }))
  const first = candles[0], last = candles[candles.length - 1]
  const changePct = ((last.close - first.open) / first.open) * 100
  const direction = changePct > 0.15 ? 'up' : changePct < -0.15 ? 'down' : 'flat'
  const drivers = events.filter((e) => e.impact.direction !== 'neutral').slice(0, 3).map((e) => `${e.impact.direction === 'bullish' ? '多头' : '空头'}：${e.title}`)
  const balance = events.reduce((sum, e) => sum + e.impact.score, 0)
  const forecastDirection = balance > 0.1 ? 'up' : balance < -0.1 ? 'down' : direction
  return {
    symbol, timeframe, events, rangeExplanation: { changePct: Number(changePct.toFixed(2)), direction, drivers },
    similarEvents: events.slice(0, 3).map((e, i) => ({ eventId: e.id, title: e.title, similarity: Number((0.91 - i * 0.11).toFixed(2)), outcome: e.impact.direction === 'bullish' ? '随后偏强' : e.impact.direction === 'bearish' ? '随后偏弱' : '震荡' })),
    forecast: { horizon: '下一根K线', direction: forecastDirection, probability: Number(Math.max(0, Math.min(1, 0.5 + Math.min(Math.abs(balance), 0.4))).toFixed(2)), expectedChangePct: Number((balance * 1.8).toFixed(2)), method: 'deterministic fixture: news sentiment + candle momentum; not ML' },
    provenance: { sourceMode: 'FIXTURE PLAYBACK', provider: 'INITIAL_NEWS fixture provider', evidenceId: 'demo-news-analysis-001', generatedAt: new Date().toISOString() },
  }
}
