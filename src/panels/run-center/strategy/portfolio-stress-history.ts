// SPDX-License-Identifier: AGPL-3.0-only
import {
  dec,
  isNotional,
  parseDec,
  pnlCurrency,
  type BookLeaf,
  type Dec,
  type InstrumentSpec,
} from '@katanaview/ledger'
import { dollarPairs, dollarQuotes } from '../../ledger-tables/book-usd'
import type { UsdRates } from '../../ledger-tables/book-overview'
import { byKey } from './market-breakdown'
import { baseOf, holdingMove, type StressBy } from './portfolio-exposure'
import { alignedReturns, covariance, factorRisk, MIN_RETURNS } from './portfolio-optimizer'

export type HistoryBasis = 'history' | 'native' | 'fixed'
type Close = { settleAt: number; close: string }
type Path = ReturnType<typeof dollarPairs>['paths'][number]
const day = 86_400_000
const one = dec('1')

// 复用仓位簿的现货路径（含倒数、两跳及只读目录隔离）。选非美元展示币时只交换图中终点标签，
// 返还原币名和真实 ref；不改报价、不假定稳定币平价，不把日参考快照当成历史。
export function stressPairs(
  currencies: readonly string[],
  unit: string,
  instruments: Parameters<typeof dollarPairs>[1],
  reference?: ReadonlySet<string>,
) {
  const wanted = new Set(currencies.filter((c) => c && c !== unit))
  if (!wanted.size) return { paths: [] as Path[], refs: [] as string[] }
  const swap = (c: string) => (c === unit ? 'USD' : c === 'USD' ? unit : c)
  const edges =
    unit === 'USD'
      ? instruments
      : instruments.map((item) => ({ ...item, base: swap(item.base), quote: swap(item.quote) }))
  const routes = dollarPairs([...wanted, 'USD'].map(swap), edges, reference)
  const paths = routes.paths.map((p) => ({ ...p, currency: swap(p.currency) })).filter((p) => wanted.has(p.currency))
  const refs = [...new Set(paths.flatMap(({ first, second }) => (second ? [first.ref, second.ref] : [first.ref])))]
  return { paths, refs }
}

function indexCloses(bars: readonly Close[], until: number) {
  const table = new Map<number, string | null>()
  for (const { settleAt, close } of bars) {
    if (!Number.isSafeInteger(settleAt) || settleAt > until || settleAt < until - 120 * day) continue
    table.set(settleAt, !table.has(settleAt) && parseDec(close)?.gt(0) ? close : null)
  }
  return table
}

function at(path: Path, index: Map<string, ReturnType<typeof indexCloses>>, time: number) {
  const quotes = new Map<string, string>()
  for (const leg of [path.first, path.second]) {
    if (!leg) continue
    const close = index.get(leg.ref)?.get(time)
    if (!close) return null
    quotes.set(leg.ref, close)
  }
  const value = parseDec(dollarQuotes([path], quotes).spot.get(path.currency))
  return value?.gt(0) ? value : null
}

