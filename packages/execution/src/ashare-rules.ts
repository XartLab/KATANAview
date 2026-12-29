// SPDX-License-Identifier: AGPL-3.0-only
// A 股下单规则（#1697，规格 #1697 第 3 条；决策记录 0019 的规则表在市场包 rules-cn.ts，那里有每一项的出处与「待核对」）：
// 网关在下单前判断，被拒的单写清原因，不进场所、不进台账。判断顺序：收单时段 → 申报数量 → 价格 → T+1 可用数量。
// 纯函数，不带 Node 与 DOM。判断要的当时情形（规则值、涨跌停价、可用数量）由场所交进来（Venue.ashare）。
//
// 每一条的依据（深交所《交易规则（2026年修订）》条号照 market/rules-cn.ts 里的转述，沪市与北交所对应条款待核对）：
//   - 收单时段：09:15–11:30、13:00–14:57 收申报，14:57–15:00 收盘集合竞价；11:30–13:00 午间休市不收；
//     15:05–15:30 盘后固定价格交易按固定价撮合，本通道（限价单）不支持，拒并说明。
//   - 申报数量：买入按 min 起、step 递增。卖出可一次带走全部零头（深 3.3.8），逐股递增的板块低于起点只能清仓。
//   - 价格：限价在当天涨停价与跌停价之间（含），并是最小变动价位的整数倍。
//   - T+1：当天买入的当天不能卖，卖出不能超过可用数量。
import { canon, dec, floorLot, isMultiple, sellBalance, type Dec } from '@katanaview/ledger'
import type { AshareContext, Message } from './types.ts'

type AshareVerdict = { ok: true } | { ok: false; message: Message; rule: string }

const refuse = (rule: string, message: Message): AshareVerdict => ({ ok: false, message, rule })

export function checkAshareOrder(
  order: { side: 'buy' | 'sell'; type: string; qty: string; price: string | null; stopPrice?: string | null },
  context: AshareContext,
  changes: {
    protection: boolean
    quantityChanged: boolean
    limitPrice: string | null
    triggerPrice: string | null
    remaining: Dec
    checkSale: boolean
  },
): AshareVerdict {
  if (!changes.protection) {
    const { phase } = context
    if (phase === 'break')
      return refuse(
        'ashare.session',
        /*i18n*/ { id: 'execution.ashare.break', message: '午间休市（11:30–13:00），不收单：13:00 以后再下' },
      )
    if (phase === 'after_hours')
      return refuse(
        'ashare.session',
        /*i18n*/ {
          id: 'execution.ashare.afterHours',
          message: '现在是盘后固定价格交易时段（15:05–15:30），按固定价撮合，这个通道只支持限价单，不收单',
        },
      )
    if (phase === 'closed')
      return refuse(
        'ashare.session',
        /*i18n*/ {
          id: 'execution.ashare.closed',
          message: '现在不是交易时间，不收单：交易日 09:15–11:30、13:00–15:00 才能下',
        },
      )
    if (order.type !== 'limit' && !context.localOrders)
      return refuse(
        'ashare.type',
        /*i18n*/ {
          id: 'execution.ashare.limitOnly',
          message: 'A 股通道只支持限价单，不支持 {type}',
          values: { type: order.type },
        },
      )
  }
  const held = dec(context.held)
  const overAvailable = changes.checkSale && context.settlement === 'T+1' && changes.remaining.gt(context.sellable)
  if (changes.quantityChanged) {
    const qty = dec(order.qty)
    const { lot } = context
    if (!qty.isInteger() || qty.lte(0))
      return refuse(
        'ashare.lot',
        /*i18n*/ {
          id: 'execution.ashare.wholeShares',
          message: '数量 {qty} 要是正整数（股）',
          values: { qty: order.qty },
        },
      )
    if (lot.max !== undefined && qty.gt(lot.max))
      return refuse(
        'ashare.lot',
        /*i18n*/ {
          id: 'execution.ashare.lotMax',
          message: '数量 {qty} 超过单笔上限 {max} 股',
          values: { qty: order.qty, max: lot.max },
        },
      )
    const selling = order.side === 'sell'
    const balance = selling ? sellBalance(held, dec(context.reserved)) : undefined
    // 部分成交后，超出可卖量的加量仍由 T+1 说明；零头只比较改后还要卖的股数。
    const want = selling ? changes.remaining : qty
    if (!overAvailable && !want.eq(floorLot(want, dec(String(lot.step)), dec(String(lot.min)), balance)))
      return refuse(
        'ashare.lot',
        order.side === 'buy'
          ? /*i18n*/ {
              id: 'execution.ashare.lotSizeBuy',
              message: '数量 {qty} 不合规则：买入要从 {min} 股起、之后按 {step} 股递增',
              values: { qty: order.qty, min: lot.min, step: lot.step },
            }
          : /*i18n*/ {
              id: 'execution.ashare.lotSizeSell',
              message:
                '数量 {qty} 不合规则：卖出从 {min} 股起、按 {step} 股递增，可一次清仓；起点与步长相同时可一次带走全部零股',
              values: { qty: order.qty, min: lot.min, step: lot.step },
            },
      )
  }
  if (order.price === null && order.type === 'limit')
    return refuse('ashare.price', /*i18n*/ { id: 'execution.ashare.needPrice', message: '限价单要写价格' })
  for (const value of [changes.triggerPrice, changes.limitPrice]) {
    if (value == null) continue
    const price = dec(value)
    if (!isMultiple(price, dec(context.tickSize)))
      return refuse(
        'ashare.tick',
        /*i18n*/ {
          id: 'execution.ashare.tick',
          message: '价格 {price} 不是最小变动价位 {tick} 的整数倍',
          values: { price: value, tick: context.tickSize },
        },
      )
  }
  if (changes.limitPrice !== null) {
    const value = changes.limitPrice
    const price = dec(value)
    if (price.gt(context.limits.up))
      return refuse(
        'ashare.limitUp',
        /*i18n*/ {
          id: 'execution.ashare.limitUp',
          message: '价格 {price} 高于今天的涨停价 {limit}，会被交易所拒',
          values: { price: value, limit: context.limits.up },
        },
      )
    if (price.lt(context.limits.down))
      return refuse(
        'ashare.limitDown',
        /*i18n*/ {
          id: 'execution.ashare.limitDown',
          message: '价格 {price} 低于今天的跌停价 {limit}，会被交易所拒',
          values: { price: value, limit: context.limits.down },
        },
      )
  }
  if (overAvailable)
    return refuse(
      'ashare.t1',
      /*i18n*/ {
        id: 'execution.ashare.t1',
        message: 'T+1：当天买入的不能当天卖，卖出 {qty} 股超过可卖数量 {sellable}（持仓 {held}）',
        values: { qty: canon(changes.remaining), sellable: canon(dec(context.sellable)), held: canon(held) },
      },
    )
  return { ok: true }
}
