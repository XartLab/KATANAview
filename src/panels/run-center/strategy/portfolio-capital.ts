// SPDX-License-Identifier: AGPL-3.0-only
import { dec, parseDec, ZERO, type Account, type BookLeaf, type Dec, type InstrumentSpec } from '@katanaview/ledger'
import { accountRefOf, buildAccountOwners } from '../../../connections/connect/account-names'
import type { Connection } from '../../../connections/connect/connection'
import type { ServerConnection } from '../../../connections/connect/connection-vault'
import { leafValue } from '../../ledger-tables/book-overview'
import { reconcilePositionPnl, strategyPositionRows } from './strategy-positions'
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

function engineFrame(account: Account, scope: StrategyView['positionAccount']) {
  if (!scope?.env || account.external?.provider !== 'engine' || !scope.account.accountId || account.archivedAt !== null)
    return
  if (account.source !== (scope.env === 'live' ? 'live' : 'sim')) return
  if (account.external.ref !== accountRefOf('engine', scope.account.accountId, scope.env)) return
  return scope
}
export function engineWallet(account: Account, scope: StrategyView['positionAccount']) {
  return engineFrame(account, scope)?.account.balances
}

export function enginePnlRollup(
  account: Account,
  scope: StrategyView['positionAccount'],
  instances: Parameters<typeof strategyPositionRows>[0],
  directory?: Parameters<typeof strategyPositionRows>[1],
): ReturnType<typeof ledgerPnlRollup> {
  const frame = engineFrame(account, scope)
  if (!frame) return []
  const same = instances.filter(
    (i) => i.engine === frame.engine && i.account === frame.account.accountId && i.ledgerAccountId === account.id,
  )
  return reconcilePositionPnl(frame, strategyPositionRows(same, directory)).map((row) => ({
    currency: row.currency,
    account: parseDec(row.account),
    assigned: parseDec(row.assigned),
    other: parseDec(row.unattributed),
    difference: parseDec(row.difference),
    held: null,
    gap: null,
  }))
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

type ReserveInput = Pick<
  import('@katanaview/market/wire/trading').AccountMarginView,
  | 'balance'
  | 'marginFunds'
  | 'crossMargin'
  | 'isolatedMargin'
  | 'reserved'
  | 'available'
  | 'fundsKnown'
  | 'missingPrice'
  | 'priceStoppedAt'
>

// 已占用金额直接核对与账户条相同的保证金分项。可用调整包含全仓浮亏等，不能用挂单名义金额代替冻结额。
export function fundingBreakdown(input: ReserveInput) {
  const balance = parseDec(input.balance),
    wallet = parseDec(input.marginFunds)
  const cross = parseDec(input.crossMargin),
    isolated = parseDec(input.isolatedMargin)
  const reserved = parseDec(input.reserved),
    available = parseDec(input.available)
  const ready = input.fundsKnown && input.priceStoppedAt === null && !input.missingPrice.length
  const spot = ready && balance && wallet ? balance.minus(wallet) : null
  const used = ready && cross && isolated && reserved ? cross.plus(isolated).plus(reserved) : null
  const adjustment = wallet && used && available ? available.minus(wallet).plus(used) : null
  return { ready, spot, used, adjustment }
}

type OpenOrder = Pick<import('@katanaview/ledger').Order, 'qty' | 'filledQty' | 'price' | 'type'>
export function remainingOrder(order: OpenOrder, spec?: Pick<InstrumentSpec, 'quote' | 'kind' | 'contractSize'>) {
  const size = parseDec(order.qty),
    filled = parseDec(order.filledQty)
  const remaining = size?.gt(0) && filled?.gte(0) && filled.lte(size) ? size.minus(filled) : null
  const multiplier = parseDec(spec?.contractSize)
  const price = order.type === 'limit' || order.type === 'stop_limit' ? parseDec(order.price) : null
  const nominal =
    spec?.quote && remaining && multiplier?.gt(0)
      ? spec.kind === 'inverse'
        ? remaining.times(multiplier)
        : price?.gt(0)
          ? remaining.times(multiplier).times(price)
          : null
      : null
  return { remaining, nominal, currency: spec?.quote || null }
}

export function walletDifference(line: { total: string; free: string; locked: string }) {
  const total = parseDec(line.total),
    free = parseDec(line.free),
    locked = parseDec(line.locked)
  return total && free && locked ? total.minus(free).minus(locked) : null
}
