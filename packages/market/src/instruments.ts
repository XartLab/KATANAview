// SPDX-License-Identifier: AGPL-3.0-only
import {
  applyView,
  venueById,
  inCnSegment,
  isCnVenue,
  isUsVenue,
  type AssetClass,
  type ProductType,
  type SymbolFilter,
} from './catalog'
import type { ParsedQuery } from './query'
import type { Board, InstrumentFlag, RulesPatch, SecurityKind } from './rules'

// 品种目录与搜索：数据源给出交易对（Instrument）与 24 小时行情，搜索按资产分组（照 OpenMarket：中栏资产、右栏各交易所合约）。

export type Instrument = {
  /** 品种 id：「代码.场所」（决策记录 0044），永续的代码带 -PERP 后缀（BTCUSDT-PERP.BINANCE）；数据源不在身份里。 */
  ref: string
  /** 显示用代码（永续加 .P） */
  code: string
  /** 交易所原始代码 */
  symbol: string
  venue: string
  category: AssetClass
  product: ProductType
  base: string
  quote: string
  /** 价格显示几位小数。 */
  precision: number
  /**
   * 最小价位（交易所的最小变动价位，币安是 exchangeInfo 的 PRICE_FILTER.tickSize）。价位合并、足迹的行、非时间柱的跳都按它算，
   * 不从价格精度推：币安有的合约精度 2、最小价位 0.1，期货有 0.25、5。
   */
  tickSize: number
  /** 数量步长（币安 LOT_SIZE.stepSize 那一类的数据）：下单量必须是它的整数倍。数据源给得了才填，没有就是不知道（台账里记 0，不取整）。 */
  qtyStep?: number
  /** 数据源提供可按报价兑现的隔离模拟盘口。 */
  paperRoute?: boolean
  /** 最小下单量（币安 LOT_SIZE.minQty 那一类的数据，基础币数量）；同样是数据源给得了才填。 */
  minQty?: number
  /** 中文简称（A 股的「贵州茅台」）；搜索也按它找。 */
  name?: string
  /** 与交易所原文并列的检索别名，如港股的简体名称。 */
  alternateName?: string
  /**
   * 简称的拼音（小写、只含字母与数字）：本机服务建目录时按简称生成、随目录下发，前端不再算（#2235）。
   * full 是默认读音的全拼（guizhoumaotai；ST、*ST、N 这类前缀去掉后的写法也收在里面），initials 是首字母（gzmt）；
   * 多音字的别的读音只加首字母候选（长江电力：cjdl、zjdl），命中任何一项都算命中。简称里没有汉字的品种没有这一项。
   */
  pinyin?: { full: readonly string[]; initials: readonly string[] }
  /** 板块、风险警示标记、品种类别（不写是股票）：交易规则按它们分层（rules.ts）。数据源可以用 boardOf / flagsOf 按代码和简称认。 */
  board?: Board
  flags?: readonly InstrumentFlag[]
  kind?: SecurityKind
  /** 上市日期（交易所当地 'YYYY-MM-DD'）：新股前几个交易日不设涨跌幅要用。 */
  listedOn?: string
  /** 数据源按品种覆盖的规则（跟踪 20% 品种的 ETF、T+0 的基金、可转债首日等），叠在最后。 */
  rules?: RulesPatch
  /**
   * 合约乘数：照 DBN InstrumentDefMsg 的 contract_multiplier，**整数**（i32，线协议装不下小数）；数据源给得了才填。
   * 每张合约折多少标的不看它一个字段，用 `contractSize`（它与 `unitOfMeasureQty` 相乘，决策记录 0044 的 2026-11-15 修订）。
   */
  contractMultiplier?: number
  /** 每张合约的标的数量（DBN 的 unit_of_measure_qty，OKX 永续的 ctVal，如 0.01）；线上是 1e-9 定点。数据源给得了才填。 */
  unitOfMeasureQty?: number
  /** unitOfMeasureQty 的单位（DBN 的 unit_of_measure，如 'BTC'）；只是标注，不参与计算。 */
  unitOfMeasure?: string
  /** 行情延迟多少秒（照 TradingView LibrarySymbolInfo 的 delay，原页待核对）：数据源声明是延迟行情时才填；没有就是没声明（不当成实时，也不当成延迟）。 */
  delaySeconds?: number
}

