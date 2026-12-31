// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  parseDec,
  sumMoney,
  ZERO,
  type Account,
  type AccountSource,
  type AccountSummary,
  type BookLeaf,
  type Dec,
  type InstrumentSpec,
  type Money,
} from '@katanaview/ledger'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'

// 仓位簿头部的合计（#3528 R01、T2–T4、T6，照 Talos Portfolio Management › Overview）：所有账户的权益、空 / 净 / 多三个数和按币或按合约分段的横条。
// 三条规矩：
//   - 模拟、实盘、回放、手工记账各算各的，不进同一个合计；
//   - 不同计价币先折美元再加，折不出来的分开列，不当成 0，也不按 1 比 1；
//   - 断开的账户用它最后一次的数并写停在几点，读不到数的账户点名写缺谁。

// ---- 账户分组 ----

export type BookScope = 'live' | 'sim' | 'replay' | 'manual'
const SCOPE_OF: Record<AccountSource, BookScope> = {
  live: 'live',
  sim: 'sim',
  paper: 'sim',
  replay: 'replay',
  manual: 'manual',
  import: 'manual',
}
export const BOOK_SCOPES: readonly (readonly [BookScope, MessageDescriptor])[] = [
  ['live', msg({ message: '实盘', context: 'account badge' })],
  ['sim', msg({ message: '模拟', context: 'account badge' })],
  ['replay', msg({ message: '回放', context: 'account badge' })],
  ['manual', msg`手工记账`],
]
export const scopeOf = (account: Pick<Account, 'source'>): BookScope => SCOPE_OF[account.source]

/** 现在有哪几组账户（按固定顺序，归档的不算）。 */
export const scopesOf = (accounts: readonly Account[]): BookScope[] => {
  const present = new Set(accounts.filter((account) => account.archivedAt === null).map(scopeOf))
  return BOOK_SCOPES.map(([id]) => id).filter((id) => present.has(id))
}

/** 看哪一组：选过的还在就用它；没选过时取第一组有持仓的，都没有持仓取第一组。 */
export function pickScope(wanted: unknown, accounts: readonly Account[], holding: ReadonlySet<string>): BookScope {
  const scopes = scopesOf(accounts)
  const chosen = scopes.find((id) => id === wanted)
  if (chosen) return chosen
  const held = new Set(accounts.filter((account) => holding.has(account.id)).map(scopeOf))
  return scopes.find((id) => held.has(id)) ?? scopes[0] ?? 'live'
}

// ---- 一个账户的权益 ----

export type EquityMissing = 'reading' | 'noPrice' | 'noFunds' | 'notReported'
export type AccountEquity = {
  id: string
  name: string
  /** 权益；交易所账户是交易所自己折好的美元。读不到是 null。 */
  amount: Money | null
  why: EquityMissing | null
  /** 数字停在哪一刻：账户通道断开、行情停住；还在走是 null。 */
  stoppedAt: number | null
  /** 为什么停：账户通道断开，还是行情停住（模拟、回放账户没有连接可断）；还在走是 null。 */
  stoppedBy: 'link' | 'price' | null
}

/**
 * 权益从哪来：交易所账户取它自己报的折美元总权益；本机的模拟、回放账户取服务推来的快照；
 * 手工、导入账户记过入金的按「余额 + 浮动盈亏」算，没记过入金的没有权益。
 */
