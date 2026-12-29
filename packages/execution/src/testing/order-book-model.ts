// SPDX-License-Identifier: AGPL-3.0-only
// 有限域内数量均为整数。持仓从成交逐笔累加，不读派生仓位、可卖量或场所校验结果。
export type Market = {
  ref: string
  kind: 'stock' | 'spot' | 'linear'
  min: number
  step: number
  band: number
  hedge?: boolean
}
export type Side = 'buy' | 'sell'
export type Book = { long: number; short: number; today: number }
export type Offer = { side: Side; qty: number; price?: number; stop?: number; reduce?: boolean }
export type Rest = Offer & { protection?: boolean; id: string; filled: number; group?: string; parent?: string }

export function reserved(rows: Rest[], side: Side, omit?: string) {
  const groups = new Map<string, number>()
  for (const row of rows) {
    if (row.side !== side || row.id === omit || (row.parent === omit && omit !== undefined)) continue
    const key = row.group ?? row.id
    const parent = rows.find((item) => item.id === row.parent)
    const left = Math.min(row.qty, parent?.filled ?? row.qty) - row.filled
    groups.set(key, Math.max(groups.get(key) ?? 0, left))
  }
  return [...groups.values()].reduce((n, v) => n + v, 0)
}

// P6 草稿没有当日涨跌停价，申报价范围由网关检查。
// P6 草稿缺持仓、交收和只减占用，只比较能从规格和卖出余额得出的数量。
// P3 人工拒单必须留意图和审计，拒绝不改变交易状态。
// P3 场所拒绝可以新增零成交的 rejected 终态，原有记录、资金和在场委托必须保持。
// P1 模拟加密保护在撮合时按剩余仓位裁量，不与只减仓单重复冻结。
export function permittedSize(m: Market, order: Offer, balance: number) {
  const n = order.qty
  if (n <= 0) return false
  if (m.kind !== 'stock' && (order.reduce || (m.kind === 'spot' && order.side === 'sell')) && n === balance) return true
  if (n >= m.min && (n - m.min) % m.step === 0) return true
  return (
    order.side === 'sell' &&
    m.kind === 'stock' &&
    (n === balance || (m.step === 100 && balance > 0 && (balance - n) % 100 === 0))
  )
}

export function verdict(m: Market, book: Book, rows: Rest[], order: Offer, old?: Rest) {
  const { side, qty, price } = order
  const sale = side === 'sell'
  const balance =
    (sale ? book.long : book.short) -
    reserved(m.kind !== 'stock' && order.reduce ? rows.filter((r) => !r.protection) : rows, side, old?.id)
  const remaining = qty - (old?.filled ?? 0)
  if (qty <= 0 || remaining <= 0) return 'quantity'
  if (m.kind === 'stock' && price !== undefined && Math.abs(price - 10) > m.band) return 'price-band'
  if ((order.reduce || (sale && m.kind !== 'linear')) && (!old || qty > old.qty)) {
    if (remaining > balance) return 'reserved'
    if (sale && m.kind === 'stock' && remaining > balance - book.today) return 'T+1'
  }
  if (old?.qty === qty) return null
  if (
    m.kind !== 'stock' &&
    (order.reduce || (m.kind === 'spot' && sale)) &&
    remaining === (sale ? book.long : book.short)
  )
    return null
  const n = sale && m.kind === 'stock' ? remaining : qty
  if (n >= m.min && (n - m.min) % m.step === 0) return null
  if (sale && m.kind === 'stock' && (n === balance || (m.step === 100 && (balance - n) % 100 === 0))) return null
  return n < m.min ? 'minimum' : 'step'
}

export function fill(m: Market, b: Book, side: Side, n: number, closing: boolean) {
  const buy = side === 'buy'
  const reduce = m.hedge ? (closing ? n : 0) : Math.min(n, buy ? b.short : b.long)
  b.long += buy ? n - reduce : -reduce
  b.short += buy ? -reduce : n - reduce
  if (buy && m.kind === 'stock') b.today += n
}