/** 统一盘口口径。适配器保留原生 ref；只能合并同一环境、同一产品且数量已按基础资产表达的盘口。 */
export function bookTerms(item: Instrument) {
  const base = item.base?.trim().toUpperCase()
  const quote = item.quote?.trim().toUpperCase()
  if (
    item.category !== 'crypto' ||
    (item.product !== 'spot' && item.product !== 'perp') ||
    !base ||
    !quote ||
    base === quote ||
    item.delaySeconds ||
    !Number.isFinite(item.tickSize) ||
    item.tickSize <= 0 ||
    (item.unitOfMeasure && item.unitOfMeasure.trim().toUpperCase() !== base)
  )
    return null
  return { base, quote, product: item.product, paper: !!item.paperRoute || !!venueById(item.venue)?.simulated }
}

/**
 * 全天候交易（7×24）的品种类。交易时段规则还没做（决策记录 0019，跟 #193 一起），所以目前目录里能确定「一直在开」的只有加密货币类
 * （含模拟市场，它的品种也是 crypto）；其余品种不知道是否开市，调用方不显示开市状态，不猜。
 * 时段规则挂到交易所上之后，这里改成读规则，调用方不用动。
 */
const ROUND_THE_CLOCK: readonly AssetClass[] = ['crypto']

/** 这个品种是否全天候交易（7×24，没有休市）；不确定时是 false。 */
export const tradesRoundTheClock = (instrument: Pick<Instrument, 'category'>): boolean =>
  ROUND_THE_CLOCK.includes(instrument.category)

/**
 * 24 小时滚动行情（照币安 24hr ticker 与 TradingView 的 QuoteData）：最新价、涨跌幅（百分数）、成交额（计价货币）。
 * 持仓量（计价货币）、资金费率（每期的比例，0.0001 是 0.01%）、标记价（计价货币，交易所用来算浮盈和强平的价）只有衍生品有，数据源给得了才填。
 */
export type Quote24h = {
  last: number
  changePercent: number
  quoteVolume: number
  openInterest?: number
  fundingRate?: number
  markPrice?: number
  /** 标记价是什么时候收到的（毫秒）：重连以后，断开前收到的那条不能再当现在的。 */
  markTime?: number
  /** 标记价自己的时间（毫秒，交易所给的）：判模拟盘强平时比先后（#3260）。 */
  markServerTime?: number
  /** 交易所口径的昨收（除权除息日是除权（息）参考价、新股首日是发行价）：涨跌停的基准，由数据源给，不从 K 线推。 */
  prevClose?: number
  /**
   * 交易所口径的涨停价、跌停价：数据源给得了才填，null 是交易所说这只不设涨跌幅（新股上市头几天）。
   * 给了就以它为准，不再按规则表算：上市日期、跟踪 20% 品种的 ETF 这些规则表要的品种信息，目录里不一定有。
   */
  limitUp?: number | null
  limitDown?: number | null
  /** 数据源盖在这份行情上的时刻（毫秒）；不给就不写，不拿收到的时刻顶替。价没变只有它走了不另推一次。 */
  quoteTime?: number
  /** 数据源说停牌；没说就不写。 */
  halted?: boolean
}

export type InstrumentRow = { instrument: Instrument; quote: Quote24h | null }
export type AssetRow = { base: string; category: AssetClass; instruments: InstrumentRow[]; volume: number }

const STABLE = new Set(['USDT', 'USDC', 'FDUSD', 'USD', 'BUSD', 'TUSD', 'USDE', 'DAI'])

/** 只把稳定币计价的成交额算进排序，避免拿 BTC 计价的数字跟 USDT 比。 */
const usdVolume = (row: InstrumentRow) => (row.quote && STABLE.has(row.instrument.quote) ? row.quote.quoteVolume : 0)

/**
 * 一个品种对搜索词的名次，越小越靠前；null 是不匹配。文字已转大写。
 * 0 代码或简称完全相同；1 代码或简称以它开头；2 交易所代码以它开头；3 拼音全拼或首字母完全相同；4 拼音以它开头；
 * 5 代码、简称里含有它；6 拼音里含有它（至少三个字母）。三个字母的依据：2026-11-21 在 6185 只沪深北股票上量（全拼与首字母里「包含」），
 * 676 种两个字母的组合命中只数中位 39、平均 119、最大 3946，38% 的组合命中超过 60 只（搜索结果只留 60 行）；
 * 首字母里出现过的 4546 种三个字母，命中只数中位 2、平均 4.4，只有 0.7% 超过 60 只（最大 1676，是 ong、ian 这类全拼里的常见音节）。
 * 拼音排在代码前缀之后（敲数字的人要的是代码），照通达信键盘精灵的次序：代码、拼音首字母、名称（2026-11-21 凭使用习惯定，原页待核对）。
 */
