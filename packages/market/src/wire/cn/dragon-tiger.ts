// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { additive, type DatasetDefinition, type DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股龙虎榜的标准数据集（#628，跟踪票 #626）：日榜 cn.dragonTiger 与一只票的买卖前五席位 cn.dragonTigerSeats。字段与单位只在这里定义。
// 字段照 stock-sdk 的 DragonTigerDetailItem / DragonTigerSeatItem（chengzuopeng/stock-sdk 2.4.6，src/types 与
// src/providers/eastmoney/dragonTiger.ts，ISC，2026-10-26 读）与 #447 调研笔记第 3 节「龙虎榜」；金额是元，百分比是「3.66 表示 3.66%」。
// 同一只票同一天可以有几条上榜原因（日榜、涨幅偏离值达 7%、连续三日……），每条原因一行，不合并；按「累计偏离」上榜的，金额是多日合计（上游口径）。
// 名字与列名用英文（新文件不进 i18n 允许清单，决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 龙虎榜日榜：某个交易日上榜的股票，一条上榜原因一行。上榜后 N 日涨幅在还没过那么多个交易日时是空。
 * 存档是上榜日口径：change1d / change2d / change5d / change10d 是事后才有的值，写存档时一律存成 null，只有不经存档的实时读取才可能有值。
 * availableAt 是取到这份数据的时刻（asOf 是收盘时刻），不是上榜日 15:00。 */
export const CN_DRAGON_TIGER: DatasetDefinition = {
  id: 'cn.dragonTiger',
  name: 'Dragon-tiger board',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    /** 上榜原因，上游原文（如 日涨幅偏离值达7%的前5只证券）。 */
    field('reason', 'Listing reason', 'text', 'category'),
    field('price', 'Close', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('netBuyAmount', 'Net buy', 'number', 'value', CNY),
    additive(field('buyAmount', 'Buy', 'number', 'value', CNY)),
    additive(field('sellAmount', 'Sell', 'number', 'value', CNY)),
    additive(field('dealAmount', 'Board turnover', 'number', 'value', CNY)),
    /** 那只票当天的总成交额（上游的 ACCUM_AMOUNT）。 */
    additive(field('amount', 'Turnover value', 'number', 'value', CNY)),
    field('netBuyRatio', 'Net buy / turnover', 'number', 'percent', PERCENT),
    field('dealRatio', 'Board turnover / turnover', 'number', 'percent', PERCENT),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
    additive(field('floatMarketCap', 'Float market cap', 'number', 'value', CNY)),
    field('change1d', 'Change after 1 day', 'number', 'percent', PERCENT),
    field('change2d', 'Change after 2 days', 'number', 'percent', PERCENT),
    field('change5d', 'Change after 5 days', 'number', 'percent', PERCENT),
    field('change10d', 'Change after 10 days', 'number', 'percent', PERCENT),
  ],
}

/**
 * 席位的类别与上游给的战绩（#2663），席位表与全日席位共用。
 * kind：institution 机构专用、northbound 沪股通 / 深股通专用、branch 营业部（cn-dragon-tiger-derived.ts 的 seatKindOf）。
 * buyTimes3m、riseRate3d 是东方财富席位报表的 TOTAL_BUYER_SALESTIMES_3DAY、RISE_PROBABILITY_3DAY，口径照它个股龙虎榜页的说明
 * （data.eastmoney.com/newstatic/js/lhb/stockdetail.js，2026-12-05 读）：「近三月内，该营业部买入个股的上榜次数，以及所买个股上榜后 3 天的上涨概率」。
 * 机构专用与北向的这两个数是所有机构（所有北向）合起来的，界面只给营业部写。上游没给是 null。
 */
const SEAT_KIND_AND_RECORD: readonly DatasetField[] = [
  field('kind', 'Seat kind', 'text', 'category'),
  field('buyTimes3m', 'Listings bought, 3 months', 'number', 'value'),
  field('riseRate3d', 'Rise rate 3 days after', 'number', 'percent', PERCENT),
]

