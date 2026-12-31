// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, pnlCurrency, ZERO } from '@katanaview/ledger'
import { engineFresh, type EngineView } from '@katanaview/market/wire/engine'
import { engineTerms, symbolRef, type EngineDirectory } from '../../kit/engine-symbol'
import { engineKey } from './selection'
import type { StrategyInstance, StrategyView } from './types'

type Source = Pick<
  StrategyInstance,
  | 'id'
  | 'engine'
  | 'account'
  | 'ledgerAccountId'
  | 'positions'
  | 'positionSizes'
  | 'rawQuantitySymbols'
  | 'quantityUnits'
  | 'costSpecs'
  | 'instrumentTerms'
>

const valid = (value: string | null) => (parseDec(value) ? value : null)

// 只认实例快照声明的持仓。委托顺序、最后一笔成交、账户净仓都不能用于拆分共享账户。
export function strategyPositionRows(instances: readonly Source[], directory?: EngineDirectory) {
  const legs = instances.flatMap((instance) =>
    instance.positions.flatMap((position, index) => {
      if (
        position.strategyId !== instance.id ||
        position.positionSide === 'FLAT' ||
        parseDec(position.quantity)?.isZero()
      )
        return []
      const account = instance.ledgerAccountId || instance.account
      const instrument = symbolRef(position.instrumentId)
      return [
        {
          instance,
          position,
          index,
          group: JSON.stringify([instance.engine, account, instrument]),
          symbol: JSON.stringify([instance.engine, instrument]),
        },
      ]
    }),
  )
  // 旧协议不带 priceTs，浮盈是整个品种的合计。共享品种不能复制到多条腿。
  const counts = new Map<string, number>()
  for (const leg of legs) counts.set(leg.symbol, (counts.get(leg.symbol) ?? 0) + 1)
  return legs
    .sort((left, right) => left.group.localeCompare(right.group))
    .map(({ instance, position, index, group, symbol }) => {
      const { instrumentId: instrument, positionSide: side, priceTs } = position
      const key = symbolRef(instrument)
      const terms = instance.instrumentTerms?.has(key)
        ? instance.instrumentTerms.get(key)
        : engineTerms(instrument, directory)
      const spec = instance.costSpecs?.get(key)
      const quote = terms?.quote ?? spec?.quote ?? null
      // 反向合约的价格以报价币表示，盈亏以基础币结算。没有基础币时不要用报价币补。
      const currency = spec?.kind === 'inverse' ? terms?.base || null : terms ? pnlCurrency(terms) : quote
      const quantity = valid(position.quantity)
      const size = quantity !== null ? instance.positionSizes?.get(key + '|' + side) : undefined
      const raw = instance.rawQuantitySymbols?.includes(key)
      const unit = raw ? null : instance.quantityUnits?.get(key) || (terms?.kind === 'spot' ? terms.base : null)
      const aggregateOnly = priceTs === undefined && position.unrealizedPnl !== null && (counts.get(symbol) ?? 0) > 1
      return {
        key: JSON.stringify([group, instance.id, side, position.tsOpened, index]),
        engine: instance.engine,
        account: instance.account || instance.ledgerAccountId || null,
        ledgerAccountId: instance.ledgerAccountId,
        strategy: instance.id,
        instrument,
        side,
        size,
        quantity,
        unit,
        shares: !raw && terms?.kind === 'stock',
        quote,
        currency,
        cost: valid(position.avgPxOpen),
        unrealized: aggregateOnly ? null : valid(position.unrealizedPnl),
        realized: valid(position.realizedPnl),
        aggregateOnly,
        priceTs,
      }
    })
}

export function currentPositionAccount(view: EngineView | null, now: number): StrategyView['positionAccount'] {
  if (!view?.snapshot || view.protocolMismatch || !engineFresh(view, now)) return
  return {
    engine: engineKey(view),
    env: ['okx-live', 'gateway'].includes(view.snapshot.engine.exec) ? 'live' : 'demo',
    account: view.snapshot.account,
  }
}

type PositionRow = ReturnType<typeof strategyPositionRows>[number]
type PnlRows = NonNullable<StrategyView['positionAccount']>['account']['pnl']
type PnlIssue =
  | 'account'
  | 'duplicate'
  | 'total'
  | 'unattributed'
  | 'currency'
  | 'positions'
  | 'aggregate'
  | 'price'
  | 'time'
  | 'mixed'

function reported(rows: PnlRows, currency: string) {
  const [row, more] = rows?.filter((item) => item.currency === currency) ?? []
  return {
    value: row && !more ? valid(row.unrealized) : null,
    priceTs: row && !more ? row.priceTs : null,
    missing: !row,
    duplicate: !!more,
  }
}

// 引擎合计的 priceTs 是组内最旧价。逐腿核对时刻，不以同一帧替代同一估值时刻。
function assignedPnl(legs: readonly PositionRow[]) {
  const priceTs = legs[0]?.priceTs
  if (!legs.length) return { issue: 'positions' } as const
  if (legs.some((leg) => leg.aggregateOnly)) return { issue: 'aggregate' } as const
  if (legs.some((leg) => leg.unrealized === null)) return { issue: 'price' } as const
  if (priceTs == null || legs.some((leg) => !Number.isSafeInteger(leg.priceTs))) return { issue: 'time' } as const
  if (legs.some((leg) => leg.priceTs !== priceTs)) return { issue: 'mixed' } as const
  const sum = legs.reduce((value, leg) => value.plus(leg.unrealized!), ZERO)
  return { issue: null, value: canon(sum), priceTs } as const
}

export function reconcilePositionPnl(scope: StrategyView['positionAccount'], rows: readonly PositionRow[]) {
  if (!scope) return []
  const { accountId, pnl, unattributed } = scope.account
  const same = rows.filter((row) => row.engine === scope.engine && !!accountId && row.account === accountId)
  const ambiguous = new Set(same.flatMap((row) => (row.ledgerAccountId ? [row.ledgerAccountId] : []))).size > 1
  const unknown = same.some((row) => !row.currency)
  const currencies = new Set([
    ...(pnl ?? []).map((row) => row.currency),
    ...(unattributed ?? []).map((row) => row.currency),
    ...same.flatMap((row) => (row.currency ? [row.currency] : [])),
  ])
  return [...currencies].map((currency) => {
    const total = reported(pnl, currency)
    const manual = reported(unattributed, currency)
    const owned = assignedPnl(ambiguous ? [] : same.filter((row) => row.currency === currency))
    const assigned = owned.issue ? null : owned.value
    const issue = ((): PnlIssue | null => {
      if (!accountId || ambiguous) return 'account'
      if (total.duplicate || manual.duplicate) return 'duplicate'
      if (total.missing) return 'total'
      if (manual.missing) return 'unattributed'
      if (total.value === null || manual.value === null) return 'price'
      if (unknown) return 'currency'
      if (owned.issue) return owned.issue
      if (!Number.isSafeInteger(total.priceTs) || !Number.isSafeInteger(manual.priceTs)) return 'time'
      if (total.priceTs !== owned.priceTs || total.priceTs !== manual.priceTs) return 'mixed'
      return null
    })()
    return {
      currency,
      account: total.value,
      priceTs: total.priceTs,
      assigned,
      assignedTs: owned.issue ? null : owned.priceTs,
      unattributed: manual.value,
      unattributedTs: manual.priceTs,
      difference:
        !issue && total.value !== null && assigned !== null && manual.value !== null
          ? canon(dec(total.value).minus(assigned).minus(manual.value))
          : null,
      issue,
    }
  })
}
