// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '@katanaview/ledger'

export type PaperOpenPosition = {
  side: 'long' | 'short'
  qty: string
}

/** 模拟户策略表里的今日盈亏写法：常规金额保留 2 位与上方累计盈亏对齐，极小非零金额不舍入成 0.00。 */
export function formatPaperTodayPnl(today: string | null): string {
  if (today === null) return '—'
  const value = Number(today)
  if (!Number.isFinite(value)) return today
  const abs = Math.abs(value)
  if (abs === 0) return '0.00'
  if (abs >= 0.01) {
    return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  }
  return value.toLocaleString(undefined, { maximumFractionDigits: 6 })
}

/** 查该模拟户策略对应账户与品种上当前未平的非零持仓，供停止确认框提示。 */
export function paperOpenPositions(
  positions: readonly Pick<PositionRow, 'accountId' | 'instrument' | 'leg' | 'qty'>[],
  accountId: string,
  instrument: string,
): PaperOpenPosition[] {
  const held: PaperOpenPosition[] = []
  for (const row of positions) {
    if (row.accountId !== accountId || row.instrument !== instrument) continue
    const num = Number(row.qty)
    if (!Number.isFinite(num) || num === 0) continue
    const side: 'long' | 'short' = row.leg === 'short' || (row.leg === 'net' && num < 0) ? 'short' : 'long'
    const qty = row.qty.startsWith('-') ? row.qty.slice(1) : row.qty
    held.push({ side, qty })
  }
  return held
}
