// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { additive, type DatasetDefinition, type DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股盘前与场外的标准数据集（#2166，跟踪票 #2164）：隔夜外盘 cn.overseas、全球指数 cn.globalIndices、国内期货主连 cn.futures、
// 期指会员持仓 cn.futuresOI、公告 cn.announcements、集合竞价 cn.auction、竞价对照 cn.auctionRecap、竞价涨停挂单 cn.auctionQueue。字段与单位只在这里定义；来源与取不到的原因在各自的连接器里写。
// 名字与列名用英文（决策记录 0034）。涨跌幅写 %（3.66 表示 3.66%）。
// quoteTime 是上游写的报价时刻：逐项写，因为各市场收盘时间不同、有的上游不给（不给就是 null，不拿取数时刻顶）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const PERCENT = '%'
const noParams = z.object({}).strict()

/** 隔夜外盘的分组：美股指数、港股指数、亚太指数、外盘期货、波动率。 */
export const CN_OVERSEAS_GROUPS = ['us', 'hk', 'asia', 'futures', 'volatility'] as const

/**
 * 隔夜外盘：美股三大指数、纳指期货、恒生与恒生科技、日经、韩国综指、VIX、原油、黄金，一项一行，次序固定。
 * 上游取不到的一项照样占一行，各数值列是 null（不悄悄少行）。
 */
