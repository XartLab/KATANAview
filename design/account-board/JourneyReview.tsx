// SPDX-License-Identifier: AGPL-3.0-only
import { TradeReview, useTradeRows } from '../../src/shell/trade-review/TradeReview'
import type { BoardBook } from './book'

export { LastExit } from '../../src/shell/trade-review/TradeReview'

const journeyAccount = (book: BoardBook) => book.accounts.find((item) => item.name === 'SIM-A')

export function useJourneyRows(book: BoardBook) {
  return useTradeRows(book.ledger, journeyAccount(book)?.id ?? null)
}

type ReviewProps = { book: BoardBook; rows: ReturnType<typeof useJourneyRows>; trip?: string; onReturn: () => void }

export function JourneyReview({ book, rows, trip, onReturn }: ReviewProps) {
  const name = journeyAccount(book)?.name
  const accountName = name && rows.length ? name + ' · 本次会话' : name ?? null
  return <TradeReview ledger={book.ledger} rows={rows} accountName={accountName} trip={trip} onReturn={onReturn} />
}