function rank(instrument: Instrument, text: string): number | null {
  if (!text) return 7
  // 证券接口的 .US 是市场后缀，不指向某个特定交易所，也不能误选同名数字货币。
  if (text.endsWith('.US')) return isUsVenue(instrument.venue) && instrument.code === text.slice(0, -3) ? 0 : null
  if (instrument.venue === 'XHKG' && /^(?:HK)?\d{1,5}(?:\.HK)?$/.test(text)) {
    const code = text.replace(/^HK|\.HK$/g, '').padStart(5, '0')
    if (instrument.code === code) return 0
  }
  if (instrument.category === 'forex' && instrument.code === text) return 0
  if (instrument.ref === text || (text === 'ETF' && instrument.kind === 'fund')) return 0
  const name = instrument.name?.toUpperCase() ?? ''
  if (instrument.base === text || name === text || instrument.alternateName === text) return 0
  if (instrument.alternateName?.startsWith(text)) return 1
  if (instrument.alternateName?.includes(text)) return 5
  if (instrument.base.startsWith(text) || name.startsWith(text)) return 1
  if (instrument.code.startsWith(text)) return 2
  const { pinyin } = instrument
  // 搜索词里的空格（「gui zhou」）不是拼音的一部分；拼音里只有小写字母与数字。
  const letters = text.replace(/\s+/g, '').toLowerCase()
  if (pinyin && letters) {
    const forms = [...pinyin.initials, ...pinyin.full]
    if (forms.some((form) => form === letters)) return 3
    if (forms.some((form) => form.startsWith(letters))) return 4
  }
  if (instrument.base.includes(text) || instrument.code.includes(text) || name.includes(text)) return 5
  if (pinyin && letters.length >= 3 && [...pinyin.initials, ...pinyin.full].some((form) => form.includes(letters)))
    return 6
  return null
}

/**
 * 品种的交易所原生代码，搜索框里敲原生写法时拿它精确比对。目前只有 OKX 能确定（现货 BTC-USDT、永续 BTC-USDT-SWAP，instId 由币与计价货币直接组成）；
 * 交割合约目录里没有交割日期、其它交易所的原生代码就是 symbol，都不在这里猜，返回 null（搜不到）。
 */
export function nativeCode(
  instrument: Pick<Instrument, 'venue' | 'category' | 'product' | 'base' | 'quote'>,
): string | null {
  if (instrument.venue !== 'OKX' || instrument.category !== 'crypto') return null
  const id = `${instrument.base}-${instrument.quote}`.toUpperCase()
  if (instrument.product === 'spot') return id
  return instrument.product === 'perp' ? id + '-SWAP' : null
}

export const searchAsset = (instrument: Instrument) =>
  instrument.category === 'forex' ? instrument.code : instrument.base

const isPair = (instrument: Instrument, pair: { base: string; quote: string }) =>
  (instrument.base === pair.base && instrument.quote === pair.quote) ||
  (instrument.category === 'forex' && instrument.code === pair.base + pair.quote)

