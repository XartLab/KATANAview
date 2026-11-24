// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetTable } from '@katanaview/market/wire/dataset'

// 盘口梯旁的资金费率（#1995 M5）：当前这一期的费率与下次结算倒计时，来自数据集 crypto.funding 里 settled 为假的那一行
// （time 是预计结算时刻，fundingRate 是交易所当前给的这一期的费率，百分数）。
// 读法照 TradingView 的资金费率帮助文章（Funding rate: a guide to market sentiment）与 Binance、OKX 合约页：费率与「距下次结算 hh:mm:ss」并排。

export type Funding = { rate: number; next: number }

/** 数据集里还没结算的那一行；没有（现货、数据源没给下一期）是 null，不拿最近一期已结算的冒充。 */
export function upcomingFunding(table: DatasetTable): Funding | null {
  for (let index = table.rows.length - 1; index >= 0; index--) {
    const row = table.rows[index]!
    if (row.settled !== false) continue
    const rate = row.fundingRate
    const next = row.time
    return typeof rate === 'number' && typeof next === 'number' && Number.isFinite(rate) && Number.isFinite(next)
      ? { rate, next }
      : null
  }
  return null
}

/** 费率写成带符号的百分数，四位小数（0.01 → +0.0100%）。 */
export const fundingText = (rate: number): string => `${rate > 0 ? '+' : ''}${rate.toFixed(4)}%`

/**
 * 距下次结算的倒计时 hh:mm:ss。已过了预计结算时刻（交易所还没给下一期）返回 null：界面写「结算中」，不写负数。
 */
export function countdownText(next: number, now: number): string | null {
  const left = Math.floor((next - now) / 1000)
  if (left < 0) return null
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(left / 3600))}:${pad(Math.floor((left % 3600) / 60))}:${pad(left % 60)}`
}
