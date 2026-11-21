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

/** 一只票某个交易日的买入前五与卖出前五席位（同一天几条上榜原因就有几组，用 reason 分）；机构专用席位 institution 为 true。 */
export const CN_DRAGON_TIGER_SEATS: DatasetDefinition = {
  id: 'cn.dragonTigerSeats',
  name: 'Dragon-tiger seats',
  shape: 'table',
  params: cnTradeDateParams
    .extend({
      /** 品种（600519.XSHG 这种写法）；场所是 XSHG / XSHE / BJSE；模拟源的模拟 A 股用的也是这三个。 */
      symbol: z.string().regex(/^\d{6}\.[A-Z]+$/),
    })
    .strict(),
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    /** buy = 买入榜，sell = 卖出榜。 */
    field('side', 'Side', 'text', 'category'),
    field('rank', 'Rank', 'number', 'value'),
    field('seat', 'Seat', 'text', 'label'),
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
  ],
}

/** 龙虎榜两个数据集，按编号。 */
export const CN_DRAGON_TIGER_DATASETS: readonly DatasetDefinition[] = [CN_DRAGON_TIGER, CN_DRAGON_TIGER_SEATS]
