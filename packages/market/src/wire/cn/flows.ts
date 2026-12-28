// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { additive, type DatasetDefinition, type DatasetField } from '../dataset.ts'
import { CN_BOARD_TYPES } from './boards.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股资金流向的标准数据集（#1801）：板块（行业、概念）的资金净流入，和个股的主力资金净流入排行。字段与单位只在这里定义，
// 哪个连接能提供就在能力声明里写上。列照新浪「资金流向」页的板块资金流与个股资金流两张表（vip.stock.finance.sina.com.cn/moneyflow，
// 2026-11-12 读自页面与它取数的接口），名字改成我们的叫法。名字与列名用英文（决策记录 0034）。
// 净流入是「流入 − 流出」（按每笔成交的主动方向记，口径是上游的，上游没公开逐笔怎么分）；净流入占比是净流入 ÷ 成交额。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 板块类型同板块行情（boards.ts）：概念或行业。两家的板块分法不同，板块代码各家一套，不互相对。 */
/** date：同 cn.boards，往日的只有本机存过档的。 */
export const cnFundFlowParams = z.object({ type: z.enum(CN_BOARD_TYPES), date: cnTradeDateParams.shape.date }).strict()
export type CnFundFlowParams = z.infer<typeof cnFundFlowParams>

/**
 * 板块资金流向：一个板块一行，按净流入从多到少（净流出最多的在最后），rank 从 1 起。
 * leader 是板块里涨得最多的那只（上游给代码和名字）。
 */
export const CN_FUND_FLOW: DatasetDefinition<typeof cnFundFlowParams> = {
  id: 'cn.fundFlow',
  name: 'Sector fund flow',
  shape: 'table',
  params: cnFundFlowParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    /** 上游的板块代码（新浪是 new_ysbz、gn_rzrq 这种）。板块不是能下单的品种，不换成 ref。 */
    field('code', 'Code', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    additive(field('inflow', 'Inflow', 'number', 'value', CNY)),
    additive(field('outflow', 'Outflow', 'number', 'value', CNY)),
    field('netInflow', 'Net inflow', 'number', 'value', CNY),
    field('netRatio', 'Net inflow / turnover', 'number', 'percent', PERCENT),
    field('leader', 'Leader', 'text', 'label'),
    field('leaderSymbol', 'Leader symbol', 'text', 'category'),
    field('leaderChangePercent', 'Leader change', 'number', 'percent', PERCENT),
  ],
}

/** 个股资金流的方向：主力净流入最多的（inflow，默认），或净流出最多的（outflow）。 */
export const CN_STOCK_FLOW_SIDES = ['inflow', 'outflow'] as const
export type CnStockFlowSide = (typeof CN_STOCK_FLOW_SIDES)[number]

export const cnStockFlowParams = z.object({ side: z.enum(CN_STOCK_FLOW_SIDES).optional() }).strict()
export type CnStockFlowParams = z.infer<typeof cnStockFlowParams>

/**
 * 个股资金流向：当天主力净流入（side=outflow 时是净流出）排在最前的一批股票，一只一行，rank 从 1 起。
 * 只有股票（ETF、债券不进）；不是全市场，只是排行的头部（一次多少只见提供它的连接的说明）。
 * mainNetInflow 是上游页面上叫「主力」的那一档（按多大的单子算是上游的口径，页面没写）；netInflow 是全部成交的净流入。
 */
export const CN_STOCK_FLOW: DatasetDefinition<typeof cnStockFlowParams> = {
  id: 'cn.stockFlow',
  name: 'Stock fund flow',
  shape: 'table',
  params: cnStockFlowParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('price', 'Price', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    additive(field('amount', 'Turnover value', 'number', 'value', CNY)),
    field('netInflow', 'Net inflow', 'number', 'value', CNY),
    field('mainNetInflow', 'Main net inflow', 'number', 'value', CNY),
    field('mainNetRatio', 'Main net inflow / turnover', 'number', 'percent', PERCENT),
  ],
}
