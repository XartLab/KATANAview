// SPDX-License-Identifier: AGPL-3.0-only
import { dec, parseDec, ZERO, type Account, type BookLeaf, type Dec, type InstrumentSpec } from '@katanaview/ledger'
import { accountRefOf, buildAccountOwners } from '../../../connections/connect/account-names'
import type { Connection } from '../../../connections/connect/connection'
import type { ServerConnection } from '../../../connections/connect/connection-vault'
import { leafValue } from '../../ledger-tables/book-overview'
import type { StrategyView } from './types'

// 同名或重连不能互借权限。使用账户表同一套 provider + uid + env 映射，并且只读该连接自己的能力。
export function connectionFor(
  account: Account,
  connections: readonly Pick<Connection, 'id' | 'provider' | 'env'>[],
  rows: readonly ServerConnection[],
) {
  const identity = account.external
  if (!identity || account.archivedAt !== null) return
  const owner = buildAccountOwners(connections, rows).get(identity.ref)
  if (!owner || account.source !== (owner.env === 'live' ? 'live' : 'sim')) return
  const connection = connections.find((c) => c.id === owner.connection)
  const server = rows.find((r) => r.id === owner.connection)
  if (connection?.provider === identity.provider && server) return { connection, server, owner }
}

export function engineWallet(account: Account, scope: StrategyView['positionAccount']) {
  if (!scope?.env || account.external?.provider !== 'engine' || !scope.account.accountId || account.archivedAt !== null)
    return
  if (account.source !== (scope.env === 'live' ? 'live' : 'sim')) return
  if (account.external.ref !== accountRefOf('engine', scope.account.accountId, scope.env)) return
  return scope.account.balances
}

export function reportedPermissions(
  match: ReturnType<typeof connectionFor>,
  config: { uid: string; demo: boolean; permissions: readonly string[] } | null,
  live: boolean,
) {
  if (
    !live ||
    !config ||
    !match?.server.active ||
    !match.server.connected ||
    config.uid !== match.owner.uid ||
    config.demo !== (match.owner.env === 'demo')
  )
    return null
  return config.permissions.length ? [...new Set(config.permissions)] : null
}

// 仓位限额按同一账户、策略、计价币的持仓名义价值核对。拆分失败、缺价或币种不符时不报百分比。
export function allocatedNotional(
  leaves: readonly BookLeaf[],
  specs: ReadonlyMap<string, InstrumentSpec>,
  currency: string,
  limit?: string | null,
) {
  const cap = parseDec(limit ?? null)
  let gross = ZERO
  for (const leaf of leaves) {
    const amount = leafValue(leaf, specs.get(leaf.instrument))
    if (
      !amount ||
      amount.currency !== currency ||
      leaf.stoppedAt !== null ||
      leaf.account.stale ||
      leaf.account.mismatch.has(leaf.instrument)
    )
      return null
    gross = gross.plus(dec(amount.amount).abs())
  }
  return { gross, usage: cap?.gt(0) ? gross.div(cap).toNumber() : null }
}

// 持仓簿和保证金必须指向同一组持仓及标记价。共享头寸先按未平批次分，再分币种核对，不重复计入账户已报浮盈。
type Mark = {
  instrument: string
  currency: string
  qty: string
  avgPrice: string | null
  mark: string | null
  openPnl: string | null
  stoppedAt: number | null
}
type Holding = {
  ref: string
  qty: string
  avgPrice: string | null
  mark: string | null
  priceStoppedAt: number | null
  unrealized: { amount: string; currency: string } | null
}
type Margin = {
  currency: string
  unrealized: string | null
  priceStoppedAt: number | null
  holdings: readonly Holding[]
}
export function ledgerPnlRollup(
  leaves: readonly Mark[],
  parts: readonly { leaf: Mark; assigned: boolean }[],
  margin?: Margin | null,
) {
  const matched =
    margin &&
    margin.priceStoppedAt === null &&
    margin.holdings.length === leaves.length &&
    new Set(leaves.map((l) => l.instrument)).size === leaves.length &&
    leaves.every((l) =>
      margin.holdings.some(
        (h) =>
          h.ref === l.instrument &&
          h.qty === l.qty &&
          h.avgPrice === l.avgPrice &&
          h.mark === l.mark &&
          h.unrealized?.currency === l.currency &&
          h.priceStoppedAt === null &&
          l.stoppedAt === null,
      ),
    )
  const currencies = new Set([...leaves.map((l) => l.currency), ...(margin ? [margin.currency] : [])])
  const sum = (rows: readonly Mark[]) =>
    rows.reduce<Dec | null>(
      (net, l) => (net && parseDec(l.openPnl) && l.stoppedAt === null ? net.plus(l.openPnl!) : null),
      ZERO,
    )
  return [...currencies].map((currency) => {
    const account = margin?.currency === currency ? parseDec(margin.unrealized) : null
    const items = leaves.filter((l) => l.currency === currency)
    const split = parts.filter((p) => p.leaf.currency === currency)
    const held = currency && items.length ? sum(items) : null
    const assigned = held ? sum(split.filter((p) => p.assigned).map((p) => p.leaf)) : null
    const other = held ? sum(split.filter((p) => !p.assigned).map((p) => p.leaf)) : null
    const difference =
      matched && currencies.size === 1 && account && assigned && other ? account.minus(assigned).minus(other) : null
    const gap = held && assigned && other ? held.minus(assigned).minus(other) : null
    return { currency, account, held, assigned, other, difference, gap }
  })
}
