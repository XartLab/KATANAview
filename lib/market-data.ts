// 模拟市场数据 + 确定性随机序列（SSR 与客户端首次渲染一致）

export type Quote = {
  symbol: string
  name: string
  market: string
  price: number
  prevClose: number
  open: number
  high: number
  low: number
  /** 累计成交量；真实 A 股行情源与行情快照均提供，演示行情为合成值 */
  volume: number
  /** 累计成交额（元）；仅真实 A 股行情源提供 */
  amount?: number
  /** 市场宇宙标签，用于工作区模板按品种过滤自选股/命令行搜索 */
  universe?: 'us' | 'hk' | 'cn' | 'crypto' | 'us_futures' | 'etf' | 'forex' | 'commodity'
}

export type IndexQuote = {
  symbol: string
  name: string
  price: number
  changePct: number
}

export type NewsItem = {
  id: string
  headline: string
  source: string
  time: string
  /** Stable UTC publication time for deterministic event research; live producers may omit it. */
  eventTime?: string
  tag: string
}

export type Timeframe = '1D' | '5D' | '1M' | '1Y'

/* ---------- 种子随机数 ---------- */

export function hashSeed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* ---------- 自选股 ---------- */

export const INITIAL_QUOTES: Quote[] = [
  { symbol: 'AAPL', name: '苹果', market: 'NASDAQ', price: 228.44, prevClose: 226.1, open: 226.8, high: 229.3, low: 225.9, volume: 48_213_000, universe: 'us' },
  { symbol: 'NVDA', name: '英伟达', market: 'NASDAQ', price: 142.72, prevClose: 139.9, open: 140.2, high: 143.6, low: 139.5, volume: 195_640_000, universe: 'us' },
  { symbol: 'MSFT', name: '微软', market: 'NASDAQ', price: 448.13, prevClose: 450.6, open: 450.1, high: 451.2, low: 446.7, volume: 17_890_000, universe: 'us' },
  { symbol: 'TSLA', name: '特斯拉', market: 'NASDAQ', price: 262.35, prevClose: 254.7, open: 255.5, high: 264.8, low: 253.9, volume: 88_450_000, universe: 'us' },
  { symbol: 'AMZN', name: '亚马逊', market: 'NASDAQ', price: 197.61, prevClose: 199.2, open: 198.9, high: 199.6, low: 196.8, volume: 31_270_000, universe: 'us' },
  { symbol: 'META', name: 'Meta 平台', market: 'NASDAQ', price: 583.4, prevClose: 577.2, open: 578.0, high: 585.9, low: 575.6, volume: 12_340_000, universe: 'us' },
  { symbol: 'GOOGL', name: '谷歌 A', market: 'NASDAQ', price: 178.92, prevClose: 180.4, open: 180.1, high: 180.8, low: 178.2, volume: 21_560_000, universe: 'us' },
  { symbol: 'JPM', name: '摩根大通', market: 'NYSE', price: 211.85, prevClose: 209.3, open: 209.8, high: 212.4, low: 209.1, volume: 8_920_000, universe: 'us' },
  { symbol: '0700.HK', name: '腾讯控股', market: 'HKEX', price: 384.6, prevClose: 379.8, open: 380.4, high: 386.2, low: 379.0, volume: 15_670_000, universe: 'hk' },
  { symbol: '9988.HK', name: '阿里巴巴', market: 'HKEX', price: 82.35, prevClose: 83.5, open: 83.2, high: 83.8, low: 81.9, volume: 42_180_000, universe: 'hk' },
  { symbol: '600519.SS', name: '贵州茅台', market: 'SSE', price: 1462.0, prevClose: 1448.9, open: 1450.0, high: 1468.8, low: 1446.5, volume: 2_860_000, universe: 'cn' },
  { symbol: '300750.SZ', name: '宁德时代', market: 'SZSE', price: 248.9, prevClose: 252.3, open: 251.8, high: 252.6, low: 247.4, volume: 18_940_000, universe: 'cn' },
  { symbol: '601318.SS', name: '中国平安', market: 'SSE', price: 52.4, prevClose: 51.8, open: 51.9, high: 52.9, low: 51.6, volume: 78_400_000, universe: 'cn' },
  { symbol: '600036.SS', name: '招商银行', market: 'SSE', price: 41.2, prevClose: 40.7, open: 40.8, high: 41.5, low: 40.6, volume: 92_100_000, universe: 'cn' },
  { symbol: '000001.SZ', name: '平安银行', market: 'SZSE', price: 11.85, prevClose: 11.72, open: 11.75, high: 11.98, low: 11.7, volume: 156_300_000, universe: 'cn' },
  { symbol: '002594.SZ', name: '比亚迪', market: 'SZSE', price: 268.5, prevClose: 265.1, open: 265.8, high: 271.2, low: 264.9, volume: 24_600_000, universe: 'cn' },
  { symbol: '000858.SZ', name: '五粮液', market: 'SZSE', price: 142.6, prevClose: 140.9, open: 141.2, high: 143.8, low: 140.7, volume: 19_800_000, universe: 'cn' },
  { symbol: '601012.SS', name: '隆基绿能', market: 'SSE', price: 18.72, prevClose: 18.4, open: 18.45, high: 19.05, low: 18.38, volume: 88_700_000, universe: 'cn' },
  { symbol: '830799.BJ', name: '北交所 830799', market: 'BSE', price: 10.0, prevClose: 10.0, open: 10.0, high: 10.0, low: 10.0, volume: 0, universe: 'cn' },
]