export function stressHistory({
  leaves,
  specs,
  closes,
  paths,
  rates,
  until,
  unit,
  basis,
  by,
}: {
  leaves: readonly BookLeaf[]
  specs: ReadonlyMap<string, InstrumentSpec>
  closes: ReadonlyMap<string, readonly Close[]>
  paths: readonly Path[]
  rates: UsdRates
  until: number
  unit: string
  basis: HistoryBasis
  by: StressBy
}) {
  const held = leaves.filter((l) => l.held && (basis !== 'native' || l.currency === unit))
  const issues: { kind: 'spec' | 'position' | 'price' | 'rate' | 'history' | 'sync'; id: string }[] = []
  const symbols = [...new Set(held.map((l) => l.instrument))]
  const index = new Map([...closes].map(([ref, bars]) => [ref, indexCloses(bars, until)]))
  for (const leaf of held) {
    const spec = specs.get(leaf.instrument)
    const qty = parseDec(leaf.qty)
    if (!spec || !parseDec(spec.contractSize)?.gt(0) || !leaf.currency || pnlCurrency(spec) !== leaf.currency)
      issues.push({ kind: 'spec', id: leaf.instrument })
    if (leaf.account.stale || leaf.account.mismatch.has(leaf.instrument) || !qty || qty.isZero())
      issues.push({ kind: 'position', id: leaf.account.code + ' · ' + leaf.instrument })
  }
  const inputs = symbols.map((symbol) => {
    const table = index.get(symbol)
    const rows = table ? [...table].map(([settleAt, close]) => ({ settleAt, close: close ?? '' })) : []
    if (rows.filter((bar) => bar.close).length < 2) issues.push({ kind: 'price', id: symbol })
    return rows
  })
  // 仅取连续 24 小时的同一对已定版收盘。停牌、跨周末、不同市场收盘时点都不拼成同一日收益。
  const aligned = alignedReturns(inputs, until).periods.filter((p) => p.end - p.start === day)
  let periods = aligned
  const foreign = [...new Set(held.map((l) => l.currency).filter((c) => c && c !== unit))].sort()
  const sources: { currency: string; source: string }[] = []
  const exchange = new Map<string, (time: number) => Dec>()
  exchange.set(unit, () => one)
  for (const currency of foreign) {
    if (basis === 'fixed') {
      const usd = (c: string) => (c === 'USD' ? one : rates.get(c)?.usd)
      const source = usd(currency),
        display = usd(unit)
      const rate = source?.gt(0) && display?.gt(0) ? source.div(display) : null
      if (!rate?.gt(0)) {
        issues.push({ kind: 'rate', id: currency })
        continue
      }
      sources.push({ currency, source: rate.toPrecision(7) })
      exchange.set(currency, () => rate)
      continue
    }
    // 一种币在整个窗口只用一个来源，按共同样本数选择，不逐日切换交易所拼收益。
    const candidates = paths
      .filter((p) => p.currency === currency)
      .map((path) => {
        const prices = new Map<number, Dec>()
        for (const { start, end } of periods) {
          for (const time of [start, end]) {
            if (prices.has(time)) continue
            const rate = at(path, index, time)
            if (rate) prices.set(time, rate)
          }
        }
        return { path, prices, usable: periods.filter(({ start, end }) => prices.has(start) && prices.has(end)) }
      })
      .sort((a, b) => b.usable.length - a.usable.length)
    const chosen = candidates[0]
    if (!chosen || !chosen.usable.length) {
      if (!chosen || periods.length) issues.push({ kind: 'history', id: currency + ' / ' + unit })
      continue
    }
    const { first, second } = chosen.path
    sources.push({ currency, source: second ? first.ref + ' · ' + second.ref : first.ref })
    exchange.set(currency, (time) => chosen.prices.get(time)!)
    periods = chosen.usable
  }
  if (held.length && !periods.length && !issues.length) issues.push({ kind: 'sync', id: symbols.join(' · ') })
  const base = { count: held.length, issues, sources, aligned: aligned.length, periods }
  if (issues.length || !held.length || periods.length < MIN_RETURNS) return { ...base, report: null }
  // 历史固定数量。合约按每段起点开仓、终点结算，不把面值当外汇敞口；现货和股票按两端折价市值差。
  const series = held.map((leaf) => {
    const spec = specs.get(leaf.instrument)!
    const qty = dec(leaf.qty)
    const prices = index.get(leaf.instrument)!
    const fx = exchange.get(leaf.currency)!
    return periods.map(({ start, end }) => {
      const first = prices.get(start)!,
        last = prices.get(end)!
      if (!isNotional(spec))
        return qty
          .times(spec.contractSize)
          .times(
            dec(last)
              .times(fx(end))
              .minus(dec(first).times(fx(start))),
          )
          .toNumber()
      const move = holdingMove(leaf, spec, qty, first, last)
      return move ? move.times(fx(end)).toNumber() : NaN
    })
  })
  if (series.some((row) => row.some((v) => !Number.isFinite(v)))) {
    issues.push({ kind: 'price', id: symbols.join(' · ') })
    return { ...base, report: null }
  }
  // 每一列已经是该持仓的展示币损益，等于以每笔一份做 Euler 波动贡献与组合最差 5% 的损失拆解。
  const weights = held.map(() => 1)
  const { risk, parts, count, loss } = factorRisk(series, covariance(series), weights, weights)
  if (
    !Number.isFinite(risk) ||
    !Number.isFinite(loss) ||
    parts.some((p) => p.contribution !== null && !Number.isFinite(p.contribution))
  ) {
    issues.push({ kind: 'price', id: symbols.join(' · ') })
    return { ...base, report: null }
  }
  const rows = held.map((leaf, i) => ({ leaf, asset: baseOf(leaf, specs.get(leaf.instrument)), part: parts[i] }))
  const groups = byKey(rows, ({ leaf, asset }) =>
    by === 'account' ? leaf.account.id : by === 'asset' ? asset : leaf.id,
  )
    .map(([key, members]) => ({
      key,
      members,
      risk: risk > 0 ? members.reduce((sum, m) => sum + m.part.contribution!, 0) : null,
      loss: members.reduce((sum, m) => sum + m.part.loss, 0),
    }))
    .sort((a, b) => b.loss - a.loss)
  return { ...base, report: { risk, loss, count, groups } }
}
