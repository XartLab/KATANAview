// SPDX-License-Identifier: AGPL-3.0-only
import { pineCosts } from '../../../analysis/pine/costs'
import type { BacktestCosts } from './backtest-setup'

// 图上策略的回测按什么成本算。先看用户在这张图上给这个品种改的，再看脚本里写的，都没有就按交易所公开的费率；
// 还是没有就是没算，报告照实写。脚本和 Pine 两路都用这一份。

/** 每一项从哪来：user 用户改的，script 脚本里写的，venue 交易所公开费率，none 没人填、没算。 */
type From = 'user' | 'script' | 'venue' | 'none'
export type RunCosts = {
  /** 每笔成交额的百分比；null 是脚本自己算的（写成变量，或按张、按笔收），读不出是多少。 */
  commission: number | null
  commissionFrom: From
  fixed?: { mode: NonNullable<BacktestCosts['mode']>; amount: number }
  /** 跳数；null 同上。 */
  slippage: number | null
  slippageFrom: From
  /** none 品种没有资金费；off 用户关了；failed 历史没取到；engine 这个引擎算不了；wanted 带着历史去算，够不够看结果。 */
  funding: 'none' | 'off' | 'failed' | 'engine' | 'wanted'
}
/** 脚本里写的；没写是 null，写了但读不出数是 'own'。 */
export type DeclaredCosts = { commission: number | 'own' | null; slippage: number | 'own' | null }

/**
 * OKX 永续普通用户（Lv1）的吃单费率，百分比。OKX 帮助中心「How are futures trading fees calculated on OKX?」
 * （www.okx.com/en-us/help/how-to-calculate-the-contract-transaction-fee，2026-12-26 查）：Lv1 taker 0.05%、maker 0.02%。
 */
const OKX_PERPETUAL_TAKER = 0.05
/** 这个品种公开的费率；不知道是 null。 */
const venueRate = (symbol: string) => (symbol.endsWith('-PERP.OKX') ? OKX_PERPETUAL_TAKER : null)

export const isPerpetual = (symbol: string) => symbol.includes('-PERP.')

export function resolveCosts(
  symbol: string,
  declared: DeclaredCosts,
  saved: BacktestCosts | undefined,
): Omit<RunCosts, 'funding'> {
  const pick = (own: number | undefined, script: number | 'own' | null, venue: number | null): [number | null, From] =>
    own !== undefined
      ? [own, 'user']
      : script !== null
        ? [script === 'own' ? null : script, 'script']
        : venue !== null
          ? [venue, 'venue']
          : [0, 'none']
  const [commission, commissionFrom] = pick(saved?.commission, declared.commission, venueRate(symbol))
  const [slippage, slippageFrom] = pick(saved?.slippage, declared.slippage, null)
  return { commission, commissionFrom, slippage, slippageFrom }
}

/** 只改写用户覆盖和交易所默认的成本，脚本自带的声明原样交给 Pine。 */
export function pineReportCosts(symbol: string, source: string, saved?: BacktestCosts) {
  const costs = resolveCosts(symbol, pineCosts(source), saved)
  const change = {
    capital: saved?.capital,
    mode: saved?.mode,
    ...(costs.commission === null || costs.commissionFrom === 'script' ? {} : { commission: costs.commission }),
    ...(costs.slippage === null || costs.slippageFrom === 'script' ? {} : { slippage: costs.slippage }),
  }
  return { costs, change }
}