/** A股实盘宇宙：ALL_QUOTES 里的沪深北标的，/api/aquote 走 TDX → 新浪。
 *  用户给代码清单后，把对应 Quote 加进 INITIAL_QUOTES 即自动并入本宇宙。 */
export const A_SHARE_LIVE_UNIVERSE: string[] = INITIAL_QUOTES.filter((q) =>
  /\.(SS|SZ|BJ)$/i.test(q.symbol),
).map((q) => q.symbol)

/* ---------- Crypto 永续合约 ---------- */

export const CRYPTO_QUOTES: Quote[] = [
  { symbol: 'BTC-USDT', name: '比特币永续', market: 'PERP', price: 96491.2, prevClose: 94420.8, open: 94580.0, high: 97120.5, low: 94210.3, volume: 28_430_000, universe: 'crypto' },
  { symbol: 'ETH-USDT', name: '以太坊永续', market: 'PERP', price: 1704.35, prevClose: 1682.9, open: 1685.4, high: 1718.6, low: 1679.2, volume: 412_600_000, universe: 'crypto' },
  { symbol: 'SOL-USDT', name: 'Solana永续', market: 'PERP', price: 138.62, prevClose: 134.1, open: 134.6, high: 141.3, low: 133.5, volume: 890_400_000, universe: 'crypto' },
  { symbol: 'BNB-USDT', name: 'BNB永续', market: 'PERP', price: 612.48, prevClose: 605.2, open: 606.0, high: 618.9, low: 603.7, volume: 65_720_000, universe: 'crypto' },
  { symbol: 'XRP-USDT', name: 'XRP永续', market: 'PERP', price: 1.1842, prevClose: 1.1520, open: 1.1560, high: 1.2010, low: 1.1480, volume: 1_240_000_000, universe: 'crypto' },
  { symbol: 'DOGE-USDT', name: 'DOGE永续', market: 'PERP', price: 0.3186, prevClose: 0.3092, open: 0.3105, high: 0.3241, low: 0.3078, volume: 2_180_000_000, universe: 'crypto' },
]

