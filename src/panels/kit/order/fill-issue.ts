// SPDX-License-Identifier: AGPL-3.0-only
import type { BacktestResult } from '../../../connections/sources/research'

export function fillIssue({ skipped, fills }: Pick<BacktestResult, 'skipped' | 'fills'>) {
  const cash = skipped.filter((order) => order.reason === 'no-cash').length
  if (cash) return { kind: 'cash', count: cash } as const
  if (fills.length) return null
  const limit = skipped.filter((order) => order.reason === 'limit-up').length
  return limit ? ({ kind: 'limit', count: limit } as const) : ({ kind: 'empty' } as const)
}
