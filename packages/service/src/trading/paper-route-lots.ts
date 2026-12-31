// SPDX-License-Identifier: AGPL-3.0-only
import { canon, D, ZERO, type Dec } from '@katanaview/ledger'

type Level = { index: number; amount: Dec; price: Dec; net: Dec }
type Wallet = { step: Dec; minimum: Dec; available: Dec; cap: Dec | null }
type Take = [rank: number, qty: Dec]
type Choice = { qty: Dec; total: Dec; raw: Dec; takes: Take[] }
const empty: Choice = { qty: ZERO, total: ZERO, raw: ZERO, takes: [] }

// 按固定的状态和转移次数降级，不按运行时间，保证同帧重新校验得到相同报价。
// 数量只在证明「枚举次数有界」后转为循环次数。手数、费用和名义额度全程用十进制。
const maxStates = 12_000
const maxTransitions = 120_000

export function solveRouteLots(levels: readonly Level[], wallets: readonly Wallet[], requested: Dec, buy: boolean) {
  let remaining = maxTransitions
  const improves = (total: Dec, previous?: Choice) =>
    !previous || (buy ? total.lt(previous.total) : total.gt(previous.total))
  const sorted = (group: Map<string, Choice>) => [...group.values()].sort((a, b) => a.qty.comparedTo(b.qty) ?? 0)
  const accounts: Choice[][] = []
  for (const [index, wallet] of wallets.entries()) {
    const { step, minimum, available, cap } = wallet
    const book = levels.flatMap((level, rank) => (level.index === index ? [{ ...level, rank }] : []))
    // 卖出额度按毛额扣减。额度可能用尽时，同量较高收入的前缀可能放不下下一手，必须同时保留较低收入的前缀。
    const capBinds =
      !buy && cap !== null && book.length > 0 && cap.lt(D.min(requested, available).times(book[0]!.price))
    // 无额外最小单量且卖出额度不约束时，每个数量的最优解恰是本场所最优价起逐档吃满的前缀。
    const prefixOnly = !capBinds && minimum.lte(step)
    const first = D.max(1, minimum.dividedToIntegerBy(step).plus(minimum.mod(step).isZero() ? 0 : 1))
    let choices = new Map([['0', empty]])
    let prefix = empty
    for (const { amount: depth, price, net, rank } of book) {
      const next = prefixOnly ? choices : new Map(choices)
      for (const base of prefixOnly ? [prefix] : choices.values()) {
        if (--remaining < 0) return null
        let last = D.min(depth, requested.minus(base.qty)).dividedToIntegerBy(step)
        last = D.min(
          last,
          buy
            ? available.minus(base.total).dividedToIntegerBy(step.times(net))
            : available.minus(base.qty).dividedToIntegerBy(step),
        )
        if (cap) last = D.min(last, cap.minus(base.raw).dividedToIntegerBy(step.times(price)))
        if (last.lt(first)) continue
        const count = last.minus(first).plus(1)
        if (!count.isFinite() || count.gt(remaining) || count.gt(maxStates)) return null
        const length = count.toNumber()
        remaining -= length
        for (let n = 0; n < length; n++) {
          const amount = step.times(first.plus(n))
          const qty = base.qty.plus(amount)
          const raw = base.raw.plus(price.times(amount))
          const total = base.total.plus(net.times(amount))
          const key = capBinds ? canon(qty) + '/' + canon(raw) : canon(qty)
          if (!improves(total, next.get(key))) continue
          const candidate: Choice = { qty, total, raw, takes: [...base.takes, [rank, amount]] }
          next.set(key, candidate)
          if (prefixOnly) prefix = candidate
          if (next.size > maxStates) return null
        }
      }
      choices = next
    }
    // 后续场所的现金、持仓和授信独立。本站每个可达数量只需把含费最优方案带到下一站。
    if (capBinds) {
      const best = new Map<string, Choice>()
      for (const option of choices.values()) {
        const key = canon(option.qty)
        if (improves(option.total, best.get(key))) best.set(key, option)
      }
      choices = best
    }
    accounts.push(sorted(choices))
  }

  const alone = accounts.map((choices) => new Map(choices.at(-1)!.takes))
  // 优先合并小集合，最大集合放最后。对每个前缀，末站只需考虑能放下的最大数量。
  const ordered = accounts.sort((a, b) => a.length - b.length)
  let prefixes = [empty]
  for (const [i, options] of ordered.entries()) {
    const final = i === ordered.length - 1
    const next = new Map<string, Choice>()
    for (const base of prefixes) {
      const room = requested.minus(base.qty)
      let start = 0
      if (final) {
        let end = options.length
        while (end - start > 1) {
          const mid = (start + end) >>> 1
          if (options[mid]!.qty.lte(room)) start = mid
          else end = mid
        }
      }
      for (let j = start; j < options.length; j++) {
        if (--remaining < 0) return null
        const option = options[j]!
        if (option.qty.gt(room)) break
        const qty = base.qty.plus(option.qty)
        const total = base.total.plus(option.total)
        const key = canon(qty)
        if (improves(total, next.get(key))) {
          next.set(key, { qty, total, raw: ZERO, takes: [...base.takes, ...option.takes] })
          if (next.size > maxStates) return null
        }
        if (final) break
      }
    }
    prefixes = sorted(next)
  }
  return { pooled: new Map(prefixes.at(-1)!.takes), alone }
}
