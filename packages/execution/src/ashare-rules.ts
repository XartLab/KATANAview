// SPDX-License-Identifier: AGPL-3.0-only
// A 股下单规则（#1697，规格 #1697 第 3 条；决策记录 0019 的规则表在市场包 rules-cn.ts，那里有每一项的出处与「待核对」）：
// 网关在下单前判断，被拒的单写清原因，不进场所、不进台账。判断顺序：收单时段 → 申报数量 → 价格 → T+1 可用数量。
// 纯函数，不带 Node 与 DOM。判断要的当时情形（规则值、涨跌停价、可用数量）由场所交进来（Venue.ashare）。
//
// 每一条的依据（深交所《交易规则（2026年修订）》条号照 market/rules-cn.ts 里的转述，沪市与北交所对应条款待核对）：
//   - 收单时段：09:15–11:30、13:00–14:57 收申报，14:57–15:00 收盘集合竞价；11:30–13:00 午间休市不收；
//     15:05–15:30 盘后固定价格交易按固定价撮合，本通道（限价单）不支持，拒并说明。
//   - 申报数量：买入要是 min 起、按 step 递增（主板 100 股整数倍；科创板 200 股起、1 股递增）；卖出余额不足一手时一次性全部卖出可以不满足。
//   - 价格：限价在当天涨停价与跌停价之间（含），并是最小变动价位的整数倍。
//   - T+1：当天买入的当天不能卖，卖出不能超过可用数量。
import { canon, dec, isMultiple } from '@katanaview/ledger'
import type { AshareContext, Message } from './types.ts'

// A 股不做手动交易（用户 2026-11-27，#2396，延续 11-21「A 股是盯盘分析终端，不做交易」）：网关在入口一处拒绝，界面与 Agent 读同一个结果。
// 下面的 checkAshareOrder 是成交规则，不是这道门：模拟盘的撮合、QMT 的自动策略、扫描与策略报告还在用它，所以它留着。
// 场所代码是品种 id「代码.场所」里点后面那段（决策记录 0047，同 market 包的 CN_VENUES；执行包不引市场包，所以这里写一份，
// 由服务里的 manual-block.test.ts 对着 CN_VENUES 守着不漂）。

/** 不收手动单的场所：沪、深、北交所。 */
export const MANUAL_BLOCKED_VENUES: readonly string[] = ['XSHG', 'XSHE', 'BJSE']

/** 规则名：被拒的结果、意图的 rulesHit 里写它，界面按它认出这是「A 股不做手动交易」。 */
export const ASHARE_MANUAL_RULE = 'ashare.manual'

/** 品种 id 属于哪个场所（点后面那段）；不是「代码.场所」的写法是 null。 */
export function venueOfInstrument(instrument: string): string | null {
  const dot = instrument.lastIndexOf('.')
  return dot > 0 && dot < instrument.length - 1 ? instrument.slice(dot + 1) : null
}

/** 这个品种不收手动单：给原因；收就是 null。人在界面上点的、Agent 提交又被人接受的、window.katana 与 MCP 的单都算手动；引擎来的策略单不算。 */
export function manualBlockOf(instrument: string): Message | null {
  const venue = venueOfInstrument(instrument)
  if (venue === null || !MANUAL_BLOCKED_VENUES.includes(venue)) return null
  return /*i18n*/ {
    id: 'execution.ashare.noManual',
    message: 'A 股暂不支持手动交易：这里只看行情、盘面与回放，不下单',
  }
}

export type AshareVerdict = { ok: true } | { ok: false; message: Message; rule: string }

const refuse = (rule: string, message: Message): AshareVerdict => ({ ok: false, message, rule })

export function checkAshareOrder(
  order: { side: 'buy' | 'sell'; type: string; qty: string; price: string | null },
  context: AshareContext,
): AshareVerdict {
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
  const qty = dec(order.qty)
  const { lot } = context
  const held = dec(context.held)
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
  const regular = qty.gte(lot.min) && isMultiple(qty.minus(lot.min), dec(String(lot.step)))
  // 卖出：账户在这个品种上的余额不足一个申报单位时，一次性全部卖出
  const clearing = order.side === 'sell' && qty.eq(held) && held.lt(lot.min)
  if (!regular && !clearing)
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
            message: '数量 {qty} 不合规则：卖出要从 {min} 股起、之后按 {step} 股递增（余额不足一手时可以一次全部卖出）',
            values: { qty: order.qty, min: lot.min, step: lot.step },
          },
    )
  if (order.price === null && order.type === 'limit')
    return refuse('ashare.price', /*i18n*/ { id: 'execution.ashare.needPrice', message: '限价单要写价格' })
  // 市价单、止损单没有价（模拟盘自己撮合才收，localOrders）：价位与涨跌停只判有价的
  const price = order.price === null ? null : dec(order.price)
  if (price !== null && !isMultiple(price, dec(context.tickSize)))
    return refuse(
      'ashare.tick',
      /*i18n*/ {
        id: 'execution.ashare.tick',
        message: '价格 {price} 不是最小变动价位 {tick} 的整数倍',
        values: { price: order.price ?? '', tick: context.tickSize },
      },
    )
  if (price !== null && price.gt(context.limits.up))
    return refuse(
      'ashare.limitUp',
      /*i18n*/ {
        id: 'execution.ashare.limitUp',
        message: '价格 {price} 高于今天的涨停价 {limit}，会被交易所拒',
        values: { price: order.price ?? '', limit: context.limits.up },
      },
    )
  if (price !== null && price.lt(context.limits.down))
    return refuse(
      'ashare.limitDown',
      /*i18n*/ {
        id: 'execution.ashare.limitDown',
        message: '价格 {price} 低于今天的跌停价 {limit}，会被交易所拒',
        values: { price: order.price ?? '', limit: context.limits.down },
      },
    )
  if (order.side === 'sell' && context.settlement === 'T+1' && qty.gt(context.sellable))
    return refuse(
      'ashare.t1',
      /*i18n*/ {
        id: 'execution.ashare.t1',
        message: 'T+1：当天买入的不能当天卖，卖出 {qty} 股超过可卖数量 {sellable}（持仓 {held}）',
        values: { qty: order.qty, sellable: canon(dec(context.sellable)), held: canon(held) },
      },
    )
  return { ok: true }
}
