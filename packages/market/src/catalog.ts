// SPDX-License-Identifier: AGPL-3.0-only
// 品种目录照 OpenMarket 的品种搜索：分类页签、交易所（按分类列出、可多选）、计价货币、产品类型、已保存视图。
// 这里只有目录（交易所与它们开的市场），没有任何品种与行情——品种列表来自已连接的数据源。
// 品种身份是「代码.场所」（决策记录 0044）：同一个代码在不同场所是不同的品种；数据源不是身份的一部分，用哪个源由路由选。

import type { Message } from './wire/message'
import { BSE_RULES, SH_SZ_RULES } from './rules-cn'
import type { TradingRules } from './rules'

export const CATEGORIES = [
  ['all', /*i18n*/ { id: 'market.category.all', message: '全部' }],
  ['crypto', /*i18n*/ { id: 'market.category.crypto', message: '加密货币' }],
  ['stocks', /*i18n*/ { id: 'market.category.stocks', message: '股票' }],
  ['futures', /*i18n*/ { id: 'market.category.futures', message: '期货' }],
  ['bonds', /*i18n*/ { id: 'market.category.bonds', message: '债券' }],
  ['forex', /*i18n*/ { id: 'market.category.forex', message: '外汇' }],
  ['commodities', /*i18n*/ { id: 'market.category.commodities', message: '大宗商品' }],
  ['indices', /*i18n*/ { id: 'market.category.indices', message: '指数' }],
  ['options', /*i18n*/ { id: 'market.category.options', message: '期权' }],
  ['economy', /*i18n*/ { id: 'market.category.economy', message: '经济' }],
] as const satisfies readonly (readonly [string, Message])[]
export type Category = (typeof CATEGORIES)[number][0]
export type AssetClass = Exclude<Category, 'all'>

export const PRODUCTS = [
  ['spot', /*i18n*/ { id: 'market.product.spot', message: '现货' }],
  ['perp', /*i18n*/ { id: 'market.product.perp', message: '永续' }],
  ['future', /*i18n*/ { id: 'market.product.future', message: '期货' }],
  ['option', /*i18n*/ { id: 'market.product.option', message: '期权' }],
] as const satisfies readonly (readonly [string, Message])[]
export type ProductType = (typeof PRODUCTS)[number][0]

export const QUOTES = ['USD', 'USDT', 'USDC', 'EUR', 'CNY', 'HKD', 'KRW'] as const
export type Quote = (typeof QUOTES)[number]

export type Venue = {
  simulated?: boolean
  /**
   * 场所代码（决策记录 0044）：品种 id「代码.场所」里点后面的那段。A 股与美股、港股、芝商所用 ISO 10383 的 MIC（XSHG、XSHE、XNAS……；
   * 北交所 BJSE 待核对，见 venue.ts；XNAS、XNYS、XCBO、XCME、XHKG 是众所周知的 MIC，没逐个核对 ISO 官方表）；加密交易所没有 MIC，
   * 用交易所英文名大写（BINANCE、OKX，照 NautilusTrader）；SIM 是模拟市场。
   */
  id: string
  /** 搜索与「更多」词表里的主词（小写，用户习惯的写法：sse、binance），不把场所代码摆到用户眼前。 */
  word: string
  /** 专名（Binance、CME）直接写字符串，不翻译；有中文名的（上交所）写消息描述符，界面按语言翻。 */
  name: string | Message
  /** 没有 logo 时的字母块（OpenMarket 无图时也是字母块）。同 name：中文的字写消息描述符。 */
  mark: string | Message
  classes: readonly AssetClass[]
  products: readonly ProductType[]
  aliases?: readonly string[]
  /**
   * 交易所所在的时区（IANA 名）：图表时区选「交易所」时按它画。照 TradingView 的 LibrarySymbolInfo.timezone（品种带交易所时区，
   * 2026-10-17 读自 issue #193 的转述，原页待核对）。加密货币交易所 7×24、没有本地的「一天」，一律 UTC（币安等日线就是 UTC 0 点切）；
   * 传统交易所写所在地：CME 芝加哥、CBOE 芝加哥（指数与期权的时段按芝加哥时间，待核对）、纳斯达克与纽交所纽约、沪深上海、港交所香港。
   * 交易时段与按交易所日历切日线是 #193 的第二步，不在这里。
   */
  timeZone: string
  /** 交易规则的默认值（决策记录 0019）：品种按板块、标记、类别再叠（rules.ts 的 rulesFor）。没有就是没有这些规则（加密货币交易所等）。 */
  rules?: TradingRules
}

