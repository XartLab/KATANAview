// SPDX-License-Identifier: AGPL-3.0-only
// 品种目录照 OpenMarket 的品种搜索：分类页签、交易所（按分类列出、可多选）、计价货币、产品类型、已保存视图。
// 这里只有目录（交易所与它们开的市场），没有任何品种与行情——品种列表来自已连接的数据源。
// 品种身份照 ATAS：代码@数据源，同一个代码在不同交易所是不同的品种。

import type { Message } from './wire/message'
import { BSE_RULES, SH_SZ_RULES } from './rules-cn'
import type { TradingRules } from './rules'

export const CATEGORIES = [
  ['all', /*i18n*/ { id: 'market.category.all', message: '全部' }],
  ['crypto', /*i18n*/ { id: 'market.category.crypto', message: '加密货币' }],
  ['stocks', /*i18n*/ { id: 'market.category.stocks', message: '股票' }],
  ['futures', /*i18n*/ { id: 'market.category.futures', message: '期货' }],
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
  id: string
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
    id: 'hyperliquid',
    timeZone: 'UTC',
    name: 'Hyperliquid',
    mark: 'HL',
    classes: ['crypto', 'stocks', 'commodities', 'indices'],
    products: ['spot', 'perp'],
    aliases: ['hl'],
  },
  {
    id: 'binance',
    timeZone: 'UTC',
    name: 'Binance',
    mark: 'BN',
    classes: ['crypto', 'stocks', 'options'],
    products: ['spot', 'perp', 'future', 'option'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['币安'],
  },
  {
    id: 'coinbase',
    timeZone: 'UTC',
    name: 'Coinbase',
    mark: 'CB',
    classes: ['crypto'],
    products: ['spot', 'perp', 'future'],
  },
  {
    id: 'bybit',
    timeZone: 'UTC',
    name: 'Bybit',
    mark: 'BY',
    classes: ['crypto', 'stocks', 'options'],
    products: ['spot', 'perp', 'future', 'option'],
  },
  {
    id: 'okx',
    timeZone: 'UTC',
    name: 'OKX',
    mark: 'OK',
    classes: ['crypto', 'stocks', 'options'],
    products: ['spot', 'perp', 'future', 'option'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['欧易'],
  },
  {
    id: 'deribit',
    timeZone: 'UTC',
    name: 'Deribit',
    mark: 'DR',
    classes: ['crypto', 'options'],
    products: ['perp', 'future', 'option'],
  },
  {
    id: 'gate',
    timeZone: 'UTC',
    name: 'Gate',
    mark: 'GT',
    classes: ['crypto', 'stocks'],
    products: ['spot', 'perp', 'future'],
  },
  { id: 'bitfinex', timeZone: 'UTC', name: 'Bitfinex', mark: 'BF', classes: ['crypto'], products: ['spot', 'perp'] },
  { id: 'bitmex', timeZone: 'UTC', name: 'BitMEX', mark: 'BX', classes: ['crypto'], products: ['perp', 'future'] },
  { id: 'bitstamp', timeZone: 'UTC', name: 'Bitstamp', mark: 'BS', classes: ['crypto'], products: ['spot'] },
  { id: 'upbit', timeZone: 'UTC', name: 'Upbit', mark: 'UP', classes: ['crypto'], products: ['spot'] },
  {
    id: 'cme',
    timeZone: 'America/Chicago',
    name: 'CME',
    mark: 'CM',
    classes: ['futures', 'commodities', 'indices', 'forex', 'options'],
    products: ['future', 'option'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['芝商所'],
  },
  {
    id: 'nasdaq',
    timeZone: 'America/New_York',
    name: 'NASDAQ',
    mark: 'NQ',
    classes: ['stocks', 'indices'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['纳斯达克'],
  },
  {
    id: 'nyse',
    timeZone: 'America/New_York',
    name: 'NYSE',
    mark: 'NY',
    classes: ['stocks'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['纽交所'],
  },
  {
    id: 'cboe',
    timeZone: 'America/Chicago',
    name: 'CBOE',
    mark: 'CE',
    classes: ['stocks', 'indices', 'options'],
    products: ['spot', 'option'],
  },
  {
    id: 'sse',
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
    id: 'szse',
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
    id: 'bse',
    timeZone: 'Asia/Shanghai',
    name: /*i18n*/ { id: 'market.venue.bse.name', message: '北交所' },
    mark: /*i18n*/ { id: 'market.venue.bse.mark', message: '北' },
    classes: ['stocks'],
    products: ['spot'],
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索用的别名（用户输入这个词也能认出交易所），不是显示的文字
    aliases: ['bj', '北京'],
    rules: BSE_RULES,
  },
  {
    id: 'hkex',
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
  id: 'sim',
  timeZone: 'UTC',
  name: /*i18n*/ { id: 'market.venue.sim.name', message: '模拟' },
  mark: /*i18n*/ { id: 'market.venue.sim.mark', message: '模' },
  classes: ['crypto'],
  products: ['spot', 'perp'],
}

const VENUE_INDEX = new Map([...VENUES, SIM_VENUE].map((venue) => [venue.id, venue]))
export const venueById = (id: string): Venue | undefined => VENUE_INDEX.get(id)

export const venuesFor = (category: Category): readonly Venue[] =>
  category === 'all' ? VENUES : VENUES.filter((venue) => venue.classes.includes(category))

const CATEGORY_PRODUCTS: Record<Category, readonly ProductType[]> = {
  all: ['spot', 'perp', 'future', 'option'],
  crypto: ['spot', 'perp', 'future', 'option'],
  stocks: ['spot', 'perp'],
  futures: ['future', 'option'],
  forex: ['spot', 'future'],
  commodities: ['spot', 'perp', 'future'],
  indices: ['spot', 'perp', 'future'],
  options: ['option'],
  economy: [],
}
export const productsFor = (category: Category): readonly ProductType[] => CATEGORY_PRODUCTS[category]
export const productName = (id: ProductType): Message => PRODUCTS.find(([key]) => key === id)![1]
export const categoryName = (id: Category): Message => CATEGORIES.find(([key]) => key === id)![1]

export type SymbolFilter = { category: Category; venues: string[]; quote: Quote | null; products: ProductType[] }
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
  { id: 'hyperliquid', name: 'Hyperliquid', category: 'crypto', venues: ['hyperliquid'] },
  { id: 'cme', name: /*i18n*/ { id: 'market.view.cme', message: '芝商所 CME' }, category: 'futures', venues: ['cme'] },
  {
    id: 'us',
    name: /*i18n*/ { id: 'market.view.us', message: '美股' },
    category: 'stocks',
    venues: ['nasdaq', 'nyse', 'cboe'],
  },
  { id: 'hk', name: /*i18n*/ { id: 'market.view.hk', message: '港股' }, category: 'stocks', venues: ['hkex'] },
  {
    id: 'ashare',
    name: /*i18n*/ { id: 'market.view.ashare', message: 'A 股' },
    category: 'stocks',
    venues: ['sse', 'szse', 'bse'],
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

export type SymbolRef = { code: string; venue: Venue | null }

export function parseSymbolRef(ref: string): SymbolRef {
  const at = ref.lastIndexOf('@')
  if (at <= 0) return { code: ref, venue: null }
  return { code: ref.slice(0, at), venue: venueById(ref.slice(at + 1)) ?? null }
}

/** 品种（代码@数据源）所在交易所的时区；交易所不认识或没写 @ 时是 null（不猜）。 */
export const symbolTimeZone = (ref: string): string | null => parseSymbolRef(ref).venue?.timeZone ?? null

export const formatSymbolRef = (code: string, venue: string) => `${code}@${venue}`