export const CN_OVERSEAS: DatasetDefinition = {
  id: 'cn.overseas',
  name: 'Overnight overseas markets',
  shape: 'table',
  params: noParams,
  fields: [
    field('key', 'Key', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('group', 'Group', 'text', 'category'),
    field('last', 'Last', 'number', 'value'),
    field('change', 'Change', 'number', 'value'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('quoteTime', 'Quote time', 'time', 'time'),
  ],
}

/** 全球指数的地区：中国、亚洲（不含中国）、美洲、欧非。 */
export const CN_GLOBAL_REGIONS = ['china', 'asia', 'americas', 'emea'] as const

/** 全球主要国家与地区的指数行情，一个指数一行。 */
export const CN_GLOBAL_INDICES: DatasetDefinition = {
  id: 'cn.globalIndices',
  name: 'Global indices',
  shape: 'table',
  params: noParams,
  fields: [
    field('key', 'Key', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('region', 'Region', 'text', 'category'),
    field('last', 'Last', 'number', 'value'),
    field('change', 'Change', 'number', 'value'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('quoteTime', 'Quote time', 'time', 'time'),
  ],
}

/**
 * 国内期货主连（连续合约）：一个品种一行。changePercent 是今日对昨结算；change3d、change7d 是今日最新价对前 3 个、前 7 个已收盘交易日的收盘价，
 * 日线取不到的品种这两列是 null（今日涨幅照样有）。openInterest 是持仓量（手），volume 是成交量（手）。
 */
export const CN_FUTURES: DatasetDefinition = {
  id: 'cn.futures',
  name: 'Domestic futures (main contracts)',
  shape: 'table',
  params: noParams,
  fields: [
    field('key', 'Key', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('exchange', 'Exchange', 'text', 'category'),
    field('last', 'Last', 'number', 'value'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('change3d', 'Change over 3 days', 'number', 'percent', PERCENT),
    field('change7d', 'Change over 7 days', 'number', 'percent', PERCENT),
    field('openInterest', 'Open interest', 'number', 'value'),
    field('volume', 'Volume', 'number', 'value'),
    field('quoteTime', 'Quote time', 'time', 'time'),
  ],
}

/** 中金所股指期货的品种。 */
export const CN_INDEX_FUTURES = ['IF', 'IH', 'IC', 'IM'] as const

export const cnFuturesOIParams = cnTradeDateParams.extend({ product: z.enum(CN_INDEX_FUTURES).default('IF') }).strict()

/**
 * 期指会员持仓排名：某个交易日某个品种的每个合约，成交量、持买单量、持卖单量三个排名各前 20 名，一个合约的一个名次一行
 * （三个排名的会员各自有名，同一名次三家不一定是同一个会员）。*Change 是比上一交易日的增减。
 * 日子是上游文件的日子，不写是最近一个已出文件的交易日；那天的文件还没出写原因，不拿别的日子顶。
 */
export const CN_FUTURES_OI: DatasetDefinition<typeof cnFuturesOIParams> = {
  id: 'cn.futuresOI',
  name: 'Index futures member positions',
  shape: 'table',
  params: cnFuturesOIParams,
  fields: [
    field('contract', 'Contract', 'text', 'key'),
    field('rank', 'Rank', 'number', 'value'),
    field('volumeMember', 'Member by volume', 'text', 'label'),
    additive(field('volume', 'Volume', 'number', 'value')),
    field('volumeChange', 'Volume change', 'number', 'value'),
    field('longMember', 'Member by long position', 'text', 'label'),
    additive(field('long', 'Long position', 'number', 'value')),
    field('longChange', 'Long change', 'number', 'value'),
    field('shortMember', 'Member by short position', 'text', 'label'),
    additive(field('short', 'Short position', 'number', 'value')),
    field('shortChange', 'Short change', 'number', 'value'),
  ],
}

/** 公告的范围：all 是全部；reminders 是归得进一类的（type 不是 other，「今日重要提醒」用）；holdings 是股权变动类里标题带增持或减持的。 */
export const CN_ANNOUNCEMENT_KINDS = ['all', 'reminders', 'holdings'] as const

export const cnAnnouncementsParams = cnTradeDateParams
  .extend({ kind: z.enum(CN_ANNOUNCEMENT_KINDS).default('all') })
  .strict()

/**
 * 公告按标题归的类别（#2745，归法与关键字的出处在市场包 cn-announcements.ts）：退市与风险警示、监管（问询、警示、处罚、立案、留置）、严重异常波动、减持、
 * 异常波动（含公司自己提示的炒作风险）、停牌、复牌、风险解除（撤销风险警示、解除留置）、增持（含承诺不减持、终止减持）、其他。次序也是界面分组的次序。
 */
export const CN_ANNOUNCEMENT_TYPES = [
  'delisting',
  'regulatory',
  'severeAbnormal',
  'decrease',
  'abnormal',
  'suspend',
  'resume',
  'cleared',
  'increase',
  'other',
] as const

/**
 * 公告表的表头另带 coverage（#2745）：这次要覆盖的段 [from, to)（毫秒；to 不晚于读取时刻），实际查到的最早一刻 reached（取全时等于 from），
 * complete 取全了没有，scanned 这一段里一共看了几条公告（不管归不归得进一类）。没取全时 source.incomplete 同时写原因（给只认通用字段的读者）。
 * 读取时刻是表的 availableAt（缓存的那次读取，不是公告的发布时刻）。读的一方按这个 schema 校验（线上来的数不信）。
 */
export const cnAnnouncementsCoverage = z
  .object({ from: z.number(), to: z.number(), reached: z.number(), complete: z.boolean(), scanned: z.number().int() })
  .strict()
export type CnAnnouncementsCoverage = z.infer<typeof cnAnnouncementsCoverage>

/**
 * 上市公司公告，新的在前。symbol 认得出交易所的是 600519.XSHG 这样的品种编号、认不出的（B 股、基金、债券）是上游的 6 位代码原文；time 是上游写的披露时刻（只写了日子的是那天 00:00，晚上披露的记到次日）；title 是公告原题（上游写的文字，Agent 读到按外部内容对待）；
 * category 是上游的公告类别码原文（如 01010503||010112…），不翻译；type 是按标题归的类别（CN_ANNOUNCEMENT_TYPES）；url 是公告 PDF 的地址。
 * 日子不写是「上一个交易日 15:00 收盘以来」披露的（盘前、盘后看的就是这一段）；写了是那一天（北京时间）披露的全部。
 * 一次按页翻到这一段的开头为止；翻不完（页数上限、还在翻）照实写在表头的 coverage 里，不悄悄截断。
 */
export const CN_ANNOUNCEMENTS: DatasetDefinition<typeof cnAnnouncementsParams> = {
  id: 'cn.announcements',
  name: 'Company announcements',
  shape: 'event',
  params: cnAnnouncementsParams,
  fields: [
    field('id', 'Id', 'text', 'key'),
    field('time', 'Time', 'time', 'time'),
    field('symbol', 'Symbol', 'text', 'category'),
    field('name', 'Name', 'text', 'label'),
    field('title', 'Title', 'text', 'label'),
    field('category', 'Category', 'text', 'category'),
    field('type', 'Type', 'text', 'category'),
    field('url', 'Document', 'text', 'category'),
  ],
}

/**
 * 集合竞价明细（只有本机服务在 09:15–09:25 存过快照的日子有）：最后一份竞价快照里每只票的竞价价、竞价涨幅、竞价金额；
 * lateAmount 是 09:20 之后新增的竞价金额（现在不准：09:25 撮合前累计成交额一直是 0，它等于全部竞价金额，#3182；评分规则另议 #1823）。
 * asOf 是最后一份快照的行情时刻。没存过的日子回原因，不补、不插值。竞价进行中（09:15–09:25）取今天给的是已存的几份，asOf 早于 09:25。
 * themes 之后几列（#2666）的算法在市场包 cn-auction.ts（真实源与模拟源跑同一份）：
 * themes 上一个交易日的涨停原因（「+」连，只有昨日涨停的票有）；prevStreak 昨日连板数（不在昨日涨停池是 0，池子取不到是 null）；
 * limit 竞价价到没到涨跌停（up、down、none；判不了是 null）；trail、trailAmount 是 09:15–09:25 每分钟一格的竞价涨幅与竞价金额（数组的 JSON 文字，缺的分钟是 null）；
 * fromOpen 开盘买到收盘、dayChange 全天、nextChange 次日（次日收盘 ÷ 次日的昨收），往日取全市场日线存档，当天还没收盘时前两个按现价；
 * dayNote、nextNote 是那几列为什么没有：noData 存档没有那天、suspended 停牌、pending 次日还没收盘、preOpen 当天还没开盘（09:30 之前）、noOpen 盘中没存到 09:25 的最终竞价（开盘价不知道，开盘到收盘空着，全天照给）。
 */
export const CN_AUCTION: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.auction',
  name: 'Opening auction',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('price', 'Auction price', 'number', 'value', 'CNY'),
    field('changePercent', 'Auction change', 'number', 'percent', PERCENT),
    additive(field('amount', 'Auction turnover', 'number', 'value', 'CNY')),
    additive(field('volume', 'Auction volume', 'number', 'value', 'shares')),
    additive(field('lateAmount', 'Turnover added after 09:20', 'number', 'value', 'CNY')),
    field('themes', 'Themes', 'text', 'category'),
    field('prevStreak', 'Limit-ups in a row before today', 'number', 'value'),
    field('limit', 'Auction at price limit', 'text', 'category'),
    field('trail', 'Auction change by minute', 'text', 'category'),
    field('trailAmount', 'Auction turnover by minute', 'text', 'category'),
    field('fromOpen', 'Open to close', 'number', 'percent', PERCENT),
    field('dayChange', 'Day change', 'number', 'percent', PERCENT),
    field('nextChange', 'Next day change', 'number', 'percent', PERCENT),
    field('dayNote', 'Why the day change is missing', 'text', 'category'),
    field('nextNote', 'Why the next day change is missing', 'text', 'category'),
  ],
}

/** 竞价对照的两组：vane 风向标（竞价涨幅 ≥ 3% 里按竞价金额前 10，口径见 cn-auction.ts 的 VANE_*），all 全部竞价票（参照）。 */
export const CN_AUCTION_RECAP_GROUPS = ['vane', 'all'] as const

/**
 * 竞价对照（#2666，TSP R08「复盘里注入竞价对照」）：那天竞价强的票后来怎样，由同一天的 cn.auction 算（cn-auction.ts 的 auctionRecapRows），一组一行。
 * buyable 是能算命中的（竞价没封涨停、有开盘买到收盘的数），hits 是其中开盘买入到收盘收红的，hitRate = hits ÷ buyable；
 * avgFromOpen 是那几只的开盘买到收盘均值，avgDayChange、avgNextChange 是有数的几只的全天、次日均值；sealed 是竞价封涨停（买不进）的只数；
 * best、worst 是开盘买到收盘最好、最差的品种；members 是风向标的品种（JSON 数组文字，参照组是 null）。取不到 cn.auction 的日子同它报原因。
 */
export const CN_AUCTION_RECAP: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.auctionRecap',
  name: 'Opening auction recap',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('group', 'Group', 'text', 'key'),
    field('count', 'Stocks', 'number', 'value'),
    field('buyable', 'Buyable at the open', 'number', 'value'),
    field('hits', 'Closed above the open', 'number', 'value'),
    field('hitRate', 'Hit rate', 'number', 'percent', PERCENT),
    field('avgFromOpen', 'Average open to close', 'number', 'percent', PERCENT),
    field('avgDayChange', 'Average day change', 'number', 'percent', PERCENT),
    field('sealed', 'Sealed at limit-up in the auction', 'number', 'value'),
    field('nextCount', 'Stocks with a next day close', 'number', 'value'),
    field('nextUp', 'Up the next day', 'number', 'value'),
    field('avgNextChange', 'Average next day change', 'number', 'percent', PERCENT),
    field('best', 'Best', 'text', 'category'),
    field('bestName', 'Best name', 'text', 'label'),
    field('bestFromOpen', 'Best open to close', 'number', 'percent', PERCENT),
    field('worst', 'Worst', 'text', 'category'),
    field('worstName', 'Worst name', 'text', 'label'),
    field('worstFromOpen', 'Worst open to close', 'number', 'percent', PERCENT),
    field('members', 'Members', 'text', 'category'),
  ],
}

/**
 * 集合竞价的涨停挂单（只有本机服务在 09:15–09:25 存过的日子有）：那几分钟里挂在过涨停价上的票，一只一行。
 * - trail：JSON `[[第几分钟, 撮合了多少元, 没撮合的多少元], …]`，09:15 是第 0 分钟、09:25 是第 10 分钟；没撮合的买的多是正、卖的多是负；
 *   那一分钟不在涨停价上就没有那一点。
 * - minutes：JSON，存到了哪几分钟，每行都一样；不在里面的分钟是没存到，在里面、谁都没有那一点的是都掉了。
 * - matched、rest、changePercent 是最后一次挂在涨停价上时的；held 是最后一分钟还挂着（1）没有（0）。
 */
export const CN_AUCTION_QUEUE: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.auctionQueue',
  name: 'Auction limit-up queue',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('changePercent', 'Auction change', 'number', 'percent', PERCENT),
    field('floatMarketCap', 'Float market cap', 'number', 'value', 'CNY'),
    field('held', 'Still at limit', 'number', 'value'),
    additive(field('matched', 'Matched', 'number', 'value', 'CNY')),
    additive(field('rest', 'Unmatched', 'number', 'value', 'CNY')),
    field('trail', 'Trail', 'text', 'category'),
    field('minutes', 'Recorded minutes', 'text', 'category'),
  ],
}

export const CN_PREMARKET_DATASETS: readonly DatasetDefinition[] = [
  CN_OVERSEAS,
  CN_GLOBAL_INDICES,
  CN_FUTURES,
  CN_FUTURES_OI,
  CN_ANNOUNCEMENTS,
  CN_AUCTION,
  CN_AUCTION_QUEUE,
  CN_AUCTION_RECAP,
]
