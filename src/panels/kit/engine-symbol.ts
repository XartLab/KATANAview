// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, pnlCurrency, type InstrumentSpec } from '@katanaview/ledger'
import { nativeOkxSymbol } from '@katanaview/market/wire/engine'
import { contractSize, hasContractSize, type Instrument } from '@katanaview/market/instruments'
import { boardOf } from '@katanaview/market/rules'
import { formatSymbolRef, isCnVenue, parseSymbolRef, refOfDisplayCode } from '@katanaview/market/catalog'

/** 只换同场所、同产品的协议别名。没有场所的展示代码不能用来认领成交。 */
export function symbolRef(id: string): string {
  const match = nativeOkxSymbol(id)
  if (match) return formatSymbolRef(match.base + match.quote, 'OKX', match.perp ? 'perp' : 'spot')
  const dot = id.lastIndexOf('.')
  if (dot > 2 && dot < id.length - 1 && id.slice(0, dot).endsWith('.P'))
    return refOfDisplayCode(id.slice(0, dot), id.slice(dot + 1))
  return id
}

type DirectoryItem = Pick<
  Instrument,
  | 'ref'
  | 'category'
  | 'product'
  | 'base'
  | 'quote'
  | 'unitOfMeasure'
  | 'contractMultiplier'
  | 'unitOfMeasureQty'
  | 'delaySeconds'
  | 'paperRoute'
>
export type EngineDirectory = ReadonlyMap<string, DirectoryItem>
export type EngineTerms = Pick<InstrumentSpec, 'kind' | 'base' | 'quote'>
export type EngineSpecs = ReadonlyMap<string, InstrumentSpec | null>

// 同一品种的两个别名指向不同数量口径时，不能随读取顺序改变结果。
export function engineSpecIndex(items: Iterable<InstrumentSpec>) {
  const specs = new Map<string, InstrumentSpec | null>()
  for (const item of items) {
    if (item.deletedAt != null) continue
    const key = symbolRef(item.ref)
    const before = specs.get(key)
    const size = parseDec(item.contractSize)
    const conflict =
      before !== undefined &&
      (!before ||
        before.kind !== item.kind ||
        before.base !== item.base ||
        before.quote !== item.quote ||
        !size?.eq(before.contractSize))
    specs.set(key, conflict || !size?.gt(0) || !item.quote || !item.base ? null : item)
  }
  return specs
}

const directoryRow = (id: string, directory?: EngineDirectory) => directory?.get(symbolRef(id)) ?? directory?.get(id)

/** 原生数量只能按明确声明的乘数换算，台账镜像可能已换算过，不能把它的 1 当作原生乘数。 */
export function directoryMultiplier(id: string, directory?: EngineDirectory) {
  const item = directoryRow(id, directory)
  if (!item || symbolRef(item.ref) !== symbolRef(id) || !hasContractSize(item)) return null
  const n = contractSize(item)
  return n > 0 && Number.isFinite(n) ? String(n) : null
}

function directoryKind(item: DirectoryItem, spec?: InstrumentSpec | null): EngineTerms['kind'] | null {
  const { category, product, base, quote } = item
  if (product === 'spot') {
    if (category === 'stocks') return 'stock'
    if (category === 'crypto' || category === 'forex' || category === 'commodities') return 'spot'
  }
  if (product === 'future' && (category === 'futures' || category === 'commodities' || category === 'crypto'))
    return 'future'
  if (product !== 'perp' || category !== 'crypto') return null
  if (item.unitOfMeasure) {
    if (item.unitOfMeasure === base) return 'linear'
    if (item.unitOfMeasure === quote) return 'inverse'
    return null
  }
  if (spec?.kind === 'linear' || spec?.kind === 'inverse') return spec.kind
  // 旧目录的美元面值永续缺数量单位，不按线性合约定价。
  return quote === 'USDT' || quote === 'USDC' ? 'linear' : null
}

export function engineTerms(id: string, directory?: EngineDirectory, specs?: EngineSpecs): EngineTerms | null {
  const ref = symbolRef(id)
  const spec = specs?.get(ref)
  if (spec === null) return null
  const match = nativeOkxSymbol(id)
  const { venue, code } = parseSymbolRef(ref)
  const item = directoryRow(id, directory)
  if (item && (symbolRef(item.ref) !== ref || !item.base || !item.quote)) return null
  const cn = venue && isCnVenue(venue.id) && boardOf(venue.id, code) && ref === code + '.' + venue.id
  const protocol: EngineTerms | null =
    match && match.base && match.quote && (!match.perp || ['USDT', 'USDC', 'USD'].includes(match.quote))
      ? {
          kind: match.perp ? (match.quote === 'USD' ? 'inverse' : 'linear') : 'spot',
          base: match.base,
          quote: match.quote,
        }
      : cn
        ? { kind: 'stock', base: code, quote: 'CNY' }
        : null
  const meta = spec ?? protocol
  if (spec && protocol && (spec.kind !== protocol.kind || spec.base !== protocol.base || spec.quote !== protocol.quote))
    return null
  if (!item) return meta ? { kind: meta.kind, base: meta.base, quote: meta.quote } : null
  const kind = directoryKind(item, spec)
  if (
    meta &&
    (meta.base !== item.base ||
      meta.quote !== item.quote ||
      (kind ? kind !== meta.kind : !(protocol?.kind === 'inverse' && item.product === 'perp' && !item.unitOfMeasure)))
  )
    return null
  return kind ? { kind, base: item.base, quote: item.quote } : protocol
}

function commonCurrency(
  ids: readonly string[],
  directory: EngineDirectory | undefined,
  specs: EngineSpecs | undefined,
  pnl: boolean,
) {
  const currencies = new Set(
    ids.map((id) => {
      const terms = engineTerms(id, directory, specs)
      return terms ? (pnl ? pnlCurrency(terms) : terms.quote) : null
    }),
  )
  return currencies.size === 1 ? ([...currencies][0] ?? null) : null
}

export function commonQuote(ids: readonly string[], directory?: EngineDirectory, specs?: EngineSpecs) {
  return commonCurrency(ids, directory, specs, false)
}

export function commonPnlCurrency(ids: readonly string[], directory?: EngineDirectory, specs?: EngineSpecs) {
  return commonCurrency(ids, directory, specs, true)
}
