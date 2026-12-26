// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from './wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  CATEGORIES,
  SAVED_VIEWS,
  VENUES,
  activeView,
  applyView,
  emptyFilter,
  formatSymbolRef,
  refOfDisplayCode,
  parseSymbolRef,
  productsFor,
  setRuntimeVenues,
  SIM_VENUE,
  symbolTimeZone,
  venueById,
  venueByWord,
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
    expect(stocks).toContain('XSHG')
    expect(stocks).toContain('XNAS')
    expect(stocks).not.toContain('UPBIT')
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
    expect(filter).toMatchObject({ category: 'all', venues: ['XSHG', 'XSHE', 'BJSE'] })
    expect(activeView(filter)).toBe('ashare')
    expect(activeView({ ...filter, quote: 'CNY' })).toBeNull()
    expect(activeView(emptyFilter())).toBe('all')
  })

  it('交易所顺序不影响判断', () => {
    expect(activeView({ ...applyView('ashare'), venues: ['BJSE', 'XSHE', 'XSHG'] })).toBe('ashare')
  })
})

describe('品种身份 = 代码.场所（决策记录 0044）', () => {
  it('解析与格式化', () => {
    expect(parseSymbolRef('ETH-USDT-SWAP.OKX')).toEqual({ code: 'ETH-USDT-SWAP', venue: venueById('OKX') })
    expect(formatSymbolRef('600519', 'XSHG')).toBe('600519.XSHG')
    // 场所取最后一个点之后的部分，代码里可以有点；永续的后缀 -PERP 显示成 .P（界面显示照旧），显示代码能换回 id
    expect(parseSymbolRef('BRK.B.XNYS').code).toBe('BRK.B')
    expect(formatSymbolRef('BTCUSDT', 'BINANCE', 'perp')).toBe('BTCUSDT-PERP.BINANCE')
    expect(parseSymbolRef('BTCUSDT-PERP.BINANCE')).toEqual({ code: 'BTCUSDT.P', venue: venueById('BINANCE') })
    expect(refOfDisplayCode('BTCUSDT.P', 'BINANCE')).toBe('BTCUSDT-PERP.BINANCE')
    expect(refOfDisplayCode('BTCUSDT', 'BINANCE')).toBe('BTCUSDT.BINANCE')
  })

  it('没有数据源或数据源未知时只有代码', () => {
    expect(parseSymbolRef('ESZ6')).toEqual({ code: 'ESZ6', venue: null })
    expect(parseSymbolRef('BTCUSDT.NOWHERE')).toEqual({ code: 'BTCUSDT', venue: null })
  })
})

