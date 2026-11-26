// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { dec, formatMoneyAmount, formatSignedMoney, PERFORMANCE_GAP_MS } from '@katanaview/ledger'
import type { InboxEntry } from '../connections/inbox'
import { entryTitle, sourceLabel } from '../panels/inbox/inbox-view'

// 交班（#2353，规格 #2351 M-A）：开屏页回答「我不在的时候发生了什么、现在要我处理什么」。这里是纯函数：把已有的几处数据
// （待确认、收件箱未读、监控读到的策略实例、台账的账户快照）拼成交班清单；不碰 React 与 DOM，单测直接测。
// 只用已有的数，没有的不显示、不补（决策记录 0009、0020）；策略运行、盈亏缺的由 #409、#1190 补，补上自动出现。

/** 每一类最多列几条：规格写的「前 3 条」。 */
export const HANDOVER_ROWS = 3

/** 点一条跳到哪：待确认没有面板（是顶栏的入口），打开它的对话框；其余是面板的种类（当前工作区里有就切过去，没有就加）。 */
export type HandoverTarget = { kind: 'pending' } | { kind: 'panel'; panel: 'inbox' | 'runCenter' | 'accounts' }

export type HandoverRow = { id: string; text: string; detail: string | null }

export type HandoverGroup = {
  id: 'pending' | 'inbox' | 'runs' | 'account'
  title: string
  /** 标题右边的读数，如「2 条」「5 条未读」。 */
  count: string | null
  /** 这一类有要人处理的事。只有它算「有事」；运行中的个数、账户的盈亏只是陪衬，不单独把人拦在开屏页上。 */
  needsYou: boolean
  rows: HandoverRow[]
  /** 列不下、没写出来的有几条。 */
  more: number
  target: HandoverTarget
}

export type Handover = { groups: HandoverGroup[]; hasNews: boolean }

/** 一个账户在台账里最新的一个数；dayStart 是当日的起点净值（最近一条日切快照），没有就不给当日盈亏。 */
export type HandoverAccount = {
  id: string
  name: string
  currency: string
  equity: string
  dayStart: string | null
}

export type HandoverInput = {
  /** 等人确认的（state 为 pending），最新的在前。 */
  pending: readonly { id: string; summary: string }[]
  /** 收件箱的第一页：未读总数，加上已读与未读混着的前几十条（新的在前）；读不到是 null。 */
  inbox: { unreadCount: number; entries: readonly InboxEntry[] } | null
  /** 监控读到的策略实例；读不到是 null。 */
  instances: readonly { id: string; state: string }[] | null
  accounts: readonly HandoverAccount[]
}

/** 引擎实例的状态里算「异常停止」的：报错、回撤到线被风控暂停（packages/market 的 ENGINE_INSTANCE_STATES）。 */
const ABNORMAL_STATES: ReadonlySet<string> = new Set(['error', 'risk_paused'])

const abnormalReason = (state: string): string => (state === 'error' ? t`报错停了` : t`回撤到线，已暂停`)

