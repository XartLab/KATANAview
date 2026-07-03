// market-case —— Evidence-first 市场语境注册表
// 每个工作区（模板）绑定一个 MarketCase：这是当前"在看什么案例/证据"的单一事实来源，
// 供顶部 MarketCaseRibbon 展示、Evidence 面板引用、GO Bar 的 review/bt 命令消费。
// S1 换真源时：case 的 evidenceId 指向真实 Evidence Pack，registry 从静态换成按运行 id 查询。

export type MarketCase = {
  id: string
  name: string
  symbol: string
  venue: string
  instrument: '现货' | '永续' | '股票'
  range: string
  sourceMode: 'FIXTURE PLAYBACK'
  evidenceId: string
}

// 工作区模板 id → 默认 MarketCase
export const MARKET_CASE_REGISTRY: Record<string, MarketCase> = {
  'crypto-flow': {
    id: 'btc-orderflow-demo',
    name: 'BTC Volatility Spike',
    symbol: 'BTC-USDT',
    venue: 'Binance / OKX',
    instrument: '永续',
    range: '5m · 今日',
    sourceMode: 'FIXTURE PLAYBACK',
    evidenceId: 'demo-run-001',
  },
  'cn-stocks': {
    id: 'moutai-watch-demo',
    name: '茅台盯盘',
    symbol: '600519.SH',
    venue: '上交所',
    instrument: '股票',
    range: '1D · 今日',
    sourceMode: 'FIXTURE PLAYBACK',
    evidenceId: 'demo-run-cn-001',
  },
  'futures-flow': {
    id: 'es-futures-demo',
    name: 'ES Futures Flow',
    symbol: 'ES',
    venue: 'CME',
    instrument: '永续',
    range: '5m · 今日',
    sourceMode: 'FIXTURE PLAYBACK',
    evidenceId: 'demo-run-es-001',
  },
  'backtest-lab': {
    id: 'ma-cross-strategy-demo',
    name: 'MA Cross Strategy',
    symbol: 'BTC-USDT',
    venue: 'Binance',
    instrument: '永续',
    range: '回测 · 全周期',
    sourceMode: 'FIXTURE PLAYBACK',
    evidenceId: 'demo-run-001',
  },
  'research-desk': {
    id: 'sector-scan-demo',
    name: 'Sector Scan',
    symbol: 'SPX',
    venue: 'NYSE / NASDAQ',
    instrument: '股票',
    range: '1D · 今日',
    sourceMode: 'FIXTURE PLAYBACK',
    evidenceId: 'demo-run-research-001',
  },
}

// 无显式 case（旧存档 / 空白工作区）时，按当前选中标的兜底推导一个最小 case
export function deriveFallbackCase(symbol: string, name: string): MarketCase {
  const isCrypto = symbol.includes('-USDT') || symbol.includes('-USD')
  return {
    id: `fallback-${symbol}`,
    name: name || symbol,
    symbol,
    venue: isCrypto ? 'Binance / OKX' : '—',
    instrument: isCrypto ? '永续' : '股票',
    range: '5m · 今日',
    sourceMode: 'FIXTURE PLAYBACK',
    evidenceId: 'demo-run-001',
  }
}

export function resolveMarketCase(
  caseId: string | undefined,
  templateId: string | undefined,
  fallbackSymbol: string,
  fallbackName: string,
): MarketCase {
  if (caseId) {
    const byId = Object.values(MARKET_CASE_REGISTRY).find((c) => c.id === caseId)
    if (byId) return byId
  }
  if (templateId && MARKET_CASE_REGISTRY[templateId]) return MARKET_CASE_REGISTRY[templateId]
  return deriveFallbackCase(fallbackSymbol, fallbackName)
}