/** 一只票某个交易日的买入前五与卖出前五席位（同一天几条上榜原因就有几组，用 reason 分）；机构专用席位 institution 为 true。 */
export const CN_DRAGON_TIGER_SEATS: DatasetDefinition = {
  id: 'cn.dragonTigerSeats',
  name: 'Dragon-tiger seats',
  shape: 'table',
  params: cnTradeDateParams
    .extend({
      /**
       * 品种（600519.XSHG 这种写法）；场所是 XSHG / XSHE / BJSE；模拟源的模拟 A 股用的也是这三个。
       * 这里只要求非空：联动组的品种常是别的市场的（图表默认的加密品种），由数据源回一句「不是 A 股股票」，
       * 不让界面上出现校验库的英文正则（#2663 在浏览器里看到的）。
       */
      symbol: z.string().min(1).max(64),
    })
    .strict(),
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    /** buy = 买入榜，sell = 卖出榜。 */
    field('side', 'Side', 'text', 'category'),
    field('rank', 'Rank', 'number', 'value'),
    field('seat', 'Seat', 'text', 'label'),
    /** 营业部简称（#2663，cn-dragon-tiger-derived.ts 的 seatShortOf）；机构与北向是空串。 */
    field('seatShort', 'Seat short name', 'text', 'label'),
    /** 上游的营业部代码；机构专用席位是 0。 */
    field('seatCode', 'Seat code', 'text', 'category'),
    /** 机构专用席位（上游不给具体机构）。 */
    field('institution', 'Institution', 'boolean', 'category'),
    additive(field('buyAmount', 'Buy', 'number', 'value', CNY)),
    field('buyRatio', 'Buy / turnover', 'number', 'percent', PERCENT),
    additive(field('sellAmount', 'Sell', 'number', 'value', CNY)),
    field('sellRatio', 'Sell / turnover', 'number', 'percent', PERCENT),
    field('netAmount', 'Net', 'number', 'value', CNY),
    field('reason', 'Listing reason', 'text', 'category'),
    ...SEAT_KIND_AND_RECORD,
  ],
}

/** 龙虎榜两个数据集，按编号。 */
/**
 * 全日席位（#2463）：某个交易日全部上榜票的席位，一只票的一个席位一行；按席位聚合（「游资」视图）与报头的机构净买、北向净买都从它出。
 * 由日榜与逐只的席位拼（market cn-dragon-tiger-derived.ts，口径写在那里）：同一只票几条上榜原因只取日榜里排最前的那条；又买又卖的同一个席位只留一行。
 * kind：institution 机构专用、northbound 沪股通 / 深股通专用、branch 营业部。seatShort 是营业部简称（去掉券商全称与「营业部」后缀），机构与北向是空串。
 * 席位没取到的票不在表里，来源的 incomplete 写缺哪几只。
 */
export const CN_DRAGON_TIGER_DAY: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.dragonTigerDay',
  name: 'Dragon-tiger seats, whole day',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('seat', 'Seat', 'text', 'label'),
    field('seatShort', 'Seat short name', 'text', 'label'),
    field('seatCode', 'Seat code', 'text', 'category'),
    field('buyAmount', 'Buy', 'number', 'value', CNY),
    field('sellAmount', 'Sell', 'number', 'value', CNY),
    field('netAmount', 'Net', 'number', 'value', CNY),
    /** 在买入前五、卖出前五里的名次（同一只票同一条上榜原因里，按金额从大到小）；不在那一榜是 null。 */
    field('buyRank', 'Buy rank', 'number', 'value'),
    field('sellRank', 'Sell rank', 'number', 'value'),
    ...SEAT_KIND_AND_RECORD,
  ],
}