export const VENUES: readonly Venue[] = [
  {
    id: 'HYPERLIQUID',
    word: 'hyperliquid',
    timeZone: 'UTC',
    name: 'Hyperliquid',
    mark: 'HL',
    classes: ['crypto', 'stocks', 'commodities', 'indices'],
    products: ['spot', 'perp'],
    aliases: ['hl'],
  },
  {
    id: 'BINANCE',
    word: 'binance',
    timeZone: 'UTC',
    name: 'Binance',
    mark: 'BN',
    classes: ['crypto', 'stocks', 'options'],
    products: ['spot', 'perp', 'future', 'option'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['币安'],
  },
  {
    id: 'COINBASE',
    word: 'coinbase',
    timeZone: 'UTC',
    name: 'Coinbase',
    mark: 'CB',
    classes: ['crypto'],
    products: ['spot', 'perp', 'future'],
  },
  {
    id: 'BYBIT',
    word: 'bybit',
    timeZone: 'UTC',
    name: 'Bybit',
    mark: 'BY',
    classes: ['crypto', 'stocks', 'options'],
    products: ['spot', 'perp', 'future', 'option'],
  },
  {
    id: 'OKX',
    word: 'okx',
    timeZone: 'UTC',
    name: 'OKX',
    mark: 'OK',
    classes: ['crypto', 'stocks', 'options'],
    products: ['spot', 'perp', 'future', 'option'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['欧易'],
  },
  {
    id: 'DERIBIT',
    word: 'deribit',
    timeZone: 'UTC',
    name: 'Deribit',
    mark: 'DR',
    classes: ['crypto', 'options'],
    products: ['perp', 'future', 'option'],
  },
  {
    id: 'GATE',
    word: 'gate',
    timeZone: 'UTC',
    name: 'Gate',
    mark: 'GT',
    classes: ['crypto', 'stocks'],
    products: ['spot', 'perp', 'future'],
  },
  {
    id: 'BITFINEX',
    word: 'bitfinex',
    timeZone: 'UTC',
    name: 'Bitfinex',
    mark: 'BF',
    classes: ['crypto'],
    products: ['spot', 'perp'],
  },
  {
    id: 'BITMEX',
    word: 'bitmex',
    timeZone: 'UTC',
    name: 'BitMEX',
    mark: 'BX',
    classes: ['crypto'],
    products: ['perp', 'future'],
  },
  {
    id: 'BITSTAMP',
    word: 'bitstamp',
    timeZone: 'UTC',
    name: 'Bitstamp',
    mark: 'BS',
    classes: ['crypto'],
    products: ['spot'],
  },
  { id: 'UPBIT', word: 'upbit', timeZone: 'UTC', name: 'Upbit', mark: 'UP', classes: ['crypto'], products: ['spot'] },
  {
    id: 'XCME',
    word: 'cme',
    timeZone: 'America/Chicago',
    name: 'CME',
    mark: 'CM',
    classes: ['futures', 'commodities', 'indices', 'forex', 'options'],
    products: ['future', 'option'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['芝商所'],
  },
  {
    id: 'TXSE',
    word: 'txse',
    timeZone: 'America/Chicago',
    name: 'Texas Stock Exchange',
    mark: 'TX',
    classes: ['stocks'],
    products: ['spot'],
  },
  {
    id: 'XNAS',
    word: 'nasdaq',
    timeZone: 'America/New_York',
    name: 'NASDAQ',
    mark: 'NQ',
    classes: ['stocks', 'indices'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['纳斯达克'],
  },
  {
    id: 'XNYS',
    word: 'nyse',
    timeZone: 'America/New_York',
    name: 'NYSE',
    mark: 'NY',
    classes: ['stocks'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['纽交所'],
  },
  {
    id: 'ARCX',
    word: 'arca',
    timeZone: 'America/New_York',
    name: 'NYSE Arca',
    mark: 'AR',
    classes: ['stocks'],
    products: ['spot'],
  },
  {
    id: 'XASE',
    word: 'amex',
    timeZone: 'America/New_York',
    name: 'NYSE American',
    mark: 'AM',
    classes: ['stocks'],
    products: ['spot'],
    aliases: ['nyse-american'],
  },
  {
    id: 'BATS',
    word: 'bats',
    timeZone: 'America/New_York',
    name: 'Cboe BZX',
    mark: 'BZ',
    classes: ['stocks'],
    products: ['spot'],
    aliases: ['bzx'],
  },
  {
    // BIT 证券只报美股代码，场所保留行情来源，不推测上市交易所。
    id: 'BIT',
    word: 'bit',
    timeZone: 'America/New_York',
    name: 'BIT',
    mark: 'BI',
    classes: ['stocks'],
    products: ['spot'],
  },
  {
    id: 'XCBO',
    word: 'cboe',
    timeZone: 'America/Chicago',
    name: 'CBOE',
    mark: 'CE',
    classes: ['stocks', 'indices', 'options'],
    products: ['spot', 'option'],
  },
  {
    id: 'XSHG',
    word: 'sse',
    timeZone: 'Asia/Shanghai',
    name: /*i18n*/ { id: 'market.venue.sse.name', message: '上交所' },
    mark: /*i18n*/ { id: 'market.venue.sse.mark', message: '沪' },
    classes: ['stocks', 'indices'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['sh', '上海'],
    rules: SH_SZ_RULES,
  },
  {
    id: 'XSHE',
    word: 'szse',
    timeZone: 'Asia/Shanghai',
    name: /*i18n*/ { id: 'market.venue.szse.name', message: '深交所' },
    mark: /*i18n*/ { id: 'market.venue.szse.mark', message: '深' },
    classes: ['stocks', 'indices'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['sz', '深圳'],
    rules: SH_SZ_RULES,
  },
  {
    id: 'BJSE',
    word: 'bse',
    timeZone: 'Asia/Shanghai',
    name: /*i18n*/ { id: 'market.venue.bse.name', message: '北交所' },
    mark: /*i18n*/ { id: 'market.venue.bse.mark', message: '北' },
    classes: ['stocks', 'indices'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['bj', '北京'],
    rules: BSE_RULES,
  },
  // 公开参考序列按发布方区分。代码的后缀标识数据出处，不是可交易的场所。
  {
    id: 'UST',
    word: 'treasury',
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索别名。
    aliases: ['美国国债', '美债', '美国国债收益率'],
    timeZone: 'America/New_York',
    name: /*i18n*/ { id: 'market.venue.ust.name', message: '美国财政部' },
    mark: 'US',
    classes: ['bonds'],
    products: [],
  },
  {
    id: 'CGB',
    word: 'cgb',
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索别名。
    aliases: ['中国国债', '中债', '中国国债收益率'],
    timeZone: 'Asia/Shanghai',
    name: /*i18n*/ { id: 'market.venue.cgb.name', message: '中国财政部' },
    mark: 'CN',
    classes: ['bonds'],
    products: [],
  },
  {
    id: 'FX',
    word: 'ecb',
    timeZone: 'Europe/Berlin',
    name: /*i18n*/ { id: 'market.venue.fx.name', message: '欧洲央行' },
    mark: 'FX',
    classes: ['forex'],
    products: ['spot'],
  },
  {
    id: 'XHKG',
    word: 'hkex',
    timeZone: 'Asia/Hong_Kong',
    name: /*i18n*/ { id: 'market.venue.hkex.name', message: '港交所' },
    mark: /*i18n*/ { id: 'market.venue.hkex.mark', message: '港' },
    classes: ['stocks', 'indices', 'futures', 'options'],
    products: ['spot', 'future', 'option'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['香港'],
  },
]

/** 模拟市场（决策记录 0009）：只在开发与测试里有数据。能按代码解析出来，但不进交易所列表。 */
export const SIM_VENUE: Venue = {
  simulated: true,
  id: 'SIM',
  word: 'sim',
  timeZone: 'UTC',
  name: /*i18n*/ { id: 'market.venue.sim.name', message: '模拟' },
  mark: /*i18n*/ { id: 'market.venue.sim.mark', message: '模' },
  classes: ['crypto'],
  products: ['spot', 'perp'],
}

/** 公式品种（formula.ts）的场所：不是交易所，品种由各条腿现拼，目录里没有，下不了单。同 SIM，不进交易所列表。 */
export const FORMULA_VENUE = 'FORMULA'
const FORMULA: Venue = {
  id: FORMULA_VENUE,
  word: 'formula',
  timeZone: 'UTC',
  name: /*i18n*/ { id: 'market.venue.formula.name', message: '公式' },
  mark: /*i18n*/ { id: 'market.venue.formula.mark', message: 'ƒ' },
  classes: [],
  products: [],
}

const VENUE_INDEX = new Map([...VENUES, SIM_VENUE, FORMULA].map((venue) => [venue.id, venue]))

/**
 * 运行时场所：数据源声明了、内置表里没有的场所（用户在「连接」里登记的，决策记录 0044「用户源」）。
 * 品种 id「代码.场所」要靠它认出场所，不然面板把这个品种当成「不认识」、找不到供数的数据源（#2258）。
 * 只认代码：名字、时区、MIC 内置表之外的场所没有可靠来源，不猜（时区先按 UTC，同模拟市场；登记时写的时区「现在只登记与显示」）。
 * 不进 VENUES，所以不出现在交易所筛选与分类里；内置的同名场所以内置为准。
 */
const runtimeVenues = new Map<string, Venue>()

/** 整批换掉运行时场所（服务的数据源清单变了就重设，下线的数据源带走它的场所）。 */
export function setRuntimeVenues(codes: readonly string[]): void {
  runtimeVenues.clear()
  for (const code of codes) {
    if (code === '' || VENUE_INDEX.has(code)) continue
    runtimeVenues.set(code, {
      id: code,
      word: code.toLowerCase(),
      timeZone: 'UTC',
      name: code,
      mark: code.slice(0, 2),
      classes: [],
      products: ['spot', 'perp'],
    })
  }
}

export const venueById = (id: string): Venue | undefined => VENUE_INDEX.get(id) ?? runtimeVenues.get(id)

/** 按搜索主词（小写）找场所，内置的（含模拟市场）先，再找运行时登记的；自选文本导入用。 */
export const venueByWord = (word: string): Venue | undefined =>
  [...VENUE_INDEX.values()].find((venue) => venue.word === word) ??
  [...runtimeVenues.values()].find((venue) => venue.word === word)

export const venuesFor = (category: Category): readonly Venue[] =>
  category === 'all' ? VENUES : VENUES.filter((venue) => venue.classes.includes(category))

const CATEGORY_PRODUCTS: Record<Category, readonly ProductType[]> = {
  all: ['spot', 'perp', 'future', 'option'],
  crypto: ['spot', 'perp', 'future', 'option'],
  stocks: ['spot', 'perp'],
  futures: ['future', 'option'],
  bonds: [],
  forex: ['spot', 'future'],
  commodities: ['spot', 'perp', 'future'],
  indices: ['spot', 'perp', 'future'],
  options: ['option'],
  economy: [],
}
export const productsFor = (category: Category): readonly ProductType[] => CATEGORY_PRODUCTS[category]
export const productName = (id: ProductType): Message => PRODUCTS.find(([key]) => key === id)![1]
export const categoryName = (id: Category): Message => CATEGORIES.find(([key]) => key === id)![1]

/**
 * A 股的快捷筛选（#2235）：沪、深、北是各交易所的股票（不含 ETF 与指数），指数与 ETF 不分交易所。
 * 照通达信键盘精灵与行情软件的「沪深京 A 股 / 指数 / 基金」分法（行情软件的通行分法，没有逐家核对，待核对）。
 * 板块（概念、行业）不在这里：它们不是目录里的品种（通达信板块指数没有价，目录不收，ashare/symbols.ts 的 kindOf），先不出这个入口。
 */
export const CN_SEGMENTS = [
  ['sh', /*i18n*/ { id: 'market.segment.sh', message: '沪' }],
  ['sz', /*i18n*/ { id: 'market.segment.sz', message: '深' }],
  ['bj', /*i18n*/ { id: 'market.segment.bj', message: '北' }],
  ['index', /*i18n*/ { id: 'market.segment.index', message: '指数' }],
  ['etf', /*i18n*/ { id: 'market.segment.etf', message: 'ETF' }],
] as const satisfies readonly (readonly [string, Message])[]
export type CnSegment = (typeof CN_SEGMENTS)[number][0]

/** 沪深北三家 A 股交易所。 */
export const CN_VENUES: readonly string[] = ['XSHG', 'XSHE', 'BJSE']
export const isCnVenue = (venue: string): boolean => CN_VENUES.includes(venue)
const US_VENUES: readonly string[] = ['XNAS', 'XNYS', 'XCBO', 'ARCX', 'XASE', 'BATS', 'TXSE', 'BIT']
export const isUsVenue = (venue: string): boolean => US_VENUES.includes(venue)

export function inCnSegment(
  instrument: { venue: string; category: AssetClass; kind?: 'stock' | 'fund' | 'convertible' },
  segment: CnSegment,
): boolean {
  if (segment === 'index') return instrument.category === 'indices'
  if (segment === 'etf') return instrument.kind === 'fund'
  const venue = segment === 'sh' ? 'XSHG' : segment === 'sz' ? 'XSHE' : 'BJSE'
  return instrument.venue === venue && instrument.category === 'stocks' && instrument.kind !== 'fund'
}

export type SymbolFilter = {
  category: Category
  venues: string[]
  quote: Quote | null
  products: ProductType[]
  /** A 股快捷筛选；不给是不限（只有 A 股语境里的搜索会设，见 SymbolSearch）。 */
  segment?: CnSegment | null
}
export const emptyFilter = (): SymbolFilter => ({ category: 'all', venues: [], quote: null, products: [] })

/** 已保存视图 = 一组预设筛选（OpenMarket 的 Hyperliquid / 芝商所 CME 等）。A 股、港股、美股也是视图，不单开页签。 */
export type SavedView = {
  id: string
  /** 专名（Hyperliquid）写字符串，有中文的写消息描述符。 */
  name: string | Message
  category: Category
  venues?: readonly string[]
  products?: readonly ProductType[]
}
export const SAVED_VIEWS: readonly SavedView[] = [
  { id: 'all', name: /*i18n*/ { id: 'market.view.all', message: '全部' }, category: 'all' },
  { id: 'hyperliquid', name: 'Hyperliquid', category: 'crypto', venues: ['HYPERLIQUID'] },
  { id: 'cme', name: /*i18n*/ { id: 'market.view.cme', message: '芝商所 CME' }, category: 'futures', venues: ['XCME'] },
  {
    id: 'us',
    name: /*i18n*/ { id: 'market.view.us', message: '美股' },
    category: 'stocks',
    venues: US_VENUES,
  },
  { id: 'hk', name: /*i18n*/ { id: 'market.view.hk', message: '港股' }, category: 'stocks', venues: ['XHKG'] },
  {
    id: 'ashare',
    name: /*i18n*/ { id: 'market.view.ashare', message: 'A 股' },
    // 目录包括沪深北的指数，按交易所圈定范围。股票、指数等类别由额外的搜索词筛选。
    category: 'all',
    venues: CN_VENUES,
  },
]

export function applyView(id: string): SymbolFilter {
  const view = SAVED_VIEWS.find((item) => item.id === id) ?? SAVED_VIEWS[0]
  return {
    category: view.category,
    venues: [...(view.venues ?? [])],
    quote: null,
    products: [...(view.products ?? [])],
  }
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item))

export function activeView(filter: SymbolFilter): string | null {
  const view = SAVED_VIEWS.find(
    (item) =>
      item.category === filter.category &&
      filter.quote === null &&
      sameSet(item.venues ?? [], filter.venues) &&
      sameSet(item.products ?? [], filter.products),
  )
  return view?.id ?? null
}

export type SymbolRef = {
  /** 显示用的代码：永续写成「代码.P」（BTCUSDT-PERP.BINANCE 显示 BTCUSDT.P），跟品种目录的 code 一个写法。 */
  code: string
  venue: Venue | null
}

/** 永续在品种 id 里的后缀（决策记录 0044 第 3 条，NautilusTrader 的写法）。 */
export const PERP_SUFFIX = '-PERP'

/** 品种 id（代码.场所）拆成显示代码与场所；场所取最后一个点之后的部分，没有点时场所是 null。 */
export function parseSymbolRef(ref: string): SymbolRef {
  const dot = ref.lastIndexOf('.')
  if (dot <= 0) return { code: ref, venue: null }
  // 公式品种的代码里每条腿是「代码@场所」，显示时去掉场所。
  const venue = ref.slice(dot + 1)
  const raw = venue === FORMULA_VENUE ? ref.slice(0, dot).replace(/@[^\s+*/^()]+/g, '') : ref.slice(0, dot)
  return {
    code: raw.replace(new RegExp(`${PERP_SUFFIX}(?=[\\s+*/^()]|$)`, 'g'), '.P'),
    venue: venueById(venue) ?? null,
  }
}

/** 显示用的代码（BTCUSDT.P）加场所换回品种 id：parseSymbolRef 的逆；永续的 .P 写回 -PERP 后缀。 */
export const refOfDisplayCode = (code: string, venue: string): string =>
  code.endsWith('.P') ? formatSymbolRef(code.slice(0, -2), venue, 'perp') : formatSymbolRef(code, venue)

/** 品种所在场所的时区；场所不认识或不是「代码.场所」时是 null（不猜）。 */
export const symbolTimeZone = (ref: string): string | null => parseSymbolRef(ref).venue?.timeZone ?? null

/** 交易所原始代码、场所、产品换成品种 id：永续加 -PERP 后缀（同一场所里现货与永续共用代码）。 */
export const formatSymbolRef = (symbol: string, venue: string, product: ProductType = 'spot') =>
  `${symbol}${product === 'perp' ? PERP_SUFFIX : ''}.${venue}`