export function buildHandover(input: HandoverInput): Handover {
  const groups: HandoverGroup[] = []

  if (input.pending.length > 0) {
    const count = input.pending.length
    groups.push({
      id: 'pending',
      title: t`待确认`,
      count: t`${plural(count, { other: '# 条' })}`,
      needsYou: true,
      rows: input.pending.slice(0, HANDOVER_ROWS).map((item) => ({ id: item.id, text: item.summary, detail: null })),
      more: Math.max(0, count - HANDOVER_ROWS),
      target: { kind: 'pending' },
    })
  }

  const unread = input.inbox?.unreadCount ?? 0
  if (input.inbox !== null && unread > 0) {
    const entries = input.inbox.entries.filter((entry) => entry.readAt === null).slice(0, HANDOVER_ROWS)
    groups.push({
      id: 'inbox',
      title: t`收件箱`,
      count: t`${plural(unread, { other: '# 条未读' })}`,
      needsYou: true,
      rows: entries.map((entry) => {
        const title = entryTitle(entry)
        const source = sourceLabel(entry.source)
        return title === ''
          ? { id: entry.id, text: source, detail: null }
          : { id: entry.id, text: title, detail: source }
      }),
      more: Math.max(0, unread - entries.length),
      target: { kind: 'panel', panel: 'inbox' },
    })
  }

  const instances = input.instances ?? []
  if (instances.length > 0) {
    const running = instances.filter((item) => item.state === 'running').length
    const abnormal = instances.filter((item) => ABNORMAL_STATES.has(item.state))
    const summary =
      abnormal.length === 0
        ? t`${plural(running, { other: '# 个在运行' })}，没有异常`
        : t`${plural(running, { other: '# 个在运行' })}，${plural(abnormal.length, { other: '# 个异常停止' })}`
    groups.push({
      id: 'runs',
      title: t`策略运行`,
      count: null,
      needsYou: abnormal.length > 0,
      rows: [
        { id: 'summary', text: summary, detail: null },
        ...abnormal
          .slice(0, HANDOVER_ROWS)
          .map((item) => ({ id: item.id, text: item.id, detail: abnormalReason(item.state) })),
      ],
      more: Math.max(0, abnormal.length - HANDOVER_ROWS),
      target: { kind: 'panel', panel: 'runCenter' },
    })
  }

  if (input.accounts.length > 0) {
    const shown = input.accounts.slice(0, HANDOVER_ROWS)
    groups.push({
      id: 'account',
      title: t`账户`,
      count: null,
      needsYou: false,
      rows: shown.map((account) => ({ id: account.id, text: accountLine(account), detail: null })),
      more: Math.max(0, input.accounts.length - shown.length),
      target: { kind: 'panel', panel: 'accounts' },
    })
  }

  return { groups, hasNews: groups.some((group) => group.needsYou) }
}

/** 「练习 · 净值 10,000.00 USDT · 当日 +123.45」；没有当日起点就不写当日。 */
function accountLine(account: HandoverAccount): string {
  const { name, currency } = account
  const equity = `${formatMoneyAmount(account.equity, currency)} ${currency}`
  if (account.dayStart === null) return t`${name} · 净值 ${equity}`
  const day = formatSignedMoney(dec(account.equity).minus(dec(account.dayStart)), currency)
  return t`${name} · 净值 ${equity} · 当日 ${day}`
}

/** 台账里一个账户的快照（已按时间升序，同 ledger.queryAll）。 */
export type SnapshotPoint = { accountId: string; time: number; equity: string; currency: string; reason: string }

/**
 * 每个账户取最新的一个快照作净值；当日起点取不晚于它的最近一条日切快照（日初净值取日切那一条，台账 SnapshotReason）。
 * 起点比最新这条早过 36 小时（PERFORMANCE_GAP_MS，台账判缺口用的同一个数：日切一天一条，隔一整天以上是缺了）、币种对不上、
 * 或最新这条自己就是日切，都不给当日盈亏，只写净值。最新的快照比 36 小时还旧就整行不给（那不是「现在」的数）。
 * 账户按最新快照的时间排，新的在前。
 */
export function handoverAccounts(
  accounts: readonly { id: string; name: string; currency: string }[],
  snapshots: readonly SnapshotPoint[],
  now: number,
): HandoverAccount[] {
  const rows: (HandoverAccount & { time: number })[] = []
  for (const account of accounts) {
    const own = snapshots.filter((item) => item.accountId === account.id)
    const latest = own.at(-1)
    if (latest === undefined || now - latest.time > PERFORMANCE_GAP_MS) continue
    const start = [...own]
      .reverse()
      .find((item) => item.reason === 'day_roll' && item.time < latest.time && item.currency === latest.currency)
    rows.push({
      id: account.id,
      name: account.name,
      currency: latest.currency,
      equity: latest.equity,
      dayStart: start !== undefined && latest.time - start.time <= PERFORMANCE_GAP_MS ? start.equity : null,
      time: latest.time,
    })
  }
  return rows.sort((a, b) => b.time - a.time).map(({ time: _time, ...row }) => row)
}

/** 「离开 7 小时」：离开不满 1 分钟、没有记录（第一次打开）、时钟倒退都是 null，标题上就不写时长。 */
export function awayText(leftAt: number | null, now: number): string | null {
  if (leftAt === null || leftAt > now) return null
  const minutes = Math.floor((now - leftAt) / 60_000)
  if (minutes < 1) return null
  if (minutes < 60) return t`${plural(minutes, { other: '离开 # 分钟' })}`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return t`${plural(hours, { other: '离开 # 小时' })}`
  return t`${plural(Math.floor(hours / 24), { other: '离开 # 天' })}`
}