export function accountEquity(
  account: Account,
  summary: AccountSummary | undefined,
  margin: AccountMarginView | null | undefined,
  leaves: readonly BookLeaf[],
): AccountEquity {
  const head = { id: account.id, name: account.name }
  const missing = (why: EquityMissing): AccountEquity => ({
    ...head,
    amount: null,
    why,
    stoppedAt: null,
    stoppedBy: null,
  })
  if (account.venue || (account.external && account.source !== 'replay')) {
    const { venue } = account
    const report = venue?.bit ?? venue?.balances
    // A 股通道不报折美元的总权益，只有一项人民币总资产：按原币收，折算留给合计
    const [only, more] = venue?.balances?.items ?? []
    const own = only && !more && only.ccy === account.currency ? only.equity : null
    const amount =
      report?.equityUsd != null
        ? { currency: 'USD', amount: report.equityUsd }
        : own !== null
          ? { currency: account.currency, amount: own }
          : null
    if (!report || !amount) return missing('notReported')
    return {
      ...head,
      amount,
      why: null,
      stoppedAt: venue!.link === 'disconnected' ? report.at : null,
      stoppedBy: venue!.link === 'disconnected' ? 'link' : null,
    }
  }
  if (margin) {
    if (!margin.fundsKnown) return missing('noFunds')
    if (margin.equity === null) return missing('noPrice')
    return {
      ...head,
      amount: { currency: margin.currency, amount: margin.equity },
      why: null,
      stoppedAt: margin.priceStoppedAt,
      stoppedBy: margin.priceStoppedAt === null ? null : 'price',
    }
  }
  if (!summary?.cashflows.some((flow) => flow.currency === account.currency)) return missing('noFunds')
  // 记过资金的模拟、回放账户一定有服务的快照：还没到就是还在读，不拿余额顶
  if (margin === undefined && scopeOf(account) !== 'manual') return missing('reading')
  const open = leaves.filter((leaf) => leaf.held && leaf.account.id === account.id)
  // 余额只算账户币种：有别的币种的仓位、缺行情，都算不出整个账户的权益
  if (open.some((leaf) => leaf.openPnl === null || leaf.currency !== account.currency)) return missing('noPrice')
  const equity = open.reduce((sum, leaf) => sum.plus(dec(leaf.openPnl!)), dec(summary.balance))
  return {
    ...head,
    amount: { currency: account.currency, amount: canon(equity) },
    why: null,
    stoppedAt: null,
    stoppedBy: null,
  }
}

// ---- 折美元 ----

/** 一个币值多少美元，和这个价的出处。 */
export type UsdRate = {
  usd: Dec
  /** spot：目录中实际可用的现货及交叉价；okx：旧输入未附品种；venue：交易所账户报的折美元；ecb：欧洲央行日参考价（date 是哪一天的）。 */
  from: 'okx' | 'spot' | 'venue' | 'ecb'
  ref?: string
  date?: string
}
export type UsdRates = ReadonlyMap<string, UsdRate>
type Quote = { last: number }

const fxRef = (currency: string): string => `USD${currency}.FX`

/** 能查到的折价：先用现货对美元的现价，再用交易所账户自己报的折算，法币用欧洲央行的日参考价。都没有就不在表里。 */
export function usdRates(input: {
  currencies: Iterable<string>
  accounts: readonly Account[]
  /** 现货对美元的现价：币 → 价。 */
  spot: ReadonlyMap<string, string>
  spotRef?: ReadonlyMap<string, string>
  /** 品种目录：日参考价和它的名字（名字末尾是公布日）。 */
  quotes?: ReadonlyMap<string, Quote>
  nameOf?: (ref: string) => string | undefined
}): UsdRates {
  const out = new Map<string, UsdRate>()
  for (const currency of new Set(input.currencies)) {
    if (currency === 'USD' || currency === '') continue
    const live = parseDec(input.spot.get(currency) ?? '')
    if (live?.gt(0)) {
      const ref = input.spotRef?.get(currency)
      out.set(currency, ref ? { usd: live, from: 'spot', ref } : { usd: live, from: 'okx' })
      continue
    }
    const reported = input.accounts
      .flatMap((account) => {
        if (account.venue?.link === 'disconnected') return []
        const item = account.venue?.balances?.items.find((row) => row.ccy === currency)
        return item && dec(item.equity).gt(0) && dec(item.equityUsd).gt(0)
          ? [{ at: account.venue!.balances!.at, usd: dec(item.equityUsd).div(dec(item.equity)) }]
          : []
      })
      .sort((a, b) => b.at - a.at)[0]
    if (reported) {
      out.set(currency, { usd: reported.usd, from: 'venue' })
      continue
    }
    const daily = input.quotes?.get(fxRef(currency))?.last
    if (daily !== undefined && Number.isFinite(daily) && daily > 0) {
      const date = input.nameOf?.(fxRef(currency))?.match(/\d{4}-\d{2}-\d{2}$/)?.[0]
      out.set(currency, { usd: dec('1').div(dec(String(daily))), from: 'ecb', ...(date ? { date } : {}) })
    }
  }
  return out
}

