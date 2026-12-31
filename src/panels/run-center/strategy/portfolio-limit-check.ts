// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, ZERO, type Account, type Dec } from '@katanaview/ledger'
import type { AccountRiskView } from '../../../execution/risk'
import { symbolRef } from '../../kit/engine-symbol'
import { isAshareRef } from '../../kit/symbol/symbol-identity'
import { engineWallet, walletDifference } from './portfolio-capital'
import type { StrategyInstance, StrategyView } from './types'

// 本地只比较以原币表达的增量。临界值与越线分开，是否拦单始终由网关和引擎判断。
export function projectLimit(current: string | null, increase: string, limit: string | null | undefined) {
  const value = parseDec(current),
    delta = parseDec(increase),
    cap = parseDec(limit ?? null)
  if (!value?.gte(0) || !delta?.gte(0) || !cap?.gt(0)) return null
  const after = value.plus(delta)
  const remaining = cap.minus(after)
  const state = remaining.lt(0) ? 'over' : remaining.isZero() ? 'at' : 'under'
  return { value, cap, after, remaining, state } as const
}

type Access = Pick<StrategyInstance, 'ledgerAccountId' | 'symbols'>
export function instrumentScope<T extends Access>(
  account: Account,
  instances: readonly T[],
  ref: string,
  category: string | null,
) {
  const active = account.archivedAt === null && (account.source === 'sim' || account.source === 'paper')
  const linked = active ? instances.filter((i) => i.ledgerAccountId === account.id) : []
  const selected = linked.filter((i) => i.symbols.some((id) => symbolRef(id) === symbolRef(ref)))
  // 模拟账户只验证产品市场，实例只验证已声明的品种；没有密钥授权信息时不声称可下单。
  const paper = active && account.source === 'paper' ? account.paper?.market : undefined
  const paperMatch =
    !paper || !category
      ? null
      : paper === 'ashare'
        ? isAshareRef(ref) && category === 'stocks'
        : !isAshareRef(ref) && category === 'crypto'
  return { paper, paperMatch, selected, linked }
}

type Change = { currency: string | null; notional: string; loss: string }

export function accountProjections(account: Account, risk: AccountRiskView | undefined, change: Change) {
  if (
    (account.source !== 'paper' && account.source !== 'sim') ||
    account.archivedAt !== null ||
    !risk ||
    risk.accountId !== account.id ||
    account.venue?.link === 'disconnected' ||
    risk.status !== 'ok'
  )
    return []
  return risk.limits.flatMap((limit) => {
    if (limit.accountId !== account.id || (limit.kind !== 'grossExposure' && limit.kind !== 'dailyLoss')) return []
    const status = risk.evaluation.statuses.find(
      (s) => s.limit.accountId === account.id && s.limit.kind === limit.kind && s.limit.value === limit.value,
    )
    const daily = limit.kind === 'dailyLoss'
    const today = risk.evaluation.today
    const matching = account.currency === change.currency && !risk.evaluation.incomplete && status?.applicable
    // 亏损先消耗当日盈利，不能直接加到已截断为零的亏损读数上。
    const pnl = parseDec(today.pnl),
      loss = parseDec(change.loss)
    const delta = daily
      ? pnl && loss?.gte(0) && !today.missingPrices && !today.otherCurrency
        ? loss.minus(pnl.gt(0) ? pnl : 0)
        : null
      : parseDec(change.notional)
    const result =
      matching && status && delta
        ? projectLimit(status.current, daily && delta.lt(0) ? '0' : delta.toFixed(), limit.value)
        : null
    return [{ limit, result, enforced: risk.enforced }]
  })
}

type ScenarioInstance = Pick<StrategyInstance, 'drawdownLine' | 'drawdownGap' | 'limits'>
export function instanceProjections(
  instance: ScenarioInstance,
  change: Change,
  quote: string | null,
  gross: Dec | null,
) {
  const { drawdownLine: line, drawdownGap: gap, limits } = instance
  const matches = !!quote && quote === change.currency
  return {
    order: matches ? projectLimit('0', change.notional, limits?.maxNotional) : null,
    position: matches && gross ? projectLimit(gross.toFixed(), change.notional, limits?.maxPositionNotional) : null,
    drawdown:
      line?.currency && line.currency === change.currency && gap?.usedPct != null
        ? projectLimit(line.used, change.loss, line.stop)
        : null,
  }
}

