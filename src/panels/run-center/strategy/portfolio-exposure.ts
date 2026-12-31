// SPDX-License-Identifier: AGPL-3.0-only
import {
  bookLeaves,
  dec,
  parseDec,
  ZERO,
  isNotional,
  pnlCurrency,
  unrealizedPnl,
  type BookInput,
  type BookLeaf,
  type InstrumentSpec,
  type Dec,
} from '@katanaview/ledger'
import { CATEGORIES, parseSymbolRef } from '@katanaview/market/catalog'
import { leafValue, scopeOf, type BookOverview, type BookScope, type UsdRates } from '../../ledger-tables/book-overview'
import { ownerKey, UNKNOWN_OWNER } from '../../ledger-tables/attribution'
import type { strategyLots } from '../../ledger-tables/strategy-lots'
import { byKey } from './market-breakdown'

export type ExposureBy = 'base' | 'market' | 'instrument' | 'assetClass' | 'currency' | 'strategy'

// 股票同代码不一定是同一标的；币的现货和不同场所的合约按台账登记的基础币合并。
export const baseOf = (leaf: BookLeaf, spec: InstrumentSpec | undefined) =>
  spec?.kind === 'stock' ? leaf.instrument : spec?.base || leaf.instrument

export const exposureCategory = (id: string | null) => CATEGORIES.find(([key]) => key !== 'all' && key === id)

// 仓位簿为保持账户短码会保留完整账户表。这里只取选中模式的在用账户和实际持仓，不把挂单或引擎重复报的仓位加进来。
export function exposureLeaves(input: BookInput, scope: BookScope) {
  const current = new Set(input.accounts.filter((a) => a.archivedAt === null && scopeOf(a) === scope).map((a) => a.id))
  return bookLeaves(input).filter((leaf) => leaf.held && current.has(leaf.account.id))
}

