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
import { messageText, type Message } from './wire/message'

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
  /** 原生代码（BTC-USDT-SWAP）：有它就只认目录里原生代码正好相同的品种，别的条件不参与。 */
  native: string | null
  /** BTC/USDT、BTC_USDT：币和计价币（大写），没写产品。 */
  pair: { base: string; quote: string } | null
}

type Token =
  | { kind: 'product'; value: ProductType }
  | { kind: 'venue'; value: string }
  | { kind: 'quote'; value: Quote }
  | { kind: 'class'; value: AssetClass }
  | { kind: 'view'; value: string }

const PRODUCT_WORDS: Record<ProductType, readonly string[]> = {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  spot: ['spot', '现货'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  perp: ['perp', 'perps', 'swap', '永续'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  future: ['futures', 'future', '期货'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  option: ['options', 'option', '期权'],
}
const CLASS_WORDS: Partial<Record<AssetClass, readonly string[]>> = {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  crypto: ['crypto', '加密', '加密货币'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  stocks: ['stocks', 'stock', 'equities', '股票'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  forex: ['forex', 'fx', '外汇', '汇率'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上，搜索别名。
  bonds: ['bond', 'bonds', '国债', '债券', '国债收益率'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  commodities: ['commodities', '商品', '大宗商品'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  indices: ['indices', 'index', '指数'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  economy: ['economy', '经济'],
}
const VIEW_WORDS: Record<string, readonly string[]> = {
  cme: ['cme'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  us: ['us', '美股'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  hk: ['hk', '港股'],
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 搜索词表：用户输入这个词（中文也行）就认出条件，不是显示的文字
  ashare: ['ashare', 'a股'],
}

/** 「更多」里展示的词表：每组只列主词，别名同样可用。 */
export const TOKEN_LEGEND: readonly (readonly [Message, readonly string[]])[] = [
  [/*i18n*/ { id: 'market.query.legend.type', message: '类型' }, Object.values(PRODUCT_WORDS).map((words) => words[0])],
  [
    /*i18n*/ { id: 'market.query.legend.venue', message: '交易所' },
    VENUES.map((venue) => venue.word).filter((word) => !(word in VIEW_WORDS)),
  ],
  [/*i18n*/ { id: 'market.query.legend.quote', message: '计价货币' }, QUOTES.map((quote) => quote.toLowerCase())],
  [
    /*i18n*/ { id: 'market.query.legend.class', message: '资产类别' },
    Object.values(CLASS_WORDS).map((words) => words![0]),
  ],
  [/*i18n*/ { id: 'market.query.legend.view', message: '视图' }, Object.values(VIEW_WORDS).map((words) => words[0])],
]

/** 快速下拉里那一行常用词。 */
export const QUICK_TOKENS = ['ashare', 'hk', 'us', 'fx', 'bonds', 'perp', 'spot', 'futures'] as const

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
  for (const venue of VENUES)
    add(
      [
        venue.word,
        venue.id,
        typeof venue.name === 'string' ? venue.name : messageText(venue.name),
        ...(venue.aliases ?? []),
      ],
      {
        kind: 'venue',
        value: venue.id,
      },
    )
  return map
})()

const push = <T>(list: T[], value: T) => {
  if (!list.includes(value)) list.push(value)
}

const NATIVE_ID = /^([A-Za-z0-9]{1,15})-([A-Za-z0-9]{2,10})(?:-(SWAP|PERP|SPOT|FUTURES?|OPTION|\d{6,8}))?$/i
const PAIR = /^([A-Za-z0-9]{1,15})[_/]([A-Za-z0-9]{1,15})$/

/**
 * 带 - 的交易所原生写法（OKX 的 instId）：BTC-USDT 现货、BTC-USDT-SWAP 永续、BTC-USDT-270326 某一期交割。整个当一个原生代码，
 * 币、计价币、产品都要对上，任何计价币都认；对不上就是没有这个品种，不拆开去模糊搜。返回规范写法（大写，SPOT 后缀去掉，PERP 写成 SWAP）。
 */
function nativeId(word: string): string | null {
  const match = NATIVE_ID.exec(word)
  if (!match) return null
  const [, base, quote, suffix] = match
  const tail = suffix?.toUpperCase()
  const product = tail === undefined || tail === 'SPOT' ? '' : tail === 'PERP' ? '-SWAP' : '-' + tail
  return `${base}-${quote}${product}`.toUpperCase()
}

/** 打头的减号，或带加、乘除乘方、括号的字。夹在字中间的减号是代码的一部分（BRK-B）。 */
const OPERATOR = /^-|[+*/^()]/

export function parseSymbolQuery(input: string): ParsedQuery {
  const parsed: ParsedQuery = {
    text: '',
    products: [],
    venues: [],
    quote: null,
    classes: [],
    views: [],
    ratio: false,
    native: null,
    pair: null,
  }
  const rest: string[] = []
  // 剩下的字和原生代码按原来的次序留一份：写的是算式时整句交给公式。
  const written: string[] = []
  // 允许把界面上显示的「A 股」连同中间空格一起粘贴进来。
  const normalized = input.trim().replace(/(^|\s)a\s+股(?=\s|$)/gi, '$1ashare')
  for (const word of normalized.split(/\s+/).filter(Boolean)) {
    const native = nativeId(word)
    if (native) {
      parsed.native = native
      written.push(word)
      continue
    }
    const pair = PAIR.exec(word)
    if (pair) {
      // 币和计价币两边都要精确对上（searchInstruments）；/ 写法同时留着「比值」的身份：目录里没有这个币对时界面按比值画。
      parsed.pair = { base: pair[1].toUpperCase(), quote: pair[2].toUpperCase() }
      if (word.includes('/')) parsed.ratio = true
      rest.push(word)
      written.push(word)
      continue
    }
    if (word.includes('/')) {
      parsed.ratio = true
      rest.push(word)
      written.push(word)
      continue
    }
    const token = DICTIONARY.get(word.toLowerCase())
    if (!token) {
      rest.push(word)
      written.push(word)
      continue
    }
    if (token.kind === 'product') push(parsed.products, token.value)
    if (token.kind === 'venue') push(parsed.venues, token.value)
    if (token.kind === 'quote') parsed.quote = token.value
    if (token.kind === 'class') push(parsed.classes, token.value)
    if (token.kind === 'view') push(parsed.views, token.value)
  }
  // 币对只在整句就是它时才算数：「ETH/BTC * 100」是公式，不能按 ETH/BTC 现货截掉后半句。
  if (rest.length > 1) parsed.pair = null
  // 「BTC-USDT-SWAP * 100」同理：有运算符就不是在找这个原生代码。
  if (parsed.native && rest.some((word) => OPERATOR.test(word))) parsed.native = null
  else if (parsed.native) written.splice(0, written.length, ...rest)
  parsed.text = written.join(' ')
  return parsed
}

/** 认出来的条件，排成「芝商所 CME · 币安 · 永续 · USDT」这样的标签（专名是字符串，有中文名的是消息）。 */
export function queryChips(parsed: ParsedQuery): (string | Message)[] {
  return [
    ...parsed.views.map((id) => SAVED_VIEWS.find((view) => view.id === id)?.name ?? id),
    ...parsed.classes.map(categoryName),
    ...parsed.venues.map((id) => venueById(id)?.name ?? id),
    ...parsed.products.map(productName),
    ...(parsed.quote ? [parsed.quote] : []),
  ]
}
