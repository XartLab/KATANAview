// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyFilter, formatSymbolRef, type CnSegment } from './catalog'
import {
  contractSize,
  hasContractSize,
  nativeCode,
  searchInstruments,
  tradesRoundTheClock,
  type Instrument,
  type Quote24h,
} from './instruments'
import { parseSymbolQuery } from './query'
import okxDirectory from './fixtures/okx-directory.json'

const inst = (code: string, base: string, quote: string, product: 'spot' | 'perp'): Instrument => ({
  ref: formatSymbolRef(code.replace('.P', ''), 'BINANCE', product),
  code,
  symbol: code.replace('.P', ''),
  venue: 'BINANCE',
  category: 'crypto',
  product,
  base,
  quote,
  precision: 2,
  tickSize: 0.01,
})

const INSTRUMENTS = [
  inst('BTCUSDT', 'BTC', 'USDT', 'spot'),
  inst('BTCUSDT.P', 'BTC', 'USDT', 'perp'),
  inst('BTCUSDC', 'BTC', 'USDC', 'spot'),
  inst('BTCEUR', 'BTC', 'EUR', 'spot'),
  inst('ETHUSDT', 'ETH', 'USDT', 'spot'),
  inst('ETHBTC', 'ETH', 'BTC', 'spot'),
  inst('BTTCUSDT', 'BTTC', 'USDT', 'spot'),
  inst('WBTCUSDT', 'WBTC', 'USDT', 'spot'),
]
const QUOTES = new Map<string, Quote24h>([
  ['BTCUSDT.BINANCE', { last: 62000, changePercent: 1, quoteVolume: 2e9 }],
  ['BTCUSDT-PERP.BINANCE', { last: 62010, changePercent: 1.1, quoteVolume: 9e9 }],
  ['BTCUSDC.BINANCE', { last: 62000, changePercent: 1, quoteVolume: 3e8 }],
  ['ETHUSDT.BINANCE', { last: 2700, changePercent: -2, quoteVolume: 3e9 }],
  ['BTTCUSDT.BINANCE', { last: 0.0000007, changePercent: 0, quoteVolume: 5e6 }],
  ['WBTCUSDT.BINANCE', { last: 62000, changePercent: 1, quoteVolume: 1e7 }],
])

const search = (text: string, filter = emptyFilter()) =>
  searchInstruments(INSTRUMENTS, QUOTES, parseSymbolQuery(text), filter)

describe('品种搜索（按资产分组，照 OpenMarket）', () => {
  it('不输入时按成交额排资产，资产内按成交额排合约', () => {
    const rows = search('')
    expect(rows.map((row) => row.base)).toEqual(['BTC', 'ETH', 'WBTC', 'BTTC'])
    expect(rows[0].instruments.map((item) => item.instrument.code)).toEqual([
      'BTCUSDT.P',
      'BTCUSDT',
      'BTCUSDC',
      'BTCEUR',
    ])
  })

  it('资产名完全相同排最前，其次开头相同，再次包含（含交易对里出现的）', () => {
    expect(search('btc').map((row) => row.base)).toEqual(['BTC', 'WBTC', 'ETH'])
    expect(search('bt').map((row) => row.base)).toEqual(['BTC', 'BTTC', 'WBTC', 'ETH'])
  })

  it('关键词筛：永续、计价货币', () => {
    expect(search('btc perp').flatMap((row) => row.instruments.map((item) => item.instrument.code))).toEqual([
      'BTCUSDT.P',
    ])
    expect(search('usdc').flatMap((row) => row.instruments.map((item) => item.instrument.code))).toEqual(['BTCUSDC'])
  })

  it('左栏筛选：别的交易所 / 别的分类就没有结果', () => {
    expect(search('btc', { ...emptyFilter(), venues: ['OKX'] })).toEqual([])
    expect(search('btc', { ...emptyFilter(), category: 'stocks' })).toEqual([])
    expect(search('btc cme')).toEqual([])
  })

  it('比值暂不支持，返回空', () => {
    expect(search('BTCUSDT/ETHUSDT')).toEqual([])
  })
})