// ---- 合计 ----

/** 一段：一个币（或一个合约）在多头、空头这一边的合计。同一个币两边都有就两边各一段，不互相抵掉。 */
export type OverviewSegment = {
  key: string
  side: 'long' | 'short'
  /** 币（按币）或品种（按合约）；并起来的小头是 null。 */
  base: string | null
  /** 点它换图用的品种：这一段里最大的那个。 */
  instrument: string
  /** 有符号：空头是负的。单位是 overview.currency。 */
  value: Dec
  /** 这一段由哪几个账户合成，按大小排。 */
  accounts: { name: string; value: Dec }[]
  /** 并起来的小头有几样。 */
  folded: number
}
export type OverviewBy = 'base' | 'instrument'

export type BookOverview = {
  /** 合计用的币：只有一种计价币时就是它；不止一种时是 USD。 */
  currency: string
  /** 合计权益；一个账户都读不到是 null。 */
  equity: Dec | null
  accounts: AccountEquity[]
  long: Dec
  short: Dec
  net: Dec
  segments: OverviewSegment[]
  /** 折不成 currency 的，分开列。 */
  apart: { equity: Money[]; positions: Money[] }
  /** 有几个持仓没有行情，没算进多空。 */
  unpriced: number
  /** 持仓的价最早停在哪一刻；都在走是 null。 */
  priceStoppedAt: number | null
  /** 用到的折价。 */
  rates: { currency: string; rate: UsdRate }[]
}

/** 一条持仓的市值，用计价币写：反向合约的市值本来是基础币，换成它的美元面值。没有行情是 null。 */
export function leafValue(leaf: BookLeaf, spec: InstrumentSpec | undefined): Money | null {
  if (leaf.mv === null || !spec) return null
  if (spec.kind === 'inverse')
    return { currency: spec.quote, amount: canon(dec(leaf.qty).times(dec(spec.contractSize))) }
  return { currency: leaf.currency, amount: leaf.mv }
}

/** 最多画几样，其余并成一段「其他」：再多每段只剩几个像素，看不出也点不到。 */
export const MAX_KEYS = 8

