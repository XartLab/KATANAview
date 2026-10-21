// SPDX-License-Identifier: AGPL-3.0-only
import {
  QUOTES,
  SAVED_VIEWS,
  VENUES,
  categoryName,
  productName,
  venueById,
  type AssetClass,
  type ProductType,
  type Quote,
} from './catalog'

// 搜索框里的关键词照 OpenMarket：类型 / 交易所 / 计价货币 / 资产类别 / 视图这些词可以直接打进去，顺序不限。
// 认出来的词变成筛选条件，剩下的才是要搜的代码或名称。含 / 的词是比值（SPY/GLD），不拆。

export type ParsedQuery = {
  text: string
  products: ProductType[]
  venues: string[]
  quote: Quote | null
  classes: AssetClass[]
  views: string[]
  ratio: boolean
}

type Token =
  | { kind: 'product'; value: ProductType }
  | { kind: 'venue'; value: string }
  | { kind: 'quote'; value: Quote }
  | { kind: 'class'; value: AssetClass }
  | { kind: 'view'; value: string }

const PRODUCT_WORDS: Record<ProductType, readonly string[]> = {
  spot: ['spot', '现货'],
  perp: ['perp', 'perps', 'swap', '永续'],
  future: ['futures', 'future', '期货'],
  option: ['options', 'option', '期权'],
}
const CLASS_WORDS: Partial<Record<AssetClass, readonly string[]>> = {
  crypto: ['crypto', '加密', '加密货币'],
  stocks: ['stocks', 'stock', 'equities', '股票'],
  forex: ['forex', 'fx', '外汇'],
  commodities: ['commodities', '商品', '大宗商品'],
  indices: ['indices', 'index', '指数'],
  economy: ['economy', '经济'],
}
const VIEW_WORDS: Record<string, readonly string[]> = {
  cme: ['cme'],
  us: ['us', '美股'],
  hk: ['hk', '港股'],
  ashare: ['ashare', 'a股'],
}

/** 「更多」里展示的词表：每组只列主词，别名同样可用。 */
export const TOKEN_LEGEND: readonly (readonly [string, readonly string[]])[] = [
  ['类型', Object.values(PRODUCT_WORDS).map((words) => words[0])],
  ['交易所', VENUES.map((venue) => venue.id).filter((id) => !(id in VIEW_WORDS))],
  ['计价货币', QUOTES.map((quote) => quote.toLowerCase())],
  ['资产类别', Object.values(CLASS_WORDS).map((words) => words![0])],
  ['视图', Object.values(VIEW_WORDS).map((words) => words[0])],
]

/** 快速下拉里那一行常用词。 */
export const QUICK_TOKENS = ['perp', 'spot', 'futures', 'cme', 'usdt', 'binance', 'okx', 'ashare'] as const

const DICTIONARY = (() => {
  const map = new Map<string, Token>()
  const add = (words: readonly string[], token: Token) => {
    for (const word of words) if (!map.has(word.toLowerCase())) map.set(word.toLowerCase(), token)
  }
  for (const [value, words] of Object.entries(PRODUCT_WORDS))
    add(words, { kind: 'product', value: value as ProductType })
  for (const quote of QUOTES) add([quote], { kind: 'quote', value: quote })
  for (const [value, words] of Object.entries(CLASS_WORDS)) add(words!, { kind: 'class', value: value as AssetClass })
  for (const [value, words] of Object.entries(VIEW_WORDS)) add(words, { kind: 'view', value })
  for (const venue of VENUES) add([venue.id, venue.name, ...(venue.aliases ?? [])], { kind: 'venue', value: venue.id })
  return map
})()

const push = <T>(list: T[], value: T) => {
  if (!list.includes(value)) list.push(value)
}

export function parseSymbolQuery(input: string): ParsedQuery {
  const parsed: ParsedQuery = { text: '', products: [], venues: [], quote: null, classes: [], views: [], ratio: false }
  const rest: string[] = []
  for (const word of input.trim().split(/\s+/).filter(Boolean)) {
    if (word.includes('/')) {
      parsed.ratio = true
      rest.push(word)
      continue
    }
    const token = DICTIONARY.get(word.toLowerCase())
    if (!token) {
      rest.push(word)
      continue
    }
    if (token.kind === 'product') push(parsed.products, token.value)
    if (token.kind === 'venue') push(parsed.venues, token.value)
    if (token.kind === 'quote') parsed.quote = token.value
    if (token.kind === 'class') push(parsed.classes, token.value)
    if (token.kind === 'view') push(parsed.views, token.value)
  }
  parsed.text = rest.join(' ')
  return parsed
}

/** 认出来的条件，排成「芝商所 CME · 币安 · 永续 · USDT」这样的标签。 */
export function queryChips(parsed: ParsedQuery): string[] {
  return [
    ...parsed.views.map((id) => SAVED_VIEWS.find((view) => view.id === id)?.name ?? id),
    ...parsed.classes.map(categoryName),
    ...parsed.venues.map((id) => venueById(id)?.name ?? id),
    ...parsed.products.map(productName),
    ...(parsed.quote ? [parsed.quote] : []),
  ]
}
