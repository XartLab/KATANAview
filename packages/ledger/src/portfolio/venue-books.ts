// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '../derive.ts'
import { dec } from '../num.ts'
import type { Account, VenuePosition } from '../types.ts'

// OKX 同一个合约可以同时有全仓、逐仓两份（双向持仓还分多空腿），台账按净数记账，抵成零就看不见了。
// 给人看、给人平的都用这里的逐份行：每份的身份是 品种 + 全仓/逐仓 + 方向腿，发平仓时原样带回去。

/**
 * 密钥直连的加密交易所：急停、平仓直接问交易所，永续按它报的一份一份列。加一家交易所在这里登记，
 * 做法见 docs/architecture/adding-an-exchange.md。
 */
export const DIRECT_EXCHANGES = ['okx', 'binance'] as const
export type DirectExchange = (typeof DIRECT_EXCHANGES)[number]
export const isDirectExchange = (provider: string | undefined): provider is DirectExchange =>
  (DIRECT_EXCHANGES as readonly (string | undefined)[]).includes(provider)

/** 这个账户的永续按交易所报的一份一份列。 */
export const listsBooks = (account: Account | undefined): boolean =>
  isDirectExchange(account?.external?.provider) && account.venue?.positions !== undefined

export const isPerpRef = (instrument: string): boolean => instrument.includes('-PERP.')

function bookRow(accountId: string, book: VenuePosition, ledger: PositionRow | undefined, first: boolean): PositionRow {
  const id = `${book.mode}|${book.leg}`
  const same = ledger !== undefined && ledger.leg === book.leg && dec(ledger.qty).eq(book.qty)
  return {
    accountId,
    instrument: book.instrument,
    leg: book.leg,
    mode: book.mode,
    qty: book.qty,
    avgPrice: same ? ledger.avgPrice : book.avgPrice,
    lots: same
      ? ledger.lots
      : book.avgPrice === null
        ? []
        : [
            {
              id,
              direction: dec(book.qty).isNegative() ? 'short' : 'long',
              qty: dec(book.qty).abs().toFixed(),
              price: book.avgPrice,
              time: ledger?.lots[0]?.time ?? 0,
            },
          ],
    // 已平盈亏和手续费台账只有合计，记在第一份上，免得加两遍
    realizedPnl: first ? (ledger?.realizedPnl ?? []) : [],
    fees: first ? (ledger?.fees ?? []) : [],
  }
}

/** 台账的持仓行里，OKX 账户的永续换成一份一行；现货和别的账户原样。 */
export function rowsByBook(accounts: readonly Account[], rows: readonly PositionRow[]): PositionRow[] {
  const listed = new Map(
    accounts
      .filter(listsBooks)
      .map((account) => [account.id, account.venue!.positions!.filter((book) => isPerpRef(book.instrument))]),
  )
  if (listed.size === 0) return [...rows]
  const has = (accountId: string, instrument: string) =>
    listed.get(accountId)?.some((book) => book.instrument === instrument) === true
  const out = rows.filter((row) => !has(row.accountId, row.instrument))
  for (const [accountId, books] of listed) {
    const seen = new Set<string>()
    for (const book of books) {
      const ledger = rows.find((row) => row.accountId === accountId && row.instrument === book.instrument)
      out.push(bookRow(accountId, book, ledger, !seen.has(book.instrument)))
      seen.add(book.instrument)
    }
  }
  return out
}
