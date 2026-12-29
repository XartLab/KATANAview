// SPDX-License-Identifier: AGPL-3.0-only
import {
  dec,
  parseDec,
  sumMoney,
  ZERO,
  type Account,
  type AccountSummary,
  type BookLeaf,
  type Dec,
  type Money,
} from '@katanaview/ledger'
import { accountEquity, type AccountEquity, type UsdRate, type UsdRates } from '../ledger-tables/book-overview'
import type { MarginViews } from '../ledger-tables/use-margin-account'

// 资金表（#3528，照 Talos 的 Treasury › Balances：交易所一行，点开是币种，折合与可用折合各一列，最上面一行合计，右上角导出）。
// 我们多一层账户（一家交易所可以有几个），多一列保证金余量。合计的三条规矩跟仓位簿头部一样（book-overview.ts）：
// 模拟、实盘不混（调用方只给一组）；折不出来的不加进来；断开、缺数的点名。

/** 保证金余量 =（押着的 − 维持保证金）÷ 押着的，跟账户条同一个口径（packages/execution/src/margin.ts）；1 是没占用，0 是强平线。 */
export type Headroom =
  | { state: 'ratio'; value: number }
  | { state: 'reached' }
  /** 没有合约仓位。 */
  | { state: 'idle' }
  /** 现金账户（A 股、美股），不用保证金。 */
  | { state: 'cash' }
  /** 有仓位，但交易所没报保证金率。 */
  | { state: 'unknown' }

export type FundsRow = {
  id: string
  kind: 'total' | 'venue' | 'account' | 'currency'
  level: 0 | 1 | 2
  /** 交易所、账户行：分组键（venueOf）和账户名；币种行是币种。 */
  name: string
  /** 原币的数量：只有一种币的账户和币种行才有。 */
  native: { currency: string; equity: Dec | null; available: Dec | null } | null
  value: Dec | null
  available: Dec | null
  /** 可用没算全：哪几个账户没报或折不出来。 */
  availableGap: string[]
  share: number | null
  /** 币种行没有（保证金是整个账户的）。 */
  headroom: Headroom | null
  stoppedAt: number | null
  why: AccountEquity['why']
  /** 下一层有几行。 */
  children: number
}

export type FundsLine = {
  currency: string
  equity: Dec | null
  available: Dec | null
  frozen: Dec | null
  value: Dec | null
  availableValue: Dec | null
}
export type AccountFunds = {
  account: Account
  venue: string
  equity: AccountEquity
  lines: FundsLine[]
  value: Dec | null
  available: Dec | null
  gap: boolean
  headroom: Headroom
  /** 交易所报来的时刻；本机算的是 null（就是现在）。 */
  at: number | null
}
export type Funds = {
  /** 折成什么：只有一种计价币就是它，不止一种是 USD。 */
  currency: string
  total: FundsRow
  accounts: AccountFunds[]
  rows: FundsRow[]
  apart: Money[]
  /** 用到的折价。 */
  rates: { currency: string; rate: UsdRate }[]
}

export const LOCAL_VENUES = ['paper', 'replay', 'manual'] as const
export type LocalVenue = (typeof LOCAL_VENUES)[number]
/** 钱在哪：交易所账户是提供方，本机账户按来源分。 */
export const venueOf = (account: Account): string =>
  account.source === 'paper'
    ? 'paper'
    : account.source === 'replay'
      ? 'replay'
      : (account.external?.provider ?? 'manual')

/** 这张表要用到汇率的币种。 */
export const fundsCurrencies = (accounts: readonly Account[], equities: readonly AccountEquity[]): string[] => [
  ...equities.flatMap((row) => (row.amount ? [row.amount.currency] : [])),
  ...accounts.flatMap((account) => account.venue?.balances?.items.map((item) => item.ccy) ?? []),
]

export function headroomOf(account: Account, margins: MarginViews): Headroom {
  const { venue } = account
  if (venue?.bit || account.external?.provider === 'qmt' || account.paper?.market === 'ashare') return { state: 'cash' }
  if (venue) {
    if (!venue.positions) return { state: 'unknown' }
    const held = venue.positions.filter((row) => !dec(row.qty).isZero())
    if (held.length === 0) return { state: 'idle' }
    const ratios = held.map((row) => parseDec(row.risk?.marginRatio ?? ''))
    // 有一份没报就不敢说最紧的是哪份
    if (ratios.some((ratio) => ratio === null)) return { state: 'unknown' }
    const worst = ratios.reduce((a, b) => (b!.lt(a!) ? b : a))!
    // 交易所报的是 押着的 ÷ 维持保证金，跌到 1 强平
    return worst.gt(1) ? { state: 'ratio', value: 1 - 1 / worst.toNumber() } : { state: 'reached' }
  }
  const view = margins.get(account.id)
  if (!view) return { state: 'unknown' }
  if (view.reached) return { state: 'reached' }
  if (view.positions.length === 0) return { state: 'idle' }
  return view.buffer === null ? { state: 'unknown' } : { state: 'ratio', value: Number(view.buffer) }
}

