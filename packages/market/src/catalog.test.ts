// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from './wire/message'
import { describe, expect, it } from 'vite-plus/test'
import {
  CATEGORIES,
  SAVED_VIEWS,
  VENUES,
  activeView,
  applyView,
  emptyFilter,
  formatSymbolRef,
  parseSymbolRef,
  productsFor,
  SIM_VENUE,
  symbolTimeZone,
  venueById,
  venuesFor,
} from './catalog'
import { TOKEN_LEGEND, parseSymbolQuery, queryChips } from './query'

describe('交易所目录', () => {
  it('id 唯一，每个交易所至少属于一个分类', () => {
    expect(new Set(VENUES.map((venue) => venue.id)).size).toBe(VENUES.length)
    const categories = new Set(CATEGORIES.map(([id]) => id))
    for (const venue of VENUES) {
      expect(venue.classes.length).toBeGreaterThan(0)
      for (const item of venue.classes) expect(categories.has(item)).toBe(true)
    }
  })

  it('交易所菜单按分类列：股票里有上交所与纳斯达克，没有 Upbit；全部列出所有', () => {
    const stocks = venuesFor('stocks').map((venue) => venue.id)
    expect(stocks).toContain('sse')
    expect(stocks).toContain('nasdaq')
    expect(stocks).not.toContain('upbit')
    expect(venuesFor('all')).toHaveLength(VENUES.length)
  })

  it('产品类型按分类给：期货只有期货，经济没有', () => {
    expect(productsFor('futures')).toEqual(['future', 'option'])
    expect(productsFor('economy')).toEqual([])
    expect(productsFor('all')).toEqual(['spot', 'perp', 'future', 'option'])
  })

  it('已保存视图只引用存在的交易所', () => {
    for (const view of SAVED_VIEWS)
      for (const id of view.venues ?? []) expect(venueById(id), `${view.id} → ${id}`).toBeDefined()
  })
})

describe('已保存视图', () => {
  it('套用视图后它就是当前视图；再改筛选就不是了', () => {
    const filter = applyView('ashare')
    expect(filter).toMatchObject({ category: 'stocks', venues: ['sse', 'szse', 'bse'] })
    expect(activeView(filter)).toBe('ashare')
    expect(activeView({ ...filter, quote: 'CNY' })).toBeNull()
    expect(activeView(emptyFilter())).toBe('all')
  })

  it('交易所顺序不影响判断', () => {
    expect(activeView({ ...applyView('ashare'), venues: ['bse', 'szse', 'sse'] })).toBe('ashare')
  })
})

describe('品种身份 = 代码@数据源（照 ATAS）', () => {
  it('解析与格式化', () => {
    expect(parseSymbolRef('ETH-USDT-SWAP@okx')).toEqual({ code: 'ETH-USDT-SWAP', venue: venueById('okx') })
    expect(formatSymbolRef('600519', 'sse')).toBe('600519@sse')
  })

  it('没有数据源或数据源未知时只有代码', () => {
    expect(parseSymbolRef('ESZ6')).toEqual({ code: 'ESZ6', venue: null })
    expect(parseSymbolRef('BTCUSDT@nowhere')).toEqual({ code: 'BTCUSDT', venue: null })
  })
})

describe('搜索词', () => {
  it('关键词顺序不限，剩下的是搜索文字', () => {
    expect(parseSymbolQuery('btc binance perp')).toMatchObject({ text: 'btc', venues: ['binance'], products: ['perp'] })
    expect(parseSymbolQuery('perp BTC binance')).toMatchObject({ text: 'BTC', venues: ['binance'], products: ['perp'] })
  })

  it('中文别名同样认', () => {
    expect(parseSymbolQuery('茅台 上交所 现货')).toMatchObject({ text: '茅台', venues: ['sse'], products: ['spot'] })
    expect(parseSymbolQuery('币安 永续 usdt')).toMatchObject({
      text: '',
      venues: ['binance'],
      products: ['perp'],
      quote: 'USDT',
    })
  })

  it('视图词与资产类别词；既是视图又是交易所的词按视图算，词表里也只列一次', () => {
    expect(parseSymbolQuery('cme es')).toMatchObject({ text: 'es', views: ['cme'] })
    expect(parseSymbolQuery('hk 700')).toMatchObject({ text: '700', views: ['hk'] })
    const words = TOKEN_LEGEND.flatMap(([, list]) => list)
    expect(new Set(words).size).toBe(words.length)
    expect(parseSymbolQuery('crypto stocks')).toMatchObject({ classes: ['crypto', 'stocks'] })
  })

  it('比值：含 / 的词不拆', () => {
    expect(parseSymbolQuery('SPY/GLD')).toMatchObject({ text: 'SPY/GLD', ratio: true })
    expect(parseSymbolQuery('btc')).toMatchObject({ ratio: false })
  })

  it('认出来的条件排成标签', () => {
    expect(queryChips(parseSymbolQuery('es cme 币安 永续 usdt')).map((chip) => textOf(chip))).toEqual([
      '芝商所 CME',
      'Binance',
      '永续',
      'USDT',
    ])
  })

  it('重复词只算一次，大小写不敏感', () => {
    expect(parseSymbolQuery('OKX okx Perp')).toMatchObject({ venues: ['okx'], products: ['perp'] })
  })
})

describe('交易所的时区（图表时区选「交易所」时用）', () => {
  it('每个交易所都写了浏览器认的 IANA 时区名（Intl 不认会抛）', () => {
    for (const venue of [...VENUES, SIM_VENUE])
      expect(() => new Intl.DateTimeFormat('en-US', { timeZone: venue.timeZone }), venue.id).not.toThrow()
  })

  it('品种按它的交易所给时区：A 股北京、美股纽约、加密货币与模拟市场 UTC；不认识的交易所是 null，不猜', () => {
    expect(symbolTimeZone('600519@sse')).toBe('Asia/Shanghai')
    expect(symbolTimeZone('AAPL@nasdaq')).toBe('America/New_York')
    expect(symbolTimeZone('ES@cme')).toBe('America/Chicago')
    expect(symbolTimeZone('BTCUSDT@binance')).toBe('UTC')
    expect(symbolTimeZone('SIM1USDT.P@sim')).toBe('UTC')
    expect(symbolTimeZone('X@nowhere')).toBeNull()
    expect(symbolTimeZone('BTC')).toBeNull()
  })
})
