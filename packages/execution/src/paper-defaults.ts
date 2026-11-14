// SPDX-License-Identifier: AGPL-3.0-only
// 模拟盘的默认费率（#1108 规格，2026-11-14）。界面开账户的表单和网关用同一份，用户可以改。
// A 股：佣金万 2.5、每笔最低 5 元（国内券商常见的网上交易档，各家不同，规格定的默认值）；印花税卖出 0.05%（财政部 税务总局公告 2023 年第 39 号，
// 2023-08-28 起由 0.1% 减半，只在卖出收；出处凭记忆，读取日期待核对）；过户费 0.001%（中国结算 2022-04-29 起，按成交金额、买卖双向；待核对）。
// 加密：taker 0.1%（币安现货的基础费率，规格定的默认值）。
export const PAPER_DEFAULTS = {
  ashare: {
    currency: 'CNY',
    commissionRate: '0.00025',
    commissionMin: '5',
    stampRate: '0.0005',
    transferRate: '0.00001',
  },
  crypto: {
    currency: 'USDT',
    commissionRate: '0.001',
    commissionMin: '0',
    stampRate: '0',
    transferRate: '0',
  },
} as const
