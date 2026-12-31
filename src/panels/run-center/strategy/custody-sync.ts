// SPDX-License-Identifier: AGPL-3.0-only
import { type Account, parseDec } from '@katanaview/ledger'
import type { MarginViews } from '../../ledger-tables/use-margin-account'
import type { StrategyView } from './types'
import { engineWallet, walletDifference } from './portfolio-capital'

export type SyncInput = {
  accounts: Account[]
  margins: MarginViews
  frame: StrategyView['positionAccount']
  now: number
}
export type Statement = {
  account: string
  time: number
  currency: string
  wallet: string | null
  equity: string | null
  source?: 'engine' | 'paper' | 'venue'
  gap?: string
}

export function custodyBalances({ accounts, margins, frame, now }: SyncInput) {
  const rows: Statement[] = []
  for (const account of accounts) {
    if (account.archivedAt !== null) continue
    const venue = account.venue?.balances
    if (venue && !account.venue?.mismatch.length)
      for (const item of venue.items) {
        rows.push({
          account: account.id,
          time: venue.at,
          currency: item.ccy,
          wallet: item.cash ?? null,
          equity: item.equity,
          source: 'venue',
        })
      }
    if (account.source === 'sim')
      for (const item of engineWallet(account, frame) ?? []) {
        rows.push({
          account: account.id,
          time: now,
          currency: item.currency,
          wallet: item.total,
          equity: null,
          source: 'engine',
          gap: walletDifference(item)?.toFixed(),
        })
      }
    const m = margins.get(account.id)
    if (account.source === 'paper' && m?.accountId === account.id && m.fundsKnown) {
      const balance = parseDec(m.balance),
        floating = parseDec(m.unrealized)
      const equity = m.priceStoppedAt === null && !m.missingPrice.length ? parseDec(m.equity) : null
      rows.push({
        account: account.id,
        time: now,
        currency: m.currency,
        wallet: m.balance,
        equity: equity?.toFixed() ?? null,
        source: 'paper',
        gap: balance && floating && equity ? equity.minus(balance).minus(floating).toFixed() : undefined,
      })
    }
  }
  return rows
}

export type Review = {
  key: string
  account: string
  note: string
  status: 'open' | 'reviewed'
  updated: number
  reviewer: string
}
const prefix = 'katana.custody.review.v1.'
export function reviewHistory() {
  const events: Review[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const id = localStorage.key(i)
    if (!id?.startsWith(prefix)) continue
    const value = JSON.parse(localStorage.getItem(id) ?? 'null')
    if (
      value &&
      typeof value.key === 'string' &&
      typeof value.account === 'string' &&
      typeof value.note === 'string' &&
      typeof value.reviewer === 'string' &&
      Number.isSafeInteger(value.updated) &&
      ['reviewed', 'open'].includes(value.status)
    )
      events.push(value)
  }
  return events.sort((a, b) => a.updated - b.updated)
}
export function recordReview(review: Review) {
  localStorage.setItem(prefix + crypto.randomUUID(), JSON.stringify(review))
}