describe('tradesRoundTheClock', () => {
  it('目录里能确定一直开的只有加密货币类（含模拟市场）；别的类不确定，是 false', () => {
    expect(tradesRoundTheClock({ category: 'crypto' })).toBe(true)
    expect(tradesRoundTheClock({ category: 'stocks' })).toBe(false)
    expect(tradesRoundTheClock({ category: 'futures' })).toBe(false)
    expect(tradesRoundTheClock({ category: 'forex' })).toBe(false)
  })
})

describe('按中文简称搜', () => {
  const MAOTAI: Instrument = {
    ref: '600519.XSHG',
    code: '600519',
    symbol: '600519',
    venue: 'XSHG',
    category: 'stocks',
    product: 'spot',
    base: '600519',
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name: '贵州茅台',
  }
  const find = (text: string) =>
    searchInstruments([...INSTRUMENTS, MAOTAI], QUOTES, parseSymbolQuery(text), emptyFilter()).map((row) => row.base)

  it('简称的一部分、全名、代码都找得到', () => {
    expect(find('茅台')).toEqual(['600519'])
    expect(find('贵州茅台')).toEqual(['600519'])
    expect(find('600519')).toEqual(['600519'])
  })
})

describe('按拼音搜（目录里带的拼音，#2235）', () => {
  // 拼音是服务建目录时生成的（packages/service/src/pinyin.ts）；这里手写几只，测名次的次序，不测拼音怎么来的。
  const stock = (code: string, name: string, full: string, initials: string[]): Instrument => ({
    ref: `${code}.XSHG`,
    code,
    symbol: code,
    venue: 'XSHG',
    category: 'stocks',
    product: 'spot',
    base: code,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name,
    pinyin: { full: [full], initials },
  })
  const CATALOG = [
    stock('600903', '贵州燃气', 'guizhouranqi', ['gzrq']),
    stock('600519', '贵州茅台', 'guizhoumaotai', ['gzmt']),
  ]
  // 简称本身是拉丁字母的（名次 1）排在拼音命中（名次 3、4）前面。
  const LATIN = stock('603996', 'GZMT科技', 'gzmtkeji', ['gzmtkj'])
  const QUOTES = new Map<string, Quote24h>([
    ['600519.XSHG', { last: 1500, changePercent: 1, quoteVolume: 3e9 }],
    ['600903.XSHG', { last: 5, changePercent: 0, quoteVolume: 1e8 }],
  ])
  const find = (text: string, catalog = CATALOG) =>
    searchInstruments(catalog, QUOTES, parseSymbolQuery(text), emptyFilter()).map((row) => row.base)

  it('首字母、全拼、中文简称都把贵州茅台排第一；大小写不分', () => {
    for (const text of ['gzmt', 'GZMT', 'guizhoumaotai', '贵州茅台', '600519']) expect(find(text)[0]).toBe('600519')
  })

  it('拼音排在代码与简称的开头相同之后：简称里真有 GZMT 的排在拼音命中的前面', () => {
    expect(find('gzmt', [...CATALOG, LATIN])).toEqual(['603996', '600519'])
  })

  it('同一档里按成交额排（人民币计价算不进稳定币成交额，用各行自己的成交额）', () => {
    expect(find('gz')).toEqual(['600519', '600903'])
  })

  it('拼音只在目录给了的品种上起作用', () => {
    expect(find('maotai')).toEqual(['600519'])
    expect(searchInstruments(INSTRUMENTS, QUOTES, parseSymbolQuery('gzmt'), emptyFilter())).toEqual([])
  })
})