export function bookOverview(input: {
  leaves: readonly BookLeaf[]
  specs: ReadonlyMap<string, InstrumentSpec>
  equities: readonly AccountEquity[]
  rates: UsdRates
  by: OverviewBy
}): BookOverview {
  const held = input.leaves.filter((leaf) => leaf.held)
  const valued = held.flatMap((leaf) => {
    const money = leafValue(leaf, input.specs.get(leaf.instrument))
    return money ? [{ leaf, money }] : []
  })
  const amounts = input.equities.flatMap((row) => (row.amount ? [row.amount] : []))
  const currencies = [...new Set([...amounts, ...valued.map((row) => row.money)].map((money) => money.currency))]
  const currency = currencies.length === 1 ? currencies[0]! : 'USD'
  const convert = (money: Money): Dec | null => {
    if (money.currency === currency) return dec(money.amount)
    // currency 不是 USD 时只有一种币，走不到这里
    const rate = input.rates.get(money.currency)
    return rate ? dec(money.amount).times(rate.usd) : null
  }

  const equities = amounts.map((money) => ({ money, value: convert(money) }))
  const known = equities.filter((row) => row.value !== null)
  const groups = new Map<string, OverviewSegment & { largest: Dec }>()
  const apart: Money[] = []
  for (const { leaf, money } of valued) {
    const value = convert(money)
    if (value === null) {
      apart.push(money)
      continue
    }
    if (value.isZero()) continue
    const side = value.gt(0) ? 'long' : 'short'
    const base = input.by === 'base' ? input.specs.get(leaf.instrument)!.base : leaf.instrument
    const key = `${side}:${base}`
    const group = groups.get(key) ?? {
      key,
      side,
      base,
      instrument: leaf.instrument,
      value: ZERO,
      accounts: [],
      folded: 0,
      largest: ZERO,
    }
    group.value = group.value.plus(value)
    if (value.abs().gt(group.largest)) {
      group.largest = value.abs()
      group.instrument = leaf.instrument
    }
    addAccount(group.accounts, leaf.account.name, value)
    groups.set(key, group)
  }
  const all = [...groups.values()]
  const total = (side: 'long' | 'short') =>
    all.filter((group) => group.side === side).reduce((sum, group) => sum.plus(group.value), ZERO)
  const long = total('long')
  const short = total('short')
  return {
    currency,
    equity: known.length === 0 ? null : known.reduce((sum, row) => sum.plus(row.value!), ZERO),
    accounts: [...input.equities],
    long,
    short,
    net: long.plus(short),
    segments: fold(all.map(({ largest: _, ...segment }) => segment)),
    apart: {
      equity: sumMoney(equities.filter((row) => row.value === null).map((row) => row.money)),
      positions: sumMoney(apart),
    },
    unpriced: held.length - valued.length,
    priceStoppedAt: held.reduce<number | null>(
      (first, leaf) =>
        leaf.stoppedAt === null ? first : first === null ? leaf.stoppedAt : Math.min(first, leaf.stoppedAt),
      null,
    ),
    rates: [...new Set([...currencies, ...(currency === 'USD' ? held.map((leaf) => leaf.currency) : [])])].flatMap(
      (code) => {
        const rate = code === currency ? undefined : input.rates.get(code)
        return rate ? [{ currency: code, rate }] : []
      },
    ),
  }
}

function addAccount(list: { name: string; value: Dec }[], name: string, value: Dec) {
  const mine = list.find((row) => row.name === name)
  if (mine) mine.value = mine.value.plus(value)
  else list.push({ name, value })
  list.sort((a, b) => b.value.abs().comparedTo(a.value.abs()) ?? 0)
}

/** 大的在前；只留最大的 MAX_KEYS 样（多空同一样算一样），每边剩下的并成一段。 */
function fold(segments: OverviewSegment[]): OverviewSegment[] {
  const bySize = (a: OverviewSegment, b: OverviewSegment) => b.value.abs().comparedTo(a.value.abs()) ?? 0
  const size = new Map<string, Dec>()
  for (const row of segments) size.set(row.base!, (size.get(row.base!) ?? ZERO).plus(row.value.abs()))
  const kept = new Set(
    [...size]
      .sort(([, a], [, b]) => b.comparedTo(a) ?? 0)
      .slice(0, size.size > MAX_KEYS + 1 ? MAX_KEYS : MAX_KEYS + 1)
      .map(([base]) => base),
  )
  const out = segments.filter((row) => kept.has(row.base!)).sort(bySize)
  for (const side of ['long', 'short'] as const) {
    const rest = segments.filter((row) => row.side === side && !kept.has(row.base!)).sort(bySize)
    if (rest.length === 0) continue
    const accounts: { name: string; value: Dec }[] = []
    for (const row of rest) for (const account of row.accounts) addAccount(accounts, account.name, account.value)
    out.push({
      ...rest[0]!,
      key: `${side}:rest`,
      base: null,
      value: rest.reduce((sum, row) => sum.plus(row.value), ZERO),
      accounts,
      folded: rest.length,
    })
  }
  return out
}

// ---- 横条 ----

/** 刻度：1、2、5 乘 10 的整数次幂，两边合起来大约 count 格，含 0。 */
export function axisTicks(min: number, max: number, count = 8): number[] {
  const span = max - min
  if (!(span > 0)) return [0]
  const raw = span / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= raw)!
  const out: number[] = []
  for (let n = Math.ceil(min / step); n * step <= max; n += 1) out.push(n * step || 0)
  return out
}