// 直接从每条腿算，不能取仓位簿头部已折成「其他」的横条，也不能先把同一账户的多空轧成净额。
export function portfolioExposure(
  leaves: readonly BookLeaf[],
  specs: ReadonlyMap<string, InstrumentSpec>,
  overview: BookOverview,
  by: ExposureBy,
  split?: ReturnType<typeof strategyLots>,
) {
  const rates = new Map(overview.rates.map(({ currency, rate }) => [currency, rate.usd]))
  // 分摊只改变分组。账户持仓数、汇率和明细跳转使用原仓位，虚拟批次不能当成另一个可交易仓位。
  const legs = leaves.flatMap((holding) => {
    const parts = by === 'strategy' && split ? split(holding) : [{ leaf: holding, owner: UNKNOWN_OWNER }]
    return parts.map(({ leaf, owner }) => {
      const spec = specs.get(leaf.instrument)
      const native = leafValue(leaf, spec)
      const market = parseSymbolRef(leaf.instrument).venue?.id ?? ''
      const base = baseOf(leaf, spec)
      const assetClass = exposureCategory(leaf.assetClass)?.[0] ?? 'unclassified'
      // 按折算前的计价币分组。反向合约用面值的计价币，缺行情时也不拿结算币或账户币替代。
      const sourceCurrency = native?.currency ?? (spec?.kind === 'inverse' ? spec.quote : leaf.currency)
      const name = {
        market,
        base,
        instrument: leaf.instrument,
        assetClass,
        currency: sourceCurrency,
        strategy: ownerKey(owner),
      }[by]
      const rate = overview.currency === 'USD' && sourceCurrency !== 'USD' ? rates.get(sourceCurrency) : undefined
      // 折不了的整组以原币列出，既不丢掉可核对的金额，也不进入主币合计。
      const apart = !!sourceCurrency && sourceCurrency !== overview.currency && !rate?.gt(0)
      const currency = apart ? sourceCurrency : overview.currency
      const value = !native?.currency ? null : rate?.gt(0) ? dec(native.amount).times(rate) : dec(native.amount)
      // 敞口按合约报价币，浮盈按结算币。反向合约不能把 BTC 浮盈当成 USD。
      const settled = parseDec(leaf.openPnl)
      const conversion = currency === 'USD' ? rates.get(leaf.currency) : undefined
      const floating =
        settled && leaf.currency
          ? leaf.currency === currency || settled.isZero()
            ? settled
            : conversion?.gt(0)
              ? settled.times(conversion)
              : null
          : null
      const problems = [
        !spec && 'spec',
        spec && !parseDec(spec.contractSize)?.gt(0) && 'unit',
        spec && !native && 'price',
        !sourceCurrency && 'currency',
        leaf.account.stale && 'link',
        leaf.account.mismatch.has(leaf.instrument) && 'mismatch',
        leaf.stoppedAt !== null && 'stale',
        apart && 'rate',
        by === 'strategy' && (owner.kind === 'unknown' || (owner.kind === 'strategy' && !owner.name)) && 'owner',
      ] as const
      const issues = problems.filter((item): item is Extract<typeof item, string> => !!item)
      return {
        issues,
        holding,
        leaf,
        owner,
        native,
        value,
        floating,
        apart,
        currency,
        name,
        market,
        assetClass,
        sourceCurrency,
      }
    })
  })
  // 同一原币的折价到达或失效时，保留当前展开的币种。其他维度仍按可加总的单位分开。
  const buckets = byKey(legs, (leg) => JSON.stringify([by, leg.name, by === 'currency' ? null : leg.currency]))
  const groups = buckets.map(([key, members]) => {
    const { name, currency, apart } = members[0]
    const priced = members.flatMap(({ value }) => (value === null ? [] : [value]))
    const long = priced.reduce((sum, v) => (v.gt(0) ? sum.plus(v) : sum), ZERO)
    const short = priced.reduce((sum, v) => (v.lt(0) ? sum.plus(v) : sum), ZERO)
    return {
      key,
      name,
      currency,
      apart,
      members,
      accounts: new Set(members.map(({ leaf }) => leaf.account.id)).size,
      missing: members.length - priced.length,
      floating: members.every((m) => m.floating !== null)
        ? members.reduce((sum, m) => sum.plus(m.floating!), ZERO)
        : null,
      totals: priced.length ? { long, short, net: long.plus(short), gross: long.minus(short) } : null,
    }
  })
  groups.sort((a, b) => {
    if (a.apart !== b.apart) return a.apart ? 1 : -1
    if (a.currency !== b.currency) return a.currency.localeCompare(b.currency)
    if (!a.totals || !b.totals) return a.totals ? -1 : b.totals ? 1 : 0
    return b.totals.gross.comparedTo(a.totals.gross) || a.name.localeCompare(b.name)
  })
  const included = new Set(legs.filter((leg) => !leg.apart && leg.value !== null).map((leg) => leg.holding)).size
  const { long, short, net } = overview
  return {
    groups,
    included,
    totals: included ? { long, short, net, gross: long.minus(short) } : null,
  }
}

export type StressBy = 'position' | 'account' | 'asset'
type StressLoss = { price: Dec; fx: Dec; loss: Dec }
type StressLeg = {
  leaf: BookLeaf
  asset: string
  rate: Dec | null
  target: Dec | null
  result: StressLoss | null
  issue: 'spec' | 'unit' | 'currency' | 'link' | 'stale' | 'mismatch' | 'price' | 'rate' | 'pnl' | null
}

function stressSum(legs: readonly StressLeg[]): StressLoss | null {
  if (!legs.length) return null
  let price = ZERO,
    fx = ZERO
  for (const leg of legs) {
    if (!leg.result) return null
    price = price.plus(leg.result.price)
    fx = fx.plus(leg.result.fx)
  }
  return { price, fx, loss: price.plus(fx) }
}