describe('A 股快捷筛选：沪、深、北、指数、ETF（#2235）', () => {
  const make = (code: string, venue: string, category: Instrument['category'], extra: Partial<Instrument> = {}) =>
    ({
      ref: `${code}.${venue}`,
      code,
      symbol: code,
      venue,
      category,
      product: 'spot',
      base: code,
      quote: 'CNY',
      precision: 2,
      tickSize: 0.01,
      ...extra,
    }) satisfies Instrument
  const CATALOG: Instrument[] = [
    make('600519', 'XSHG', 'stocks'),
    make('000001', 'XSHE', 'stocks'),
    make('920999', 'BJSE', 'stocks'),
    make('000001', 'XSHG', 'indices'),
    make('510300', 'XSHG', 'stocks', { kind: 'fund' }),
    make('159915', 'XSHE', 'stocks', { kind: 'fund' }),
  ]
  const refs = (segment: CnSegment | null) =>
    searchInstruments(CATALOG, new Map(), parseSymbolQuery(''), { ...emptyFilter(), segment }).flatMap((row) =>
      row.instruments.map((item) => item.instrument.ref),
    )

  it('沪深北只是各交易所的股票，不含 ETF 与指数', () => {
    expect(refs('sh')).toEqual(['600519.XSHG'])
    expect(refs('sz')).toEqual(['000001.XSHE'])
    expect(refs('bj')).toEqual(['920999.BJSE'])
  })

  it('指数、ETF 不分交易所；不给就是不限', () => {
    expect(refs('index')).toEqual(['000001.XSHG'])
    expect(refs('etf').sort()).toEqual(['159915.XSHE', '510300.XSHG'])
    expect(refs(null)).toHaveLength(6)
  })

  it('跨市场空搜索先列出每类已连接资产，稳定币成交额再高也挤不掉股票、指数、ETF 和美股', () => {
    const markets = [...INSTRUMENTS, ...CATALOG, make('AAPL', 'XNAS', 'stocks', { quote: 'USD' })]
    const first = (text: string) =>
      searchInstruments(markets, QUOTES, parseSymbolQuery(text), emptyFilter(), 5, 'markets').map(
        (row) => row.instruments[0].instrument.ref,
      )
    expect(first('')).toEqual(['BTCUSDT-PERP.BINANCE', '600519.XSHG', '000001.XSHG', '510300.XSHG', 'AAPL.XNAS'])
    expect(first('BTC')).toEqual(['BTCUSDT-PERP.BINANCE', 'WBTCUSDT.BINANCE', 'ETHBTC.BINANCE'])
    expect(first('ETF')).toEqual(['510300.XSHG', '159915.XSHE'])
    expect(first('000001.XSHG')).toEqual(['000001.XSHG'])
    expect(first('000001')).toEqual(['000001.XSHE', '000001.XSHG'])
    expect(first('AAPL')).toEqual(['AAPL.XNAS'])
    expect(first('无此品种')).toEqual([])
  })

  it('沪深同号：输入 6 位代码，股票排在指数前面，两个都列出，不看成交额', () => {
    // 指数排在目录前面、成交额也更大：排序仍以股票优先。
    const catalog = [
      make('000001', 'XSHG', 'indices'),
      make('000001', 'XSHE', 'stocks'),
      make('600519', 'XSHG', 'stocks'),
    ]
    const turnover = new Map<string, Quote24h>([
      ['000001.XSHG', { last: 3300, changePercent: 0, quoteVolume: 9e11 }],
      ['000001.XSHE', { last: 11, changePercent: 0, quoteVolume: 1e9 }],
    ])
    const refs = searchInstruments(catalog, turnover, parseSymbolQuery('000001'), emptyFilter(), 5, 'markets').map(
      (row) => row.instruments[0].instrument.ref,
    )
    expect(refs).toEqual(['000001.XSHE', '000001.XSHG'])
  })

  it('港股简繁、短代码和货币对都能直接搜，币种不覆盖外汇', () => {
    const instruments = [
      inst('EURUSDT', 'EUR', 'USDT', 'spot'),
      make('00700', 'XHKG', 'stocks', { name: '騰訊控股', alternateName: '腾讯控股' }),
      make('EURUSD', 'FX', 'forex', { base: 'EUR', quote: 'USD' }),
      make('EURJPY', 'FX', 'forex', { base: 'EUR', quote: 'JPY' }),
      make('US10Y', 'UST', 'bonds'),
      make('CN10Y', 'CGB', 'bonds'),
    ]
    const find = (q: string) =>
      searchInstruments(instruments, QUOTES, parseSymbolQuery(q), emptyFilter()).map((row) => row.base)
    for (const q of ['700', '0700.HK', '腾讯', '騰訊']) expect(find(q)[0]).toBe('00700')
    expect(find('EURUSD')[0]).toBe('EURUSD')
    expect(find('EUR/USD')).toEqual(['EURUSD'])
    expect(find('汇率')).toEqual(['EURUSD', 'EURJPY'])
    expect(find('美国国债')).toEqual(['US10Y'])
    expect(find('国债')).toEqual(['US10Y', 'CN10Y'])
  })

  it('美股视图覆盖 Alpaca 和 BIT 的股票与 ETF，排除同名的加密货币', () => {
    const venues = ['XNAS', 'XNYS', 'ARCX', 'XASE', 'BATS', 'BIT']
    const symbols = venues.map((venue, index) => make('US' + index, venue, 'stocks', { quote: 'USD' }))
    const markets = [...symbols, inst('US0USD', 'US0', 'USD', 'spot'), ...CATALOG]
    const found = searchInstruments(markets, QUOTES, parseSymbolQuery('美股'), emptyFilter())
    expect(found.flatMap((row) => row.instruments.map((item) => item.instrument.venue))).toEqual(venues)
  })

  it('市场词与品种类别能组合搜索，带 .US 的代码只命中美股目录', () => {
    const markets = [
      ...CATALOG,
      make('AAPL', 'BIT', 'stocks', { quote: 'USD' }),
      make('AAPL', 'XNAS', 'stocks', { quote: 'USD' }),
      inst('AAPLUSDT', 'AAPL', 'USDT', 'spot'),
    ]
    const refsOf = (text: string) =>
      searchInstruments(markets, QUOTES, parseSymbolQuery(text), emptyFilter()).flatMap((row) =>
        row.instruments.map((item) => item.instrument.ref),
      )
    expect(refsOf('A 股 指数')).toEqual(['000001.XSHG'])
    expect(refsOf('A股 ETF')).toEqual(['510300.XSHG', '159915.XSHE'])
    expect(refsOf('aapl.us')).toEqual(['AAPL.BIT', 'AAPL.XNAS'])
  })
})