/**
 * 上榜个股（#2463）：一只票一行，后面带那一排席位。sealed、streak 来自当天的涨停池，theme 来自涨停原因；池子取不到时这三列是 null（不知道），不写 false / 0。
 * institutionNet、northboundNet、branchNet 是三类席位各自的净额合计；branchBuyers 是净买入的营业部席位数（「合力」按不少于两个算，复盘吧没写它的口径，待核对）。
 * seats 是席位数组的 JSON 文字：[{ seat, short, kind, net, buy, sell, buyRank, sellRank, times, rise }]（后六项 #2663 加，旧存档里没有，读作 null），
 * 按净额的绝对值从大到小；表格的 seats 列类型把它画成一排小块，点开是买入前五、卖出前五。
 */
export const CN_DRAGON_TIGER_STOCKS: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.dragonTigerStocks',
  name: 'Dragon-tiger stocks with seats',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('reason', 'Listing reason', 'text', 'category'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('netBuyAmount', 'Net buy', 'number', 'value', CNY),
    field('sealed', 'Sealed limit-up', 'boolean', 'category'),
    field('streak', 'Consecutive limit-ups', 'number', 'value'),
    field('theme', 'Theme', 'text', 'category'),
    field('institutionNet', 'Institution net', 'number', 'value', CNY),
    field('institutionBuy', 'Institution buy', 'number', 'value', CNY),
    field('institutionSell', 'Institution sell', 'number', 'value', CNY),
    field('northboundNet', 'Northbound net', 'number', 'value', CNY),
    field('branchNet', 'Branch net', 'number', 'value', CNY),
    field('institutionSeats', 'Institution seats', 'number', 'value'),
    field('branchBuyers', 'Branches net buying', 'number', 'value'),
    field('seatCount', 'Seats', 'number', 'value'),
    field('seats', 'Seats', 'text', 'label'),
  ],
}

/**
 * 一个营业部近一段日子的上榜记录（席位透视，#2663）：截至 date（含）往前 SEAT_TRADES_DAYS 个自然日，它在哪天上了哪只票的榜、买卖多少。
 * seat 是营业部代码（cn.dragonTigerDay 的 seatCode）；不写是空表（界面先让人选营业部）。机构专用（代码 0）不收：所有机构合在一个代码上，近一月几千行，不是「一个席位」。
 * 同一天同一只票几条上榜原因、数一样的只留一行（原因取第一条）。新的在前。
 */
export const CN_DRAGON_TIGER_SEAT_TRADES: DatasetDefinition = {
  id: 'cn.dragonTigerSeatTrades',
  name: 'Dragon-tiger trades of a branch',
  shape: 'table',
  params: cnTradeDateParams
    .extend({
      /** 营业部代码（上游的 OPERATEDEPT_CODE，8 位上下的数字，不是 0）。 */
      seat: z
        .string()
        .regex(/^[1-9]\d{0,11}$/)
        .optional(),
    })
    .strict(),
  fields: [
    field('date', 'Trade date', 'text', 'category'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('reason', 'Listing reason', 'text', 'category'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('buyAmount', 'Buy', 'number', 'value', CNY),
    field('sellAmount', 'Sell', 'number', 'value', CNY),
    field('netAmount', 'Net', 'number', 'value', CNY),
    field('seat', 'Seat', 'text', 'label'),
    field('seatCode', 'Seat code', 'text', 'category'),
  ],
}

/**
 * 席位透视往前看几个自然日。依据：东方财富营业部统计的「统计周期」最短一档是「近一月」（个股龙虎榜页 stockdetail.js 的统计周期表头，
 * 2026-12-05 读）；30 个自然日约 20 个交易日，实测 10025080 与 10026937 两个活跃营业部 11-05 到 12-04 合计 431 行（2026-12-05），取的时候照样翻页取完。
 */
export const SEAT_TRADES_DAYS = 30

export const CN_DRAGON_TIGER_DATASETS: readonly DatasetDefinition[] = [
  CN_DRAGON_TIGER,
  CN_DRAGON_TIGER_SEATS,
  CN_DRAGON_TIGER_DAY,
  CN_DRAGON_TIGER_STOCKS,
  CN_DRAGON_TIGER_SEAT_TRADES,
]
