// SPDX-License-Identifier: AGPL-3.0-only
import { ASHARE_FEES, OKX_REGULAR_FEES } from '@katanaview/ledger'

// 模拟盘的默认费率（#1108 规格，2026-11-14）。界面开账户的表单和网关用同一份，用户可以改。
// A 股：佣金万 2.5、每笔最低 5 元（国内券商常见的网上交易档，各家不同，规格定的默认值，没有官方出处）。
// 印花税卖出 0.05%、只在卖出收：财政部 税务总局公告 2023 年第 39 号「关于减半征收证券交易印花税的公告」，2023-08-28 起执行
// （税率 0.05% 来自该公告减半前 0.1% 的惯例说法，公告正文只写减半，2026-11-14 读自 http://m.mof.gov.cn/czxw/202308/t20230827_3904226.htm，正文没写税率数字）。
// 过户费 0.001%（0.01‰）：中国结算 2022-04-28 通知，2022-04-29 起沪深、北京市场 A 股统一按成交金额 0.01‰ 双向收取，
// 2026-11-14 读自 https://www.cs.com.cn/gppd/gsyj/202204/t20220429_6265460.html（媒体转述，中国结算原通知没读到）。
// 加密：现货、永续各自的挂单 / 吃单，取台账包 fee-defaults.ts 的 OKX 普通档（#3255，出处写在那里）；commissionRate 是没分档的老账户与没给档位的调用方用的单一费率。
// A 股的数也在 fee-defaults.ts（ASHARE_FEES），上面的出处照旧。
// 比例滑点（#3044，基点）：A 股 5 bps 取 tick-stock-panel（MIT）e86be45 backend/app/strategy/paper.py 63 行的 DEFAULT_SLIPPAGE_BPS（2026-12-24 读）；
// 加密 0：TSP 只有 A 股，没有加密的口径，待定，挂测量票 #2400（量一下主流永续的实际滑点再定）。
export const PAPER_DEFAULTS = {
  ashare: {
    currency: 'CNY',
    commissionRate: ASHARE_FEES.commissionRate,
    commissionMin: ASHARE_FEES.commissionMin,
    stampRate: ASHARE_FEES.stampRate,
    transferRate: ASHARE_FEES.transferRate,
    slippageBps: '5',
  },
  crypto: {
    currency: 'USDT',
    commissionRate: OKX_REGULAR_FEES.spot.taker,
    commissionMin: '0',
    stampRate: '0',
    transferRate: '0',
    slippageBps: '0',
  },
} as const
