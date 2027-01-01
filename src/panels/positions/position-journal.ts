// SPDX-License-Identifier: AGPL-3.0-only
import type { JournalTarget } from '../kit/today-view'
import type { BookRow } from '../ledger-tables/position-book'

/** 仓位簿这一行跳到交易日志时能唯一确定哪些筛选条件（账户、品种）；两项都不唯一返回 null。 */
export function positionJournalTarget(row: Pick<BookRow, 'instrument' | 'legs' | 'sources'>): JournalTarget | null {
  const entries = row.sources.length > 0 ? row.sources : row.legs
  const accounts = new Set(entries.map((item) => item.accountId))
  const instruments = new Set(entries.map((item) => item.instrument))
  const account = accounts.size === 1 ? [...accounts][0] : undefined
  const instrument = row.instrument ?? (instruments.size === 1 ? [...instruments][0] : undefined)
  if (!account && !instrument) return null
  return { ...(account ? { account } : {}), ...(instrument ? { instrument } : {}) }
}
