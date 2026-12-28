// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, paperFeeTotal, slipPrice, type Dec, type PaperRates, type PriceLimits } from '@katanaview/ledger'

// 模拟盘的集合竞价单（#3044，TSP P04 / P05）：次日开盘、今日收盘单碰到它等的那一次集合竞价，结论是成交、顺延还是过期。
// 纯函数，不带 Node 与 DOM；场所（replay-venue.ts）调用。费率上下限、比例滑点、按金额折股数、买入预检是网关与下单面板共用的，在台账包 paper-fees.ts。
//
// 参考口径：tick-stock-panel（MIT）提交 e86be45 的 backend/app/strategy/paper.py（2026-12-24 读），只取思路，按我们的架构重写：
//   - next_open 按次一交易日开盘价、close 按当日收盘价成交（文件头 19–23 行，settle_day 1156 行起）。
//   - 触及涨停的买单 / 跌停的卖单开了 queue_limit_orders 就转次日开盘重试、计顺延，顺延超过 MAX_POSTPONE_DAYS = 3（65 行）过期
//     （_queue_or_expire 915 行）。我们照 P05「涨停买单排队不成交」总是排队。
//   - TSP 先加滑点再判「价 ≥ 涨停价」（_fill_order 807 行起），滑点会把本来成交得了的单判成涨停；我们按加滑点之前的价判封板，滑点封顶在涨跌停价。
//   - 撮合时资金不够的过期（_fill_order 820–823 行）。

/** 集合竞价单的有效期：at_open 次日开盘（下单之后的第一个开盘集合竞价），at_close 今日收盘（当天的收盘集合竞价，沪深 14:57–15:00）。 */
export type AuctionTif = 'at_open' | 'at_close'
export const isAuctionTif = (tif: string | null | undefined): tif is AuctionTif =>
  tif === 'at_open' || tif === 'at_close'

/**
 * 越过集合竞价那一刻以后，多久之内收到的第一笔才算集合竞价价（#3047 评审：行情在那一刻前后断了，恢复后的价不是集合竞价价）。
 * 依据：推导——实时行情每秒推一次（market/src/sim/sim-feed.ts 的 subscribeQuotes），一分钟没有新行情就是断了；一分钟也是最细的 K 线，
 * 这一分钟里的价属于开盘（收盘）那一根。真实数据源的推送间隔待实测，挂测量票 #2400。
 */
export const AUCTION_PRINT_WINDOW_MS = 60_000

/** 一字板顺延的上限：连续这么多个交易日成交不了就过期（TSP MAX_POSTPONE_DAYS = 3，paper.py 65 行）。 */
export const PAPER_MAX_DEFERRALS = 3

/** 集合竞价单的成交价从哪来：开盘集合竞价（9:25 撮合，9:30 起第一笔行情上的价）、收盘集合竞价（14:57–15:00，15:00 那一刻的价）。 */
export type AuctionKind = 'open' | 'close'

export type AuctionOutcome =
  | { kind: 'fill'; price: Dec; raw: Dec; slippage: Dec; fees: Dec }
  /** 一字板：顺延到下一交易日开盘，deferrals 是顺延以后的次数。 */
  | { kind: 'defer'; deferrals: number; sealed: 'up' | 'down' }
  /** 过期：顺延够了还封着（sealed），或撮合时钱不够（cash，带要的钱与可用）。 */
  | { kind: 'expire'; reason: 'sealed'; sealed: 'up' | 'down'; deferrals: number }
  | { kind: 'expire'; reason: 'cash'; need: Dec; available: Dec }

/**
 * 一张集合竞价单碰到它要的那一次集合竞价，结论是什么。
 *   - 封板：买单的集合竞价价在涨停价上（一字涨停）、卖单在跌停价上（一字跌停），照 P05「涨停买单排队不成交」不成交，
 *     顺延到下一交易日开盘；已经顺延了 PAPER_MAX_DEFERRALS 次的过期（TSP _queue_or_expire）。判封板用加滑点之前的价。
 *   - 否则按集合竞价价加滑点成交（slipPrice，封顶在涨跌停价）；买单的成交额加费用超过可用资金（cash，不给不查）就过期。
 */
export function auctionOutcome(
  order: { side: 'buy' | 'sell'; qty: Dec; deferrals: number },
  market: { raw: Dec; limits: PriceLimits; tick: Dec },
  account: { rates: PaperRates; cash: Dec | null },
): AuctionOutcome {
  const { side, qty, deferrals } = order
  const { raw, limits, tick } = market
  const sealed =
    limits === null
      ? null
      : side === 'buy' && raw.gte(limits.up)
        ? 'up'
        : side === 'sell' && raw.lte(limits.down)
          ? 'down'
          : null
  if (sealed)
    return deferrals < PAPER_MAX_DEFERRALS
      ? { kind: 'defer', deferrals: deferrals + 1, sealed }
      : { kind: 'expire', reason: 'sealed', sealed, deferrals }
  const { price, slippage } = slipPrice({ raw, side, bps: dec(account.rates.slippageBps), tick, limits })
  const notional = price.times(qty)
  const fees = paperFeeTotal(account.rates, side, notional)
  if (side === 'buy' && account.cash !== null && notional.plus(fees).gt(account.cash))
    return { kind: 'expire', reason: 'cash', need: notional.plus(fees), available: account.cash }
  return { kind: 'fill', price, raw, slippage, fees }
}

/** 写进订单备注与过程的话（存档文字，不随界面语言变）：顺延、过期、错过。 */
export const auctionNotes = {
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 订单备注是存档文字，不随界面语言变
  name: (kind: AuctionKind) => (kind === 'open' ? '开盘集合竞价' : '收盘集合竞价'),
  defer: (kind: AuctionKind, day: string, sealed: 'up' | 'down', raw: Dec, deferrals: number) =>
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    `${day} ${auctionNotes.name(kind)}价 ${canon(raw)} ${sealed === 'up' ? '封在涨停价，买单排队不成交' : '封在跌停价，卖单排队不成交'}，顺延到下一交易日开盘（第 ${deferrals}/${PAPER_MAX_DEFERRALS} 次）`,
  expireSealed: (kind: AuctionKind, day: string, sealed: 'up' | 'down', raw: Dec) =>
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    `${day} ${auctionNotes.name(kind)}价 ${canon(raw)} 仍${sealed === 'up' ? '封在涨停价' : '封在跌停价'}，已顺延 ${PAPER_MAX_DEFERRALS} 个交易日，过期`,
  expireCash: (kind: AuctionKind, day: string, need: Dec, available: Dec) =>
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    `${day} ${auctionNotes.name(kind)}成交要 ${need.toFixed(2)}（含费用与滑点），可用资金只有 ${available.toFixed(2)}，过期`,
  missed: (kind: AuctionKind, day: string) =>
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    `没收到 ${day} ${auctionNotes.name(kind)}那一刻的行情（服务当时没在运行或行情断了），没有成交价，过期`,
}
