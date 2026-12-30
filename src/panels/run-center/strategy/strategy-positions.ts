// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, pnlCurrency } from '@katanaview/ledger'
import { engineTerms, type EngineDirectory } from '../../kit/engine-symbol'
import type { StrategyInstance } from './types'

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
      const instrument = position.instrumentId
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
      const terms = engineTerms(instrument, directory)
      const spec = instance.costSpecs?.get(instrument)
      const quote = terms?.quote ?? spec?.quote ?? null
      // 反向合约的价格以报价币表示，盈亏以基础币结算。没有基础币时不要用报价币补。
      const currency =
        spec?.kind === 'inverse'
          ? directory?.get(instrument)?.base || terms?.base || null
          : terms
            ? pnlCurrency(terms)
            : quote
      const quantity = valid(position.quantity)
      const size = quantity !== null ? instance.positionSizes?.get(instrument + '|' + side) : undefined
      const raw = instance.rawQuantitySymbols?.includes(instrument)
      const unit = raw ? null : instance.quantityUnits?.get(instrument) || (terms?.kind === 'spot' ? terms.base : null)
      const aggregateOnly = priceTs === undefined && position.unrealizedPnl !== null && (counts.get(symbol) ?? 0) > 1
      return {
        key: JSON.stringify([group, instance.id, side, position.tsOpened, index]),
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