// 只在账户、品种、方向与数量全部相符时，才把台账估值带入实例仓位限额。
// 反向腿单列，避免同一合约的多空互抵后误报空仓。
export function sameStrategyPositions(
  owned: readonly { instrument: string; qty: string }[],
  positions: readonly { instrumentId: string; positionSide: string; quantity: string }[],
  raw: readonly string[] = [],
) {
  const quantities = new Map<string, Dec>()
  const key = (id: string, side: string) => JSON.stringify([symbolRef(id), side])
  for (const row of owned) {
    const qty = parseDec(row.qty)
    if (!qty || qty.isZero()) return false
    const id = key(row.instrument, qty.gt(0) ? 'LONG' : 'SHORT')
    quantities.set(id, (quantities.get(id) ?? ZERO).plus(qty.abs()))
  }
  for (const row of positions) {
    const qty = parseDec(row.quantity)
    if (!qty) return false
    if (qty.isZero()) continue
    if (
      raw.some((id) => symbolRef(id) === symbolRef(row.instrumentId)) ||
      !['LONG', 'SHORT'].includes(row.positionSide)
    )
      return false
    const id = key(row.instrumentId, row.positionSide)
    quantities.set(id, (quantities.get(id) ?? ZERO).minus(qty.abs()))
  }
  return [...quantities.values()].every((n) => n.isZero())
}

type CashMargin = Pick<
  import('@katanaview/market/wire/trading').AccountMarginView,
  'accountId' | 'currency' | 'fundsKnown' | 'spotAvailable' | 'reserved' | 'reached' | 'missingPrice' | 'priceStoppedAt'
>
type CashBalance = { available: Dec; frozen: Dec | null }
export type TransferSource = { account: Account; currency: string; balance: CashBalance | null }
const simulated = (a: Account) => a.archivedAt === null && (a.source === 'sim' || a.source === 'paper')

// 与账户连接的 provider:uid:env 绑定，不能把同名实盘、已断线或身份缺失的通道纳入场景。
function mapped(account: Account) {
  if (!simulated(account) || !account.id || account.venue?.link === 'disconnected' || account.venue?.mismatch.length)
    return false
  if (account.source === 'paper') return !!account.paper && !account.external
  const identity = account.external
  if (
    !identity?.provider ||
    !identity.ref.startsWith(identity.provider + ':') ||
    !identity.ref.endsWith(':demo') ||
    identity.ref.length <= identity.provider.length + 6
  )
    return false
  return identity.provider === 'engine' || account.venue?.link === 'connected'
}
export function transferCandidates(sources: readonly TransferSource[]) {
  const counts = new Map<string, number>()
  const key = (s: TransferSource) => JSON.stringify([s.account.external?.ref ?? s.account.id, s.currency])
  for (const s of sources) if (mapped(s.account)) counts.set(key(s), (counts.get(key(s)) ?? 0) + 1)
  return sources.filter((s) => mapped(s.account) && s.balance && s.currency && counts.get(key(s)) === 1)
}

// 只读已扣除冻结的原币可用，不能从总权益、初始资金、保证金杠杆或折算合计倒推。
export function transferSources(
  accounts: readonly Account[],
  margins: ReadonlyMap<string, CashMargin | null | undefined>,
  frame: StrategyView['positionAccount'],
): TransferSource[] {
  return accounts.filter(simulated).flatMap((account) => {
    const { venue } = account
    const wallet = engineWallet(account, frame)
    const lines = venue?.balances?.items
    const units = new Set([
      account.currency,
      ...(wallet?.map((r) => r.currency) ?? []),
      ...(lines?.map((r) => r.ccy) ?? []),
    ])
    return [...units].filter(Boolean).map((currency) => {
      const entry = (free: unknown, frozen: unknown) => {
        const available = parseDec(free),
          locked = parseDec(frozen)
        if (!available?.gte(0) || (frozen != null && !locked?.gte(0))) return null
        return { available, frozen: locked }
      }
      const read = () => {
        if (!mapped(account)) return null
        if (account.source === 'paper') {
          const m = margins.get(account.id)
          return m?.accountId === account.id &&
            m.currency === currency &&
            currency === account.currency &&
            m.fundsKnown &&
            !m.reached &&
            !m.missingPrice.length &&
            m.priceStoppedAt === null
            ? entry(m.spotAvailable, m.reserved)
            : null
        }
        if (account.external?.provider === 'engine') {
          const matches = wallet?.filter((w) => w.currency === currency)
          return matches?.length === 1 && walletDifference(matches[0])?.isZero()
            ? entry(matches[0].free, matches[0].locked)
            : null
        }
        const matches = lines?.filter((w) => w.ccy === currency)
        return venue?.link === 'connected' && matches?.length === 1
          ? entry(matches[0].available, matches[0].frozen)
          : null
      }
      return { account, currency, balance: read() }
    })
  })
}

export function scenarioCash(source: TransferSource, risk?: AccountRiskView) {
  if (!source.balance || !simulated(source.account)) return null
  const free = source.balance.available
  if (!risk) return free
  if (risk.accountId !== source.account.id || risk.status !== 'ok' || risk.lock) return null
  const [gross] = accountProjections(source.account, risk, {
    currency: source.currency,
    notional: '0',
    loss: '0',
  }).filter((r) => r.limit.kind === 'grossExposure' && r.enforced && r.limit.action === 'reduceOnly')
  if (!gross) return free
  const left = gross.result?.remaining
  return !left ? null : left.lt(0) ? ZERO : left.lt(free) ? left : free
}