describe('搜索词', () => {
  it('关键词顺序不限，剩下的是搜索文字', () => {
    expect(parseSymbolQuery('btc binance perp')).toMatchObject({ text: 'btc', venues: ['BINANCE'], products: ['perp'] })
    expect(parseSymbolQuery('perp BTC binance')).toMatchObject({ text: 'BTC', venues: ['BINANCE'], products: ['perp'] })
  })

  it('带分隔符的写法：币和计价币两边都要对上，任何计价币都认；只有 - 写法另外认产品', () => {
    expect(parseSymbolQuery('BTC-USDT-SWAP')).toMatchObject({ native: 'BTC-USDT-SWAP', pair: null, text: '' })
    expect(parseSymbolQuery('btc-usdt')).toMatchObject({ native: 'BTC-USDT', pair: null })
    expect(parseSymbolQuery('ETH-BTC')).toMatchObject({ native: 'ETH-BTC' })
    expect(parseSymbolQuery('BTC-TRY')).toMatchObject({ native: 'BTC-TRY' })
    expect(parseSymbolQuery('ETH-USDT-SPOT')).toMatchObject({ native: 'ETH-USDT' })
    expect(parseSymbolQuery('BTC-USDT-270326')).toMatchObject({ native: 'BTC-USDT-270326' })
    expect(parseSymbolQuery('BTC/USDT')).toMatchObject({
      native: null,
      pair: { base: 'BTC', quote: 'USDT' },
      ratio: true,
    })
    expect(parseSymbolQuery('sol_aud')).toMatchObject({ native: null, pair: { base: 'SOL', quote: 'AUD' } })
    expect(parseSymbolQuery('EUR/USD')).toMatchObject({ pair: { base: 'EUR', quote: 'USD' }, ratio: true })
    expect(parseSymbolQuery('BTC/ETH')).toMatchObject({ pair: { base: 'BTC', quote: 'ETH' }, ratio: true })
    expect(parseSymbolQuery('btc-')).toMatchObject({ native: null, text: 'btc-' })
  })

  it('中文别名同样认', () => {
    expect(parseSymbolQuery('茅台 上交所 现货')).toMatchObject({ text: '茅台', venues: ['XSHG'], products: ['spot'] })
    expect(parseSymbolQuery('币安 永续 usdt')).toMatchObject({
      text: '',
      venues: ['BINANCE'],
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
    expect(parseSymbolQuery('OKX okx Perp')).toMatchObject({ venues: ['OKX'], products: ['perp'] })
  })
})

describe('交易所的时区（图表时区选「交易所」时用）', () => {
  it('每个交易所都写了浏览器认的 IANA 时区名（Intl 不认会抛）', () => {
    for (const venue of [...VENUES, SIM_VENUE])
      expect(() => new Intl.DateTimeFormat('en-US', { timeZone: venue.timeZone }), venue.id).not.toThrow()
  })

  it('品种按它的交易所给时区：A 股北京、美股纽约、加密货币与模拟市场 UTC；不认识的交易所是 null，不猜', () => {
    expect(symbolTimeZone('600519.XSHG')).toBe('Asia/Shanghai')
    expect(symbolTimeZone('AAPL.XNAS')).toBe('America/New_York')
    expect(symbolTimeZone('ES.XCME')).toBe('America/Chicago')
    expect(symbolTimeZone('BTCUSDT.BINANCE')).toBe('UTC')
    expect(symbolTimeZone('SIM1USDT-PERP.SIM')).toBe('UTC')
    expect(symbolTimeZone('X.NOWHERE')).toBeNull()
    expect(symbolTimeZone('BTC')).toBeNull()
  })
})

describe('运行时场所（用户登记的，决策记录 0044「用户源」）', () => {
  afterEach(() => setRuntimeVenues([]))

  it('数据源声明了、内置表里没有的场所，品种 id 里的场所认得出来：不然图表把它当「不认识的品种」', () => {
    expect(parseSymbolRef('BTCUSDT.MYEXCH').venue).toBeNull()
    setRuntimeVenues(['MYEXCH'])
    expect(parseSymbolRef('BTCUSDT.MYEXCH')).toMatchObject({ code: 'BTCUSDT', venue: { id: 'MYEXCH' } })
    expect(parseSymbolRef('BTCUSDT-PERP.MYEXCH').code).toBe('BTCUSDT.P')
  })

  it('不进交易所列表与分类筛选；整批替换，换掉的场所不再认得', () => {
    setRuntimeVenues(['MYEXCH', 'OTHER'])
    expect(VENUES.some((venue) => venue.id === 'MYEXCH')).toBe(false)
    expect(venuesFor('all').some((venue) => venue.id === 'MYEXCH')).toBe(false)
    setRuntimeVenues(['OTHER'])
    expect(venueById('MYEXCH')).toBeUndefined()
    expect(venueById('OTHER')?.id).toBe('OTHER')
  })

  it('按搜索主词找场所：内置的（含模拟市场）与运行时登记的都认，大小写由调用方先转小写', () => {
    expect(venueByWord('binance')?.id).toBe('BINANCE')
    expect(venueByWord('sim')?.id).toBe('SIM')
    expect(venueByWord('myexch')).toBeUndefined()
    setRuntimeVenues(['MYEXCH'])
    expect(venueByWord('myexch')?.id).toBe('MYEXCH')
  })

  it('内置场所不被盖掉', () => {
    const before = venueById('BINANCE')
    setRuntimeVenues(['BINANCE'])
    expect(venueById('BINANCE')).toBe(before)
  })
})