/** ETF、外汇与商品的确定性演示行情，供跨资产工作区使用；不标作实时行情。 */
export const CROSS_ASSET_QUOTES: Quote[] = [
  { symbol: 'SPY', name: '标普500 ETF', market: 'AMEX', price: 562.18, prevClose: 558.92, open: 560.2, high: 563.1, low: 559.4, volume: 35_240_000, universe: 'etf' },
  { symbol: 'QQQ', name: '纳斯达克100 ETF', market: 'NASDAQ', price: 482.61, prevClose: 479.85, open: 480.6, high: 483.2, low: 479.8, volume: 21_780_000, universe: 'etf' },
  { symbol: 'GLD', name: '黄金 ETF', market: 'AMEX', price: 244.38, prevClose: 242.95, open: 243.2, high: 245.0, low: 242.7, volume: 8_420_000, universe: 'etf' },
  { symbol: 'EURUSD', name: '欧元/美元', market: 'FX', price: 1.1084, prevClose: 1.1069, open: 1.1072, high: 1.1091, low: 1.1061, volume: 1_240_000, universe: 'forex' },
  { symbol: 'USDJPY', name: '美元/日元', market: 'FX', price: 147.62, prevClose: 148.04, open: 147.9, high: 148.2, low: 147.3, volume: 980_000, universe: 'forex' },
  { symbol: 'XAUUSD', name: '现货黄金', market: 'FX', price: 2483.7, prevClose: 2468.2, open: 2472.4, high: 2491.0, low: 2464.6, volume: 620_000, universe: 'commodity' },
  { symbol: 'WTI', name: 'WTI 原油现货', market: 'NYMEX', price: 76.84, prevClose: 75.92, open: 76.1, high: 77.5, low: 75.7, volume: 418_000, universe: 'commodity' },
  { symbol: 'CL1!', name: 'WTI 原油连续', market: 'NYMEX', price: 76.84, prevClose: 75.92, open: 76.1, high: 77.5, low: 75.7, volume: 418_000, universe: 'us_futures' },
  { symbol: 'ES1!', name: '标普 E-mini 连续', market: 'CME', price: 5612.25, prevClose: 5589.5, open: 5598.25, high: 5620.0, low: 5582.0, volume: 1_820_000, universe: 'us_futures' },
]

export const ETF_QUOTES = CROSS_ASSET_QUOTES.filter((quote) => quote.universe === 'etf')

/** 全部标的，供行情跳动、工作区宇宙过滤和跨资产页面使用。 */
export const ALL_QUOTES: Quote[] = [...INITIAL_QUOTES, ...CRYPTO_QUOTES, ...CROSS_ASSET_QUOTES]

/** 工作区市场宇宙：模板据此过滤自选股面板与命令行搜索所见的标的范围 */
export type MarketUniverse = 'all' | 'cn' | 'crypto' | 'us_futures' | 'global' | 'etf' | 'forex' | 'commodity'


export function universeFilter(quotes: Quote[], universe: MarketUniverse): Quote[] {
  switch (universe) {
    case 'cn':
      return quotes.filter((q) => q.universe === 'cn' || q.universe === 'hk')
    case 'crypto':
      return quotes.filter((q) => q.universe === 'crypto')
    case 'etf':
      return quotes.filter((q) => q.universe === 'etf')
    case 'forex':
      return quotes.filter((q) => q.universe === 'forex')
    case 'commodity':
      return quotes.filter((q) => q.universe === 'commodity')
    case 'us_futures':
      return quotes.filter((q) => q.universe === 'us_futures')
    case 'global':
      return quotes.filter((q) => q.universe === 'us' || q.universe === 'hk' || q.universe === 'etf' || q.universe === 'forex' || q.universe === 'commodity')
    case 'all':
    default:
      return quotes
  }
}

/* ---------- 全球指数 / 大宗商品 ---------- */

export const INITIAL_INDICES: IndexQuote[] = [
  { symbol: 'SPX', name: '标普500', price: 6032.38, changePct: 0.56 },
  { symbol: 'NDX', name: '纳斯达克100', price: 21491.3, changePct: 0.83 },
  { symbol: 'INDU', name: '道琼斯', price: 44910.65, changePct: 0.42 },
  { symbol: 'HSI', name: '恒生指数', price: 19424.51, changePct: -0.31 },
  { symbol: 'SHCOMP', name: '上证综指', price: 3364.02, changePct: 0.93 },
  { symbol: 'NKY', name: '日经225', price: 38208.03, changePct: -0.37 },
  { symbol: 'UKX', name: '富时100', price: 8287.3, changePct: 0.07 },
  { symbol: 'DAX', name: '德国DAX', price: 19626.45, changePct: 1.03 },
  { symbol: 'DXY', name: '美元指数', price: 105.74, changePct: -0.06 },
  { symbol: 'CL1', name: 'WTI原油', price: 68.72, changePct: -0.68 },
  { symbol: 'XAU', name: '现货黄金', price: 2643.15, changePct: 0.34 },
  { symbol: 'BTC', name: '比特币', price: 96412.5, changePct: 2.14 },
  { symbol: 'USGG10YR', name: '美债10年', price: 4.192, changePct: -0.55 },
]

