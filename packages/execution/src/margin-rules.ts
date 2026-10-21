// SPDX-License-Identifier: AGPL-3.0-only
import type { MarginMode } from '@katanaview/ledger'

// 永续合约的保证金规则（决策记录 0026）：维持保证金率的档位、最大杠杆、默认杠杆与保证金模式。
// 规则跟着品种走（决策记录 0019）：数据源能按品种给就用数据源的（Gateway 的 marginRulesFor 依赖），给不出才用这里按场所写的默认表。
// 现在回放只回放模拟市场（replay-port.ts 的 appSpecFor 只认模拟品种），所以表里只有模拟市场一行；真实场所接进来时往表里加一行，
// 或者由数据源按品种给，不改计算。
//
// 默认值的出处与待核对（2026-10-18）：
// - 档位的形状（名义价值分档，每档一个维持保证金率和一个维持保证金速算额 cum）照币安 U 本位合约的做法：
//   维持保证金 = 名义价值 × 档位的维持保证金率 − 档位的速算额。币安的 API 文档 Notional and Leverage Brackets 返回的正是
//   每档的 maintMarginRatio 与 cum 两项。**这次读不到原文**（本机的网络策略拦了 binance.com 与 developers.binance.com），形状是按
//   「币安强平价文档用的 maintenance amount」的理解写的，**待核对**。
// - 数值：模拟市场只用一档，维持保证金率 0.4%、速算额 0、最大 125 倍，取自对币安 BTCUSDT 第一档的记忆（0.4%、125 倍），
//   **待核对**，真实币安的档位会随时间改，不能当真。模拟市场的盈亏只在回放里，数值错了不涉及真钱。
// - 默认杠杆 20 倍、全仓：设计稿的下单面板样稿（#387 评论第三版）里的默认；币安新账户的默认杠杆随品种不同，**待核对**。

/** 维持保证金的一档：名义价值不超过 upTo（null 是不封顶）用这一档。 */
export type MaintenanceBracket = {
  upTo: string | null
  /** 维持保证金率，十进制字符串（0.004 是 0.4%）。 */
  rate: string
  /** 速算额：让相邻两档在分界处连续（币安称 maintenance amount）。 */
  cum: string
}

export type MarginRules = {
  maxLeverage: number
  defaultLeverage: number
  defaultMode: MarginMode
  /** 按 upTo 从小到大排，最后一档 upTo 是 null。 */
  brackets: readonly MaintenanceBracket[]
}

const SIM_RULES: MarginRules = {
  maxLeverage: 125,
  defaultLeverage: 20,
  defaultMode: 'cross',
  brackets: [{ upTo: null, rate: '0.004', cum: '0' }],
}

/** 场所 → 默认规则。键是品种号 `代码@数据源` 里 @ 后面的数据源。 */
const VENUE_RULES: Readonly<Record<string, MarginRules>> = { sim: SIM_RULES }

/** 表里没有的场所用的兜底：同模拟市场，但最大杠杆压到 20（没读过它的规则，不放大杠杆）。 */
const FALLBACK_RULES: MarginRules = { ...SIM_RULES, maxLeverage: 20 }

export const venueOfRef = (ref: string): string => ref.slice(ref.lastIndexOf('@') + 1)

/** 一个品种的默认保证金规则（数据源没按品种给时用）。 */
export const defaultMarginRules = (ref: string): MarginRules => VENUE_RULES[venueOfRef(ref)] ?? FALLBACK_RULES