export function searchInstruments(
  instruments: readonly Instrument[],
  quotes: ReadonlyMap<string, Quote24h>,
  query: ParsedQuery,
  filter: SymbolFilter,
  limit = 60,
  order: 'volume' | 'markets' = 'volume',
): AssetRow[] {
  const pair = query.pair
  const views = query.views.map(applyView)
  // 原生写法自己说清了产品与计价货币：勾选的产品、计价货币筛选不参与（以写法为准）。
  const products = query.native ? [] : [...new Set([...filter.products, ...query.products])]
  const quote = query.native ? null : (query.quote ?? filter.quote)
  const text = query.native ?? (pair ? `${pair.base}/${pair.quote}` : query.text.trim().toUpperCase())
  const groups = new Map<string, { rank: number; rows: InstrumentRow[]; category: AssetClass }>()
  for (const instrument of instruments) {
    if (filter.category !== 'all' && instrument.category !== filter.category) continue
    if (query.classes.length && !query.classes.includes(instrument.category)) continue
    if (filter.venues.length && !filter.venues.includes(instrument.venue)) continue
    if (filter.segment && !inCnSegment(instrument, filter.segment)) continue
    if (query.venues.length && !query.venues.includes(instrument.venue)) continue
    if (
      views.some(
        (view) =>
          (view.category !== 'all' && view.category !== instrument.category) ||
          (view.venues.length > 0 && !view.venues.includes(instrument.venue)),
      )
    )
      continue
    if (quote && instrument.quote !== quote) continue
    if (products.length && !products.includes(instrument.product)) continue
    // 带 - 的原生写法、/ 与 _ 的币对：币与计价币精确相等才算（外汇的 EURUSD 按代码），没有就是没有，不退到模糊
    const score = query.native
      ? nativeCode(instrument) === query.native
        ? 0
        : null
      : pair
        ? isPair(instrument, pair)
          ? 0
          : null
        : rank(instrument, text)
    if (score === null) continue
    // 上证指数和深市股票都可以叫 000001，美股与币种也会同名；各自保留独立入口。
    const key = instrument.category + ':' + searchAsset(instrument)
    const group = groups.get(key) ?? { rank: score, rows: [], category: instrument.category }
    group.rank = Math.min(group.rank, score)
    group.rows.push({ instrument, quote: quotes.get(instrument.ref) ?? null })
    groups.set(key, group)
  }
  const ranked = [...groups.values()]
    .map((group) => {
      const rows = group.rows.sort(
        (a, b) => usdVolume(b) - usdVolume(a) || (b.quote?.quoteVolume ?? 0) - (a.quote?.quoteVolume ?? 0),
      )
      return {
        base: searchAsset(rows[0].instrument),
        category: group.category,
        rank: group.rank,
        instruments: rows,
        volume: rows.reduce((sum, row) => sum + usdVolume(row), 0),
        // 计价货币不是稳定币的（A 股的人民币）usdVolume 是 0，同名次时按各行自己的成交额比：同一个标的的合约同币种，加起来有意义。
        turnover: rows.reduce((sum, row) => sum + (row.quote?.quoteVolume ?? 0), 0),
      }
    })
    // 输入了词、同名次时指数排在别的后面：沪深同号（000001 平安银行与上证指数）都列出，要换的多半是股票，回车选第一行。
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        (text ? Number(a.category === 'indices') - Number(b.category === 'indices') : 0) ||
        b.volume - a.volume ||
        b.turnover - a.turnover,
    )
  // 空搜索先展示各市场各类资产的第一名，再按原成交额排序。否则稳定币计价的合约会占满首屏。
  // 只处理已经通过筛选的结果。输入代码、拼音或简称后仍然按相关性排，自选初始化仍用成交额。
  const leaders = new Map<string, (typeof ranked)[number]>()
  if (order === 'markets' && !text) {
    for (const row of ranked) {
      const first = row.instruments[0].instrument
      const market = isCnVenue(first.venue)
        ? 'cn'
        : first.category === 'stocks'
          ? isUsVenue(first.venue)
            ? 'us'
            : first.venue
          : first.category === 'bonds'
            ? first.venue + first.quote
            : ''
      const key = [first.category, market, first.kind ?? ''].join(':')
      if (!leaders.has(key)) leaders.set(key, row)
    }
  }
  const selected = new Set(leaders.values())
  return [...selected, ...ranked.filter((row) => !selected.has(row))]
    .slice(0, limit)
    .map(({ rank: _rank, turnover: _turnover, ...row }) => row)
}

/**
 * 每张合约折多少个标的（基础币）：`unitOfMeasureQty × contractMultiplier`，两个字段都对应 DBN 的 InstrumentDefMsg（决策记录 0044）。
 * 两个都没填就是 1：现货与股票一手（一股、一币）就是 1 个标的，币安 U 本位永续的数量本来就是基础币；只填一个时另一个按 1。
 * 「不知道」和「就是 1」在这里分不开，要区分的读者（下单面板的「张」、品种信息窗）先问 `hasContractSize`。
 */
export function contractSize(instrument: Pick<Instrument, 'contractMultiplier' | 'unitOfMeasureQty'>): number {
  // 浮点乘会带出 0.1 × 3 = 0.30000000000000004：结果落回线协议的 1e-9 刻度（unit_of_measure_qty 本来就是 1e-9 定点），与线上读回的一致。
  return Math.round((instrument.unitOfMeasureQty ?? 1) * (instrument.contractMultiplier ?? 1) * 1e9) / 1e9
}

/** 数据源给了合约大小（unitOfMeasureQty 或 contractMultiplier 至少一个）；没给就是不知道，不猜。 */
export function hasContractSize(instrument: Pick<Instrument, 'contractMultiplier' | 'unitOfMeasureQty'>): boolean {
  return instrument.unitOfMeasureQty !== undefined || instrument.contractMultiplier !== undefined
}