describe('contractSize：每张合约折多少标的', () => {
  const perp = inst('BTCUSDT.P', 'BTC', 'USDT', 'perp')

  it('OKX 永续：unit_of_measure_qty 是 ctVal，contract_multiplier 是 1', () => {
    expect(contractSize({ ...perp, contractMultiplier: 1, unitOfMeasureQty: 0.01 })).toBe(0.01)
    expect(contractSize({ ...perp, contractMultiplier: 1, unitOfMeasureQty: 0.1 })).toBe(0.1)
  })

  it('两个字段相乘；只填一个时另一个按 1', () => {
    expect(contractSize({ contractMultiplier: 10, unitOfMeasureQty: 0.5 })).toBe(5)
    expect(contractSize({ contractMultiplier: 100 })).toBe(100)
    expect(contractSize({ unitOfMeasureQty: 0.01 })).toBe(0.01)
  })

  it('十进制安全：0.1 × 3 是 0.3，不是 0.30000000000000004', () => {
    expect(contractSize({ contractMultiplier: 3, unitOfMeasureQty: 0.1 })).toBe(0.3)
    expect(contractSize({ contractMultiplier: 7, unitOfMeasureQty: 0.01 })).toBe(0.07)
  })

  it('两个都没填缺省是 1（现货、股票、币安 U 本位：数量本来就是基础币）；hasContractSize 区分「没给」和「就是 1」', () => {
    expect(contractSize(perp)).toBe(1)
    expect(hasContractSize(perp)).toBe(false)
    expect(contractSize({ ...perp, unitOfMeasureQty: 1 })).toBe(1)
    expect(hasContractSize({ ...perp, unitOfMeasureQty: 1 })).toBe(true)
    expect(hasContractSize({ ...perp, contractMultiplier: 1 })).toBe(true)
  })
})