const RANK: Record<Headroom['state'], number> = { reached: 0, ratio: 1, unknown: 2, idle: 3, cash: 4 }
/** 几个账户里最紧的那个；有账户没报时，「没有仓位」盖不住它。 */
const tightest = (list: readonly Headroom[]): Headroom =>
  list.reduce((a, b) => {
    if (a.state === 'ratio' && b.state === 'ratio') return b.value < a.value ? b : a
    return RANK[b.state] < RANK[a.state] ? b : a
  })

export function buildFunds(input: {
  accounts: readonly Account[]
  summaries: ReadonlyMap<string, AccountSummary>
  margins: MarginViews
  leaves: readonly BookLeaf[]
  ratesOf: (currencies: readonly string[]) => UsdRates
}): Funds {
  const { margins } = input
  const equities = input.accounts.map((account) =>
    accountEquity(account, input.summaries.get(account.id), margins.get(account.id), input.leaves),
  )
  const kinds = new Set(equities.flatMap((row) => (row.amount ? [row.amount.currency] : [])))
  const currency = kinds.size === 1 ? [...kinds][0]! : 'USD'
  const rates = input.ratesOf(fundsCurrencies(input.accounts, equities))
  /** 一个币值多少合计币；不知道是 null。 */
  const unit = (code: string): Dec | null =>
    code === currency ? dec('1') : currency !== 'USD' ? null : (rates.get(code)?.usd ?? null)
  const convert = (amount: Dec | null, price: Dec | null): Dec | null =>
    amount === null ? null : amount.isZero() ? ZERO : price && amount.times(price)

  const linesOf = (account: Account, equity: AccountEquity): FundsLine[] => {
    const line = (
      code: string,
      own: Dec | null,
      available: Dec | null,
      frozen: Dec | null,
      reported: Dec | null = null,
    ): FundsLine => {
      // 交易所自己折好了美元就照它的价折可用，两列才对得上
      const price =
        currency === 'USD' && code !== 'USD' && reported?.isZero() === false && own?.isZero() === false
          ? reported.div(own)
          : unit(code)
      return {
        currency: code,
        equity: own,
        available,
        frozen,
        value: convert(own, price),
        availableValue: convert(available, price),
      }
    }
    const { venue } = account
    if (venue?.bit) return [line('USD', parseDec(venue.bit.equityUsd ?? ''), parseDec(venue.bit.available ?? ''), null)]
    if (venue)
      return (venue.balances?.items ?? [])
        .map((item) =>
          line(
            item.ccy,
            parseDec(item.equity),
            parseDec(item.available),
            parseDec(item.frozen),
            parseDec(item.equityUsd),
          ),
        )
        .filter((row) => !(row.equity?.isZero() && row.available?.isZero()))
        .sort((a, b) => compare(a.value, b.value))
    if (!equity.amount) return []
    const view = margins.get(account.id)
    // 现金账户（A 股模拟盘）可用的是扣掉持仓、挂单后真能花的钱；合约账户是可开仓的钱
    const available = account.paper?.market === 'ashare' ? view?.spotAvailable : view?.available
    return [
      line(
        equity.amount.currency,
        dec(equity.amount.amount),
        parseDec(available ?? ''),
        parseDec(view?.reserved ?? ''),
      ),
    ]
  }

  const accounts = input.accounts
    .map((account, index): AccountFunds => {
      const equity = equities[index]!
      const lines = linesOf(account, equity)
      const known = lines.flatMap((row) => (row.availableValue ? [row.availableValue] : []))
      const report = account.venue?.bit ?? account.venue?.balances
      return {
        account,
        venue: venueOf(account),
        equity,
        lines,
        value: equity.amount && convert(dec(equity.amount.amount), unit(equity.amount.currency)),
        available: known.length > 0 ? known.reduce((a, b) => a.plus(b), ZERO) : null,
        gap: known.length < lines.length || lines.length === 0,
        headroom: headroomOf(account, margins),
        at: report?.at ?? null,
      }
    })
    .sort((a, b) => compare(a.value, b.value))

  const add = (values: readonly (Dec | null)[]): Dec | null => {
    const known = values.filter((value) => value !== null)
    return known.length === 0 ? null : known.reduce((a, b) => a.plus(b), ZERO)
  }
  const sum = add(accounts.map((row) => row.value))
  const share = (value: Dec | null) => (value && sum?.gt(0) ? value.div(sum).toNumber() : null)
  const groupRow = (id: string, kind: 'total' | 'venue', name: string, list: readonly AccountFunds[]): FundsRow => {
    const value = add(list.map((row) => row.value))
    const stops = list.flatMap((row) => row.equity.stoppedAt ?? [])
    return {
      id,
      kind,
      level: 0,
      name,
      native: null,
      value,
      available: add(list.map((row) => row.available)),
      availableGap: list.filter((row) => row.gap).map((row) => row.account.name),
      share: share(value),
      headroom: list.length === 0 ? null : tightest(list.map((row) => row.headroom)),
      stoppedAt: stops.length === 0 ? null : Math.min(...stops),
      why: null,
      children: list.length,
    }
  }
  const nativeOf = (row: FundsLine) => ({ currency: row.currency, equity: row.equity, available: row.available })
  const venues = [...new Set(accounts.map((row) => row.venue))]
    .map((venue) => {
      const list = accounts.filter((row) => row.venue === venue)
      return { head: groupRow(`venue:${venue}`, 'venue', venue, list), list }
    })
    .sort((a, b) => compare(a.head.value, b.head.value))
  const total = groupRow('total', 'total', '', accounts)
  const rows = venues.flatMap(({ head, list }) => [
    head,
    ...list.flatMap((row): FundsRow[] => [
      {
        id: `account:${row.account.id}`,
        kind: 'account',
        level: 1,
        name: row.account.name,
        native: row.lines.length === 1 ? nativeOf(row.lines[0]!) : null,
        value: row.value,
        available: row.available,
        availableGap: row.gap ? [row.account.name] : [],
        share: share(row.value),
        headroom: row.headroom,
        stoppedAt: row.equity.stoppedAt,
        why: row.equity.why,
        children: row.lines.length > 1 ? row.lines.length : 0,
      },
      ...(row.lines.length > 1
        ? row.lines.map((item): FundsRow => ({
            id: `account:${row.account.id}:${item.currency}`,
            kind: 'currency',
            level: 2,
            name: item.currency,
            native: nativeOf(item),
            value: item.value,
            available: item.availableValue,
            availableGap: item.availableValue === null ? [row.account.name] : [],
            share: share(item.value),
            headroom: null,
            stoppedAt: row.equity.stoppedAt,
            why: null,
            children: 0,
          }))
        : []),
    ]),
  ])
  return {
    currency,
    total,
    accounts,
    rows: [total, ...rows],
    rates: [...kinds].flatMap((code) => {
      const rate = code === currency ? undefined : rates.get(code)
      return rate ? [{ currency: code, rate }] : []
    }),
    apart: sumMoney(accounts.flatMap((row) => (row.equity.amount && row.value === null ? [row.equity.amount] : []))),
  }
}