// 压力和历史风险共用台账的一段盈亏，数量是有符号的持仓单位，反向合约由台账按倒数价计算。
export function holdingMove(leaf: BookLeaf, spec: InstrumentSpec, qty: Dec, from: string, to: string) {
  const delta = unrealizedPnl(
    {
      qty: leaf.qty,
      avgPrice: from,
      lots: [{ id: leaf.id, direction: qty.gt(0) ? 'long' : 'short', qty: qty.abs().toFixed(), price: from, time: 0 }],
    },
    spec,
    to,
  )
  return delta ? dec(delta.amount) : null
}

// 同一持仓只重估一次。先在原汇率计价差，再把压力后市值（合约只用浮盈）按新汇率折算。
// 交叉项只进入汇率贡献。不把账户现金、保证金或已平损益当成持仓的外汇风险。
export function portfolioStress(
  leaves: readonly BookLeaf[],
  specs: ReadonlyMap<string, InstrumentSpec>,
  rates: UsdRates,
  { unit, pricePct, fxPct, by }: { unit: string; pricePct: number; fxPct: number; by: StressBy },
) {
  if (!unit || !Number.isFinite(pricePct) || !Number.isFinite(fxPct) || pricePct <= -100 || fxPct <= -100) return null
  const one = dec('1')
  const priceFactor = one.plus(dec(String(pricePct)).div(100))
  const fxChange = dec(String(fxPct)).div(100)
  const usd = (currency: string) => (currency === 'USD' ? one : rates.get(currency)?.usd)
  const display = usd(unit)
  const legs = leaves
    .filter((leaf) => leaf.held)
    .map((leaf): StressLeg => {
      const spec = specs.get(leaf.instrument)
      const asset = baseOf(leaf, spec)
      const mark = parseDec(leaf.mark)
      const target = mark?.gt(0) ? mark.times(priceFactor) : null
      const source = usd(leaf.currency)
      const domestic = leaf.currency === unit
      const rate = domestic ? one : source?.gt(0) && display?.gt(0) ? source.div(display) : null
      const row = { leaf, asset, rate, target }
      const missing = (issue: NonNullable<StressLeg['issue']>): StressLeg => ({ ...row, result: null, issue })
      if (!spec) return missing('spec')
      const qty = parseDec(leaf.qty)
      if (!qty || qty.isZero() || !parseDec(spec.contractSize)?.gt(0)) return missing('unit')
      if (!leaf.currency || leaf.currency !== pnlCurrency(spec)) return missing('currency')
      if (leaf.account.stale) return missing('link')
      if (leaf.account.mismatch.has(leaf.instrument)) return missing('mismatch')
      if (leaf.stoppedAt !== null) return missing('stale')
      if (!target || !leaf.mark) return missing('price')
      if (!rate?.gt(0)) return missing('rate')

      const move = holdingMove(leaf, spec, qty, leaf.mark, target.toFixed())
      if (!move) return missing('price')
      const price = move.times(rate).negated()
      let fx = ZERO
      if (!domestic && !fxChange.isZero()) {
        const contract = isNotional(spec)
        const current = parseDec(contract ? leaf.openPnl : leaf.mv)
        if (!current) return missing(contract ? 'pnl' : 'price')
        fx = current.plus(move).times(rate).times(fxChange).negated()
      }
      return { ...row, result: { price, fx, loss: price.plus(fx) }, issue: null }
    })
  const groups = byKey(legs, ({ leaf, asset }) =>
    by === 'position' ? leaf.id : by === 'account' ? leaf.account.id : asset,
  ).map(([key, members]) => ({ key, members, result: stressSum(members) }))
  groups.sort((a, b) => {
    if (!a.result || !b.result) return a.result ? -1 : b.result ? 1 : 0
    return b.result.loss.comparedTo(a.result.loss) ?? 0
  })
  const missing = legs.filter((leg) => !leg.result).length
  return { groups, total: stressSum(legs), missing, count: legs.length }
}
