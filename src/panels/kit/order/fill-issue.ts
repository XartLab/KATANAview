// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestResult } from '../../../connections/sources/research'

export function fillIssue({ skipped, fills }: Pick<BacktestResult, 'skipped' | 'fills'>) {
  let cash = 0
  for (const order of skipped) if (order.reason === 'no-cash') cash++
  if (cash) return { kind: 'cash', count: cash } as const
  if (fills.length) return null
  const reason = skipped[0]?.reason
  if (!reason || reason === 'no-cash') return { kind: 'empty' } as const
  return { kind: reason, count: skipped.filter((order) => order.reason === reason).length } as const
}