/** 大的在前，没有数的垫底。 */
const compare = (a: Dec | null, b: Dec | null): number =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : b.comparedTo(a)!

/** 收起的分组下面的行不画。 */
export function openRows(rows: readonly FundsRow[], isOpen: (row: FundsRow) => boolean): FundsRow[] {
  const out: FundsRow[] = []
  let closedAt = Number.POSITIVE_INFINITY
  for (const row of rows) {
    if (row.level > closedAt) continue
    closedAt = Number.POSITIVE_INFINITY
    out.push(row)
    if (row.kind !== 'total' && row.children > 0 && !isOpen(row)) closedAt = row.level
  }
  return out
}

/** 导出：一个账户的一个币种一行，原始数字；没有数的格子空着，原因写在最后一列。 */
export function fundsCsvRows(
  funds: Funds,
  words: { venue: (id: string) => string; time: (at: number | null) => string; note: (row: AccountFunds) => string },
): string[][] {
  const text = (value: Dec | null) => value?.toFixed() ?? ''
  // 折合是除出来的，尾数没有意义：留到分
  const cents = (value: Dec | null) => value?.toFixed(2) ?? ''
  return funds.accounts.flatMap((row) => {
    const head = [words.venue(row.venue), row.account.name]
    const { headroom } = row
    const room =
      headroom.state === 'ratio' ? (headroom.value * 100).toFixed(2) : headroom.state === 'reached' ? '0' : ''
    const tail = [room, words.time(row.at), words.note(row)]
    if (row.lines.length === 0) return [[...head, row.account.currency, '', '', '', '', '', ...tail]]
    return row.lines.map((line) => [
      ...head,
      line.currency,
      text(line.equity),
      text(line.available),
      text(line.frozen),
      cents(line.value),
      cents(line.availableValue),
      ...tail,
    ])
  })
}
