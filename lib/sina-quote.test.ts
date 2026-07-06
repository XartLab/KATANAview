import { describe, expect, it } from 'vitest'
import {
  fromSinaCode,
  isAShareMarketOpen,
  parseSinaLine,
  parseSinaResponse,
  toSinaCode,
} from './sina-quote'

// 取自 5090 实机 2026-07-06 早盘对 hq.sinajs.cn 的真实响应（茅台前 30 段真实，
// ask4/ask5/date/time 段按新浪标准布局补全为完整 32 段）。
const REAL_MAOTAI =
  'var hq_str_sh600519="贵州茅台,1186.000,1194.450,1182.070,1190.000,1180.000,1182.130,1182.550,791695,936746125.000,100,1182.130,100,1182.070,500,1182.040,600,1182.000,500,1181.800,700,1182.550,90,1182.970,100,1183.000,100,1183.100,200,1183.500,2026-07-06,09:52:00,00";'

describe('toSinaCode', () => {
  it('maps suffixed KATANAview symbols to sina codes', () => {
    expect(toSinaCode('600519.SS')).toBe('sh600519')
    expect(toSinaCode('300750.SZ')).toBe('sz300750')
    expect(toSinaCode('830799.BJ')).toBe('bj830799')
  })
  it('infers exchange from bare 6-digit codes', () => {
    expect(toSinaCode('600519')).toBe('sh600519')
    expect(toSinaCode('000001')).toBe('sz000001')
    expect(toSinaCode('300750')).toBe('sz300750')
    expect(toSinaCode('830799')).toBe('bj830799')
  })
  it('returns null for non-A-share symbols', () => {
    expect(toSinaCode('0700.HK')).toBeNull()
    expect(toSinaCode('AAPL')).toBeNull()
    expect(toSinaCode('BTC-USDT')).toBeNull()
  })
})

describe('fromSinaCode', () => {
  it('roundtrips with toSinaCode', () => {
    expect(fromSinaCode('sh600519')).toBe('600519.SS')
    expect(fromSinaCode('sz300750')).toBe('300750.SZ')
    expect(fromSinaCode('bj830799')).toBe('830799.BJ')
  })
})

describe('parseSinaLine', () => {
  it('parses the real 茅台 snapshot into price/prevClose/OHLC + 5-level depth', () => {
    const q = parseSinaLine(REAL_MAOTAI)
    expect(q).not.toBeNull()
    expect(q!.symbol).toBe('600519.SS')
    expect(q!.name).toBe('贵州茅台')
    expect(q!.open).toBe(1186)
    expect(q!.prevClose).toBe(1194.45)
    expect(q!.price).toBe(1182.07)
    expect(q!.high).toBe(1190)
    expect(q!.low).toBe(1180)
    expect(q!.volume).toBe(791695)
    // 深度：量单位从股转手（÷100 四舍五入），best 在 index 0
    expect(q!.bids).toHaveLength(5)
    expect(q!.asks).toHaveLength(5)
    expect(q!.bids[0]).toEqual([1182.13, 1]) // 买一 100股=1手
    expect(q!.asks[0]).toEqual([1182.55, 7]) // 卖一 700股=7手
    expect(q!.bids[4]).toEqual([1181.8, 5]) // 买五
    expect(q!.asks[4]).toEqual([1183.5, 2]) // 卖五
    // 买价单调递减、卖价单调递增
    for (let i = 1; i < 5; i++) expect(q!.bids[i][0]).toBeLessThan(q!.bids[i - 1][0])
    for (let i = 1; i < 5; i++) expect(q!.asks[i][0]).toBeGreaterThan(q!.asks[i - 1][0])
    expect(q!.ts).toBe('2026-07-06 09:52:00')
  })

  it('returns null on empty payload (sina 对未知代码回空串)', () => {
    expect(parseSinaLine('var hq_str_sh999999="";')).toBeNull()
  })
  it('returns null on malformed / non-matching line', () => {
    expect(parseSinaLine('garbage')).toBeNull()
    expect(parseSinaLine('var hq_str_sh600519="贵州茅台,1186.000";')).toBeNull()
  })
  it('returns null when price and prevClose both zero (停牌/无效)', () => {
    const zero = 'var hq_str_sh600000="X,0,0,0,0,0,0,0,0,0' + ',0'.repeat(22) + ',2026-07-06,09:52:00,00";'
    expect(parseSinaLine(zero)).toBeNull()
  })
})

describe('parseSinaResponse', () => {
  it('parses multiple lines and skips invalid ones', () => {
    const text = REAL_MAOTAI + '\n' + 'var hq_str_sh999999="";' + '\n' + 'noise'
    const out = parseSinaResponse(text)
    expect(out).toHaveLength(1)
    expect(out[0].symbol).toBe('600519.SS')
  })
})

describe('isAShareMarketOpen', () => {
  // 2026-07-06 是周一
  it('open during morning session (周一 09:52 CST)', () => {
    expect(isAShareMarketOpen(Date.UTC(2026, 6, 6, 1, 52))).toBe(true) // 09:52 CST
  })
  it('open during afternoon session (周一 14:00 CST)', () => {
    expect(isAShareMarketOpen(Date.UTC(2026, 6, 6, 6, 0))).toBe(true) // 14:00 CST
  })
  it('closed during lunch (周一 12:00 CST)', () => {
    expect(isAShareMarketOpen(Date.UTC(2026, 6, 6, 4, 0))).toBe(false) // 12:00 CST
  })
  it('closed before open (周一 09:00 CST 集合竞价前)', () => {
    expect(isAShareMarketOpen(Date.UTC(2026, 6, 6, 1, 0))).toBe(false) // 09:00 CST
  })
  it('closed on weekend (周六 11:00 CST)', () => {
    expect(isAShareMarketOpen(Date.UTC(2026, 6, 4, 3, 0))).toBe(false) // 周六 11:00 CST
  })
})
