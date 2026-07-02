// kd-feed 确定性 fixture —— 初始状态由种子随机生成，保证 SSR / 首帧一致。
import {
  generateCandles,
  mulberry32,
  type Candle,
  type Timeframe,
} from '@/lib/market-data'
import type { BookLevel, TradePrint } from './types'

export type AssetClass = 'equity' | 'perp' | 'index' | 'fx' | 'commodity'

export interface SymbolMeta {
  symbol: string
  name: string
  market: string
  asset: AssetClass
  base: number // 基准价
  prevClose: number
  tick: number // 最小价位
  lotVol: number // 典型单笔手数量级
}

function seed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 符号宇宙（含永续合约用于盯盘跳动路径） */
export const SYMBOLS: Record<string, SymbolMeta> = {
  AAPL: { symbol: 'AAPL', name: '苹果', market: 'NASDAQ', asset: 'equity', base: 228.44, prevClose: 226.1, tick: 0.01, lotVol: 200 },
  NVDA: { symbol: 'NVDA', name: '英伟达', market: 'NASDAQ', asset: 'equity', base: 142.72, prevClose: 139.9, tick: 0.01, lotVol: 400 },
  MSFT: { symbol: 'MSFT', name: '微软', market: 'NASDAQ', asset: 'equity', base: 448.13, prevClose: 450.6, tick: 0.01, lotVol: 120 },
  TSLA: { symbol: 'TSLA', name: '特斯拉', market: 'NASDAQ', asset: 'equity', base: 262.35, prevClose: 254.7, tick: 0.01, lotVol: 300 },
  AMZN: { symbol: 'AMZN', name: '亚马逊', market: 'NASDAQ', asset: 'equity', base: 197.61, prevClose: 199.2, tick: 0.01, lotVol: 180 },
  META: { symbol: 'META', name: 'Meta', market: 'NASDAQ', asset: 'equity', base: 583.4, prevClose: 577.2, tick: 0.01, lotVol: 90 },
  GOOGL: { symbol: 'GOOGL', name: '谷歌 A', market: 'NASDAQ', asset: 'equity', base: 178.92, prevClose: 180.4, tick: 0.01, lotVol: 150 },
  JPM: { symbol: 'JPM', name: '摩根大通', market: 'NYSE', asset: 'equity', base: 211.85, prevClose: 209.3, tick: 0.01, lotVol: 100 },
  'BTC-PERP': { symbol: 'BTC-PERP', name: '比特币永续', market: 'DERIV', asset: 'perp', base: 96412.5, prevClose: 94360.0, tick: 0.5, lotVol: 3 },
  'ETH-PERP': { symbol: 'ETH-PERP', name: '以太永续', market: 'DERIV', asset: 'perp', base: 3412.8, prevClose: 3358.4, tick: 0.05, lotVol: 12 },
  '0700.HK': { symbol: '0700.HK', name: '腾讯控股', market: 'HKEX', asset: 'equity', base: 384.6, prevClose: 379.8, tick: 0.2, lotVol: 1000 },
  '600519.SS': { symbol: '600519.SS', name: '贵州茅台', market: 'SSE', asset: 'equity', base: 1462.0, prevClose: 1448.9, tick: 0.01, lotVol: 100 },
}

export const DEFAULT_SYMBOL = 'AAPL'

/** 解析用户输入的裸 symbol（大小写、别名） */
export function resolveSymbol(raw: string): string | null {
  const s = raw.trim().toUpperCase()
  if (!s) return null
  if (SYMBOLS[s]) return s
  const alias: Record<string, string> = {
    BTC: 'BTC-PERP',
    ETH: 'ETH-PERP',
    'BTCUSD': 'BTC-PERP',
    APPLE: 'AAPL',
    TENCENT: '0700.HK',
    '700.HK': '0700.HK',
  }
  if (alias[s]) return alias[s]
  // 前缀匹配
  const hit = Object.keys(SYMBOLS).find((k) => k.startsWith(s))
  return hit ?? null
}

export function getMeta(symbol: string): SymbolMeta {
  return SYMBOLS[symbol] ?? SYMBOLS[DEFAULT_SYMBOL]
}

/** 生成确定性初始 L2 盘口 */
export function seedBook(symbol: string, mid: number): { bids: BookLevel[]; asks: BookLevel[] } {
  const meta = getMeta(symbol)
  const rand = mulberry32(seed(symbol + 'book'))
  const bids: BookLevel[] = []
  const asks: BookLevel[] = []
  let cb = 0
  let ca = 0
  for (let i = 0; i < 12; i++) {
    const bp = +(mid - (i + 1) * meta.tick * (1 + Math.floor(rand() * 3))).toFixed(meta.tick < 1 ? 2 : 1)
    const ap = +(mid + (i + 1) * meta.tick * (1 + Math.floor(rand() * 3))).toFixed(meta.tick < 1 ? 2 : 1)
    const bs = Math.floor(meta.lotVol * (0.4 + rand() * 3.2))
    const as = Math.floor(meta.lotVol * (0.4 + rand() * 3.2))
    cb += bs
    ca += as
    bids.push({ price: bp, size: bs, cumulative: cb })
    asks.push({ price: ap, size: as, cumulative: ca })
  }
  return { bids, asks }
}

/** 生成确定性初始逐笔成交 */
export function seedTrades(symbol: string, mid: number, n = 40): TradePrint[] {
  const meta = getMeta(symbol)
  const rand = mulberry32(seed(symbol + 'trades'))
  const prints: TradePrint[] = []
  const now = Date.now()
  for (let i = 0; i < n; i++) {
    const side = rand() > 0.5 ? 'buy' : 'sell'
    const price = +(mid + (rand() - 0.5) * meta.tick * 6).toFixed(meta.tick < 1 ? 2 : 1)
    prints.push({
      id: `${symbol}-seed-${i}`,
      ts: now - (n - i) * 900,
      price,
      size: Math.floor(meta.lotVol * (0.1 + rand() * 2)),
      side,
      aggressive: rand() > 0.4,
    })
  }
  return prints.reverse() // 最新在前
}

/** 生成确定性初始 K 线 */
export function seedCandles(symbol: string, timeframe: Timeframe): Candle[] {
  const meta = getMeta(symbol)
  return generateCandles(symbol, timeframe, meta.base)
}

export { seed as fixtureSeed }