describe('交易所原生写法精确匹配（OKX 真实公开目录）', () => {
  // 样本：OKX 公开接口 instruments 的现货与永续，过一遍适配器（toInstrument）留下的 [instId, 币, 计价币, 产品]，只有代码字段。
  const rows = okxDirectory as unknown as [string, string, string, 'spot' | 'perp'][]
  const dir: Instrument[] = rows.map(([, base, quote, product]) => ({
    ...inst(base + quote + (product === 'perp' ? '.P' : ''), base, quote, product),
    ref: formatSymbolRef(base + quote, 'OKX', product),
    venue: 'OKX',
  }))
  const volume = new Map<string, Quote24h>()
  const found = (text: string, list: Instrument[] = dir) =>
    searchInstruments(list, volume, parseSymbolQuery(text), emptyFilter()).flatMap((row) =>
      row.instruments.map((item) => item.instrument),
    )

  it('样本有 1833 条（1260 现货、573 永续），nativeCode 还原的就是 instId', () => {
    expect(rows).toHaveLength(1833)
    dir.forEach((item, index) => expect(nativeCode(item)).toBe(rows[index][0]))
  })

  it('每一条用自己的原生代码、BASE/QUOTE、BASE_QUOTE 搜：币和计价币都对，一条不漏', () => {
    for (const [index, item] of dir.entries()) {
      const [instId, base, quote] = rows[index]
      expect(found(instId).map((x) => x.ref)).toEqual([item.ref])
      expect(found(instId.toLowerCase()).map((x) => x.ref)).toEqual([item.ref])
      for (const text of [`${base}/${quote}`, `${base}_${quote}`]) {
        const got = found(text)
        expect(got.map((x) => x.ref)).toContain(item.ref)
        for (const x of got) expect([x.base, x.quote]).toEqual([base, quote])
      }
    }
  })

  it('审查原例：目录里没有的币对不退到别的币（XSPYUSDC、MERLUSDC），带 - 的显示没有这个品种', () => {
    for (const text of ['PYUSD/USDC', 'PYUSD_USDC', 'RLUSD/USDC', 'RLUSD_USDC', 'PYUSD-USDC', 'ZZZZ-BTC']) {
      expect(rows.some(([id]) => id === text.replace(/[/_]/, '-'))).toBe(false)
      expect(found(text)).toEqual([])
    }
  })

  it('ETH-BTC、BTC-TRY、BTC-AUD 这类非稳定币计价也认', () => {
    for (const id of ['ETH-BTC', 'BTC-TRY', 'BTC-AUD']) {
      if (!rows.some(([x]) => x === id)) continue
      expect(found(id).map((x) => nativeCode(x))).toEqual([id])
    }
    expect(rows.some(([x]) => x === 'ETH-BTC')).toBe(true)
  })

  it('BTC-USDT 现货、BTC-USDT-SWAP 永续；/ 和 _ 在同一个币对里现货永续都给，永续成交额大排前面', () => {
    expect(found('BTC-USDT').map((x) => x.ref)).toEqual(['BTCUSDT.OKX'])
    expect(found('BTC-USDT-SWAP').map((x) => x.ref)).toEqual(['BTCUSDT-PERP.OKX'])
    expect(found('BTC-USDT-270326')).toEqual([])
    const quotes = new Map<string, Quote24h>([['BTCUSDT-PERP.OKX', { last: 1, changePercent: 0, quoteVolume: 9e9 }]])
    for (const text of ['BTC/USDT', 'BTC_USDT'])
      expect(
        searchInstruments(dir, quotes, parseSymbolQuery(text), emptyFilter())[0].instruments.map(
          (x) => x.instrument.ref,
        ),
      ).toEqual(['BTCUSDT-PERP.OKX', 'BTCUSDT.OKX'])
  })

  it('勾选的产品筛选跟 - 写法冲突：以写法为准', () => {
    const only = { ...emptyFilter(), products: ['perp' as const] }
    expect(
      searchInstruments(dir, volume, parseSymbolQuery('BTC-USDT'), only).map((r) => r.instruments[0].instrument.ref),
    ).toEqual(['BTCUSDT.OKX'])
  })

  it('外汇 EUR/USD：目录里有这个币对就给币对，没有才当比值（没有结果、界面画「比值」）', () => {
    const eurusd: Instrument = { ...inst('EURUSD', 'EUR', 'USD', 'spot'), category: 'forex', venue: 'FOREX' }
    expect(found('EUR/USD', [...dir, eurusd]).map((x) => x.code)).toEqual(['EURUSD'])
    expect(found('EUR/USD')).toEqual([])
    expect(parseSymbolQuery('BTC/ETH').ratio).toBe(true)
  })
})