/* ---------- 新闻 ---------- */

export const INITIAL_NEWS: NewsItem[] = [
  { id: 'n1', headline: '美联储官员暗示 12 月可能再度降息，市场押注概率升至 78%', source: '路透', time: '09:42', eventTime: '2025-01-03T09:42:00.000Z', tag: '宏观' },
  { id: 'n2', headline: '英伟达新一代 AI 芯片供不应求，多家云厂商追加百亿美元订单', source: '彭博', time: '09:31', eventTime: '2025-01-03T09:31:00.000Z', tag: '科技' },
  { id: 'n3', headline: '央行开展 5000 亿元 MLF 操作，利率维持不变', source: '新华社', time: '09:15', eventTime: '2025-01-03T09:15:00.000Z', tag: '宏观' },
  { id: 'n4', headline: 'OPEC+ 同意将减产计划延长至明年一季度，油价短线拉升', source: '路透', time: '08:58', eventTime: '2025-01-03T08:58:00.000Z', tag: '能源' },
  { id: 'n5', headline: '腾讯季度营收超预期，游戏业务同比增长 12.6%', source: '财新', time: '08:47', eventTime: '2025-01-03T08:47:00.000Z', tag: '财报' },
  { id: 'n6', headline: '日元兑美元跌破 155 关口，日本财务省官员发出干预警告', source: '彭博', time: '08:32', eventTime: '2025-01-03T08:32:00.000Z', tag: '外汇' },
  { id: 'n7', headline: '特斯拉上海工厂产能扩建获批，年产能将提升至 110 万辆', source: '第一财经', time: '08:20', eventTime: '2025-01-03T08:20:00.000Z', tag: '汽车' },
  { id: 'n8', headline: '比特币突破 96000 美元创历史新高，加密货币总市值超 3.4 万亿', source: 'CoinDesk', time: '08:05', eventTime: '2025-01-03T08:05:00.000Z', tag: '加密' },
]

export const NEWS_POOL: Omit<NewsItem, 'id' | 'time'>[] = [
  { headline: '苹果据悉正与多家 AI 初创公司洽谈合作，加速 Siri 升级', source: '彭博', tag: '科技' },
  { headline: '沪深两市成交额突破 1.8 万亿元，创近三个月新高', source: '证券时报', tag: 'A股' },
  { headline: '欧洲央行管委：通胀回落趋势确立，进一步宽松空间打开', source: '路透', tag: '宏观' },
  { headline: '贵州茅台披露分红方案，年度派息率提升至 75%', source: '财新', tag: '财报' },
  { headline: '美国 11 月非农就业前瞻：市场预期新增 20 万，失业率持平', source: '彭博', tag: '数据' },
  { headline: '宁德时代与欧洲车企签署十年期电池供应协议', source: '第一财经', tag: '汽车' },
  { headline: '黄金 ETF 持仓量连续五周攀升，避险需求持续升温', source: '路透', tag: '商品' },
  { headline: '港交所拟下调股票交易印花税，提振市场流动性', source: '信报', tag: '港股' },
  { headline: '微软宣布追加 300 亿美元数据中心投资，聚焦 AI 基础设施', source: '彭博', tag: '科技' },
  { headline: '人民币中间价调升 120 个基点，报 7.2214', source: '新华社', tag: '外汇' },
]

/* ---------- 序列生成与跳动 ---------- */

const TIMEFRAME_POINTS: Record<Timeframe, number> = {
  '1D': 120,
  '5D': 150,
  '1M': 132,
  '1Y': 156,
}

const TIMEFRAME_VOL: Record<Timeframe, number> = {
  '1D': 0.0018,
  '5D': 0.004,
  '1M': 0.009,
  '1Y': 0.022,
}

export function generateSeries(
  symbol: string,
  timeframe: Timeframe,
  endPrice: number,
): number[] {
  const points = TIMEFRAME_POINTS[timeframe]
  const vol = TIMEFRAME_VOL[timeframe]
  const rand = mulberry32(hashSeed(symbol + timeframe))
  // 反向随机游走：从当前价往回推
  const series: number[] = new Array(points)
  series[points - 1] = endPrice
  for (let i = points - 2; i >= 0; i--) {
    const drift = (rand() - 0.5) * 2 * vol
    series[i] = series[i + 1] / (1 + drift)
  }
  return series
}