export function transferPreview(
  from: TransferSource,
  to: TransferSource,
  value: string,
  risks: ReadonlyMap<string, AccountRiskView>,
) {
  const amount = parseDec(value)
  if (
    !mapped(from.account) ||
    !mapped(to.account) ||
    from.account.id === to.account.id ||
    !from.currency ||
    from.currency !== to.currency ||
    (from.account.external &&
      from.account.external.ref === to.account.external?.ref &&
      from.account.external.provider === to.account.external?.provider)
  )
    return { reason: 'scope' } as const
  const a = from.balance,
    b = to.balance
  if (!a || !b) return { reason: 'unreported' } as const
  if (!amount?.gt(0)) return { reason: 'amount' } as const
  if (amount.gt(a.available)) return { reason: 'short' } as const
  // 在途款只在转出端冻结。到账后释放该笔冻结，转入端才增加可用。各阶段都以同一快照为起点。
  const steps = (['before', 'pending', 'settled'] as const).flatMap((phase) => {
    const send = {
      available: phase === 'before' ? a.available : a.available.minus(amount),
      frozen: phase === 'pending' ? (a.frozen?.plus(amount) ?? null) : a.frozen,
    }
    const receive = { available: phase === 'settled' ? b.available.plus(amount) : b.available, frozen: b.frozen }
    return [
      { ...from, balance: send },
      { ...to, balance: receive },
    ].map((row) => ({ ...row, phase, capacity: scenarioCash(row, risks.get(row.account.id)) }))
  })
  return { reason: null, steps } as const
}

export function routeEligibility(
  source: TransferSource | undefined,
  match: boolean | null,
  connected: boolean,
  risk: AccountRiskView | undefined,
  notional: string,
) {
  if (!connected) return 'gate'
  if (match !== true) return match === false ? 'outside' : 'unknown'
  if (!source || !mapped(source.account) || !source.balance) return 'funds'
  if (!risk || risk.accountId !== source.account.id || risk.status !== 'ok' || risk.lock || risk.evaluation.incomplete)
    return 'risk'
  const value = parseDec(notional)
  if (!value?.gt(0)) return 'amount'
  const cap = scenarioCash(source, risk)
  if (cap === null) return 'risk'
  if (value.gt(cap)) return value.gt(source.balance.available) ? 'short' : 'limit'
  return 'candidate'
}

type Projection = ReturnType<typeof projectLimit>
export type StrategyChecks = {
  order: Projection
  position: Projection
  drawdown: Projection
  limits: ScenarioInstance['limits']
}

// 调拨只改变现金可覆盖量。原单金额、日亏和回撤均沿用同一次试算，不能把入金抵作盈利或减少已用风险。
export function transferTrial(
  source: TransferSource,
  change: Change,
  context: { match: boolean | null; gate: boolean; risk?: AccountRiskView; checks: readonly StrategyChecks[] },
) {
  if (!mapped(source.account) || !source.balance || !change.currency || source.currency !== change.currency) return null
  const { risk, checks } = context
  const cash = scenarioCash(source, risk)
  const notional = parseDec(change.notional)
  const gap = notional?.gte(0) && cash ? (notional.gt(cash) ? notional.minus(cash) : ZERO) : null
  const reported = checks.flatMap(({ drawdown }) => (drawdown ? [drawdown.remaining] : []))
  const drawdown =
    reported.length && checks.every((s) => !s.limits?.drawdownStop || s.drawdown)
      ? reported.reduce((a, b) => (a.lt(b) ? a : b))
      : null
  const route = routeEligibility(source, context.match, context.gate, risk, change.notional)
  const status = () => {
    if (route !== 'candidate') return route
    if (!risk?.enforced || !parseDec(change.loss)?.gte(0)) return 'risk'
    if (
      risk.evaluation.statuses.some(
        (s) => s.limit.accountId === source.account.id && s.limit.action !== 'notify' && s.level === 'breached',
      )
    )
      return 'risk'
    if (
      accountProjections(source.account, risk, change).some(
        (p) => p.limit.action !== 'notify' && p.limit.kind === 'dailyLoss' && p.result?.state !== 'under',
      )
    )
      return 'risk'
    for (const s of checks) {
      if (
        !s.limits ||
        (s.limits.maxNotional && !s.order) ||
        (s.limits.maxPositionNotional && !s.position) ||
        (s.limits.drawdownStop && !s.drawdown)
      )
        return 'risk'
      if (s.drawdown && s.drawdown.state !== 'under') return 'drawdown'
      if (s.order?.state === 'over' || s.position?.state === 'over') return 'strategy'
    }
    return route
  }
  return { cash, notional, gap, drawdown, route: status() } as const
}
