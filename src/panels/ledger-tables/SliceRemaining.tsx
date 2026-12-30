// SPDX-License-Identifier: AGPL-3.0-only
import { now } from '../../connections/clock'
import { currentReplay, replayTime } from '../../connections/sources/replay'
import { useNow } from '../../ui/use-now'
import { DASH, type OrderTableRow } from './ledger-view'

export function remainingText(row: OrderTableRow, wall = now()): string {
  const end = row.slice?.endsAt
  if (end === undefined || row.ended) return DASH
  const replay = row.accountSource === 'replay' ? currentReplay() : null
  if (row.accountSource === 'replay' && !replay) return DASH
  const seconds = Math.max(0, Math.ceil((end - (replay ? replayTime(replay, wall) : wall)) / 1000))
  const pair = (n: number) => String(n).padStart(2, '0')
  return `${pair(Math.floor(seconds / 3600))}:${pair(Math.floor(seconds / 60) % 60)}:${pair(seconds % 60)}`
}

export function SliceRemaining({ row }: { row: OrderTableRow }) {
  return remainingText(row, useNow(1000, now))
}