export type Candle = {
  time: number // UTC 秒级时间戳
  open: number
  high: number
  low: number
  close: number
  volume: number
}

const TIMEFRAME_STEP_SEC: Record<Timeframe, number> = {
  '1D': 5 * 60, // 5 分钟 K
  '5D': 30 * 60, // 30 分钟 K
  '1M': 24 * 3600, // 日 K
  '1Y': 24 * 3600, // 日 K
}

// 生成 OHLC K 线序列（确定性），最后一根收盘价 = endPrice
export function generateCandles(
  symbol: string,
  timeframe: Timeframe,
  endPrice: number,
  options: { endTimeSec?: number } = {},
): Candle[] {
  const points = TIMEFRAME_POINTS[timeframe]
  const vol = TIMEFRAME_VOL[timeframe]
  const step = TIMEFRAME_STEP_SEC[timeframe]
  const rand = mulberry32(hashSeed(symbol + timeframe + 'ohlc'))

  // 先用反向随机游走得到每根 K 的收盘价
  const closes: number[] = new Array(points)
  closes[points - 1] = endPrice
  for (let i = points - 2; i >= 0; i--) {
    const drift = (rand() - 0.5) * 2 * vol
    closes[i] = closes[i + 1] / (1 + drift)
  }

  const nowSec = Math.floor(Date.now() / 1000)
  // 分析切片传入固定 endTimeSec；旧调用仍沿用当前挂钟以保持 API 兼容。
  const endTime = Math.floor((options.endTimeSec ?? nowSec) / step) * step

  const candles: Candle[] = new Array(points)
  for (let i = 0; i < points; i++) {
    const close = closes[i]
    const open = i === 0 ? close / (1 + (rand() - 0.5) * vol) : closes[i - 1]
    const wick = Math.max(Math.abs(close - open), close * vol) * (0.6 + rand())
    const high = Math.max(open, close) + wick * rand()
    const low = Math.min(open, close) - wick * rand()
    // volume: higher on bigger moves, varied by random factor
    const bodyPct = Math.abs(close - open) / close
    const baseVol = 50_000 + rand() * 200_000
    const volume = Math.round(baseVol * (1 + bodyPct * 8))
    candles[i] = {
      time: endTime - (points - 1 - i) * step,
      open: +open.toFixed(3),
      high: +high.toFixed(3),
      low: +low.toFixed(3),
      close: +close.toFixed(3),
      volume,
    }
  }
  return candles
}

export function tickQuote(q: Quote): Quote {
  const drift = (Math.random() - 0.5) * 0.0035
  const price = Math.max(0.01, q.price * (1 + drift))
  return {
    ...q,
    price,
    high: Math.max(q.high, price),
    low: Math.min(q.low, price),
    volume: q.volume + Math.floor(Math.random() * 60_000),
  }
}

export function tickIndex(ix: IndexQuote): IndexQuote {
  const drift = (Math.random() - 0.5) * 0.0012
  const price = ix.price * (1 + drift)
  return {
    ...ix,
    price,
    changePct: ix.changePct + drift * 100,
  }
}

/* ---------- 格式化 ---------- */

export function fmtPrice(v: number): string {
  if (v >= 10000) return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (v >= 100) return v.toFixed(2)
  return v.toFixed(v >= 10 ? 2 : 3)
}

export function fmtVolume(v: number): string {
  if (v >= 100_000_000) return (v / 100_000_000).toFixed(2) + '亿'
  if (v >= 10_000) return (v / 10_000).toFixed(0) + '万'
  // A股整股手数走 String(v) 原样输出；crypto 等小数量（如 BTC 0.011）在此裸
  // String() 会把浮点误差（0.011 -> 0.010999999999999999）直接吐给用户，
  // 用 toLocaleString 四舍五入到 6 位小数并去掉尾随零/误差位。
  return v % 1 === 0 ? String(v) : v.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

export function fmtChange(v: number): string {
  return (v >= 0 ? '+' : '') + v.toFixed(2)
}

export function fmtPct(v: number): string {
  return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'
}
