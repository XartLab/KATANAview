// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec } from '@katanaview/ledger'
import { feeGap, type CostSection, type PricedFill } from './execution-cost'
import { executionTotals } from './execution-insight'
import { latencyDistribution } from './execution-latency'
import { venueOf, venueQuality, type ExecutionRow } from './execution-monitor'
import { byKey } from './market-breakdown'

type Scope = Pick<CostSection, 'basis' | 'currency'>

function responseTimes(samples: readonly number[]) {
  const sorted = [...samples].sort((a, b) => a - b)
  const n = sorted.length
  return {
    count: n,
    median: n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : null,
    p95: sorted[Math.ceil(n * 0.95) - 1] ?? null,
    max: sorted.at(-1) ?? null,
  }
}

// 订单、成交和回报各有自己的分母。未成交的订单不能因为缺一笔可计价成交就从成交率里消失。
export function venueComparison(
  orders: readonly ExecutionRow[],
  prices: readonly PricedFill[],
  section: Scope | undefined,
) {
  const leaves = orders.filter((row) => !row.children.length)
  const groups = new Map(byKey(leaves, (row) => row.venue))
  const quality = new Map(venueQuality(leaves).map((row) => [row.venue, row]))
  const times = (event: 'ack' | 'reject') =>
    new Map(latencyDistribution(leaves, [], event).map(({ id, samples }) => [id, responseTimes(samples)]))
  const ack = times('ack')
  const reject = times('reject')
  const comparable = prices.filter(
    (row) => section?.currency && row.currency === section.currency && row.basis === section.basis,
  )
  const deals = new Map(byKey(comparable, (row) => venueOf(row.fill.instrument)))
  return [...new Set([...groups.keys(), ...deals.keys()])].map((venue) => {
    const q = quality.get(venue)
    const valid = (groups.get(venue) ?? []).filter((row) => row.filled !== null)
    const withFill = valid.filter((row) => dec(row.filled!).gt(0)).length
    const complete = valid.filter((row) => row.remaining === '0').length
    const fills = deals.get(venue) ?? []
    const stats = fills.length ? executionTotals(fills) : null
    const volume = stats?.volume
    const measured = section?.basis !== 'none' && fills.every((row) => dec(row.notional).gt(0)) ? stats : null
    const fee = stats?.feesComplete ? stats.fee : null
    const confirmation = ack.get(venue)
    const refusal = reject.get(venue)
    return {
      venue,
      orders: q?.orders ?? 0,
      eligible: valid.length,
      withFill,
      fillRate: valid.length ? (100 * withFill) / valid.length : null,
      fullRate: valid.length ? (100 * complete) / valid.length : null,
      cancelRate: q?.cancelRate ?? null,
      rejectRate: q?.rejectRate ?? null,
      open: q?.open ?? 0,
      filled: q?.filled ?? 0,
      canceled: q?.canceled ?? 0,
      rejected: q?.rejected ?? 0,
      ackCount: confirmation?.count ?? 0,
      p95: confirmation?.p95 ?? null,
      median: confirmation?.median ?? null,
      max: confirmation?.max ?? null,
      rejectSamples: refusal?.count ?? 0,
      rejectP95: refusal?.p95 ?? null,
      fills: fills.length,
      gaps: fills.filter(feeGap).length,
      amount: volume == null ? null : canon(volume),
      bps: measured?.bps ?? null,
      fee,
      feeBps: section?.basis === 'none' && stats?.feesComplete ? stats.costBps : null,
      cost: measured?.feesComplete ? measured.cost : null,
      costBps: measured?.feesComplete ? measured.costBps : null,
    }
  })
}
