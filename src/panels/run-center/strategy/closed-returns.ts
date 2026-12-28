// SPDX-License-Identifier: AGPL-3.0-only
import { statTripOf, sumMoney, tripResultOf, ZERO, type Trip } from '@katanaview/ledger'

// 上游 instanceTrips 已核过每笔成交的实例与账户。这里按完整开平仓计，订单筛选不能把开仓费或平仓费裁掉。
// ARD 07 C06：直接沿用交易日志的净额，其他币种不折算，也不再扣滑点。
export function closedReturns(trips: readonly Trip[]) {
  const rows = trips.flatMap((trip) => {
    const stat = statTripOf(trip)
    if (stat.missingOpen || stat.fromOpening || !stat.pnlCurrency) return []
    const result = tripResultOf(stat)
    return result ? [{ ...result, trip }] : []
  })
  rows.sort((a, b) => b.closeTime - a.closeTime)
  const grouped = new Map<string, typeof rows>()
  for (const row of rows) {
    const currency = row.trip.pnlCurrency
    const group = grouped.get(currency)
    if (group) group.push(row)
    else grouped.set(currency, [row])
  }
  return [...grouped].map(([currency, trades]) => {
    const gross = trades.reduce((sum, row) => sum.plus(row.gross), ZERO)
    const fees = trades.reduce((sum, row) => sum.plus(row.fee), ZERO)
    const net = trades.reduce((sum, row) => sum.plus(row.net), ZERO)
    const otherFees = sumMoney(trades.flatMap(({ trip }) => trip.fees.filter((fee) => fee.currency !== currency)))
    return { currency, trades, gross, fees, net, otherFees }
  })
}
