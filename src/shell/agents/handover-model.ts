// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { dec, formatMoneyAmount, formatSignedMoney, PERFORMANCE_GAP_MS } from '@katanaview/ledger'
import type { InboxEntry } from '../../connections/agent/inbox'
import { entryTitle, sourceLabel } from '../../panels/inbox/inbox-view'

// 交班（#2353，规格 #2351 M-A）：开屏页回答「我不在的时候发生了什么、现在要我处理什么」。这里是纯函数：把已有的几处数据
// （待确认、收件箱未读、监控读到的策略实例、台账的账户快照）拼成交班清单；不碰 React 与 DOM，单测直接测。
// 只用已有的数，没有的不显示、不补（决策记录 0009、0020）；策略运行、盈亏缺的由 #409、#1190 补，补上自动出现。

/** 每一类最多列几条：规格写的「前 3 条」。 */
export const HANDOVER_ROWS = 3

/**
 * 服务连上以后，最多等这么久让收件箱与监控答回来；到了没答的那一类算「读不到」（不当成「没有」）。
 * 起步值 600 毫秒：规格 #2353 给的体验值，没有实测，量法与结论见 #2360（回环请求一般几毫秒，这个数只防请求挂住把开屏页卡死）。
 */
export const HANDOVER_BUDGET_MS = 600

/**
 * 一类数据读到了没有（审查 #2359：读不回来不等于没事）：
 * ok 读到了（可以是空的）；failed 读失败（服务没答、返回错误、台账打不开）；late 超过预算还没答回来。
 * 只有每一类都是 ok、而且都是空的，才算「没事」。
 */
export type Reading<T> = { state: 'ok'; value: T } | { state: 'failed' } | { state: 'late' }

/** 一次读取眼下的样子：还在等、读到了、读失败了。 */
export type Slot<T> = { status: 'loading' } | { status: 'ok'; value: T } | { status: 'failed' }

/** 把一次读取换成 Reading；还在等且没超预算是 null（开屏页接着等）。 */
export function toReading<T>(slot: Slot<T>, budgetUp: boolean): Reading<T> | null {
  if (slot.status === 'ok') return { state: 'ok', value: slot.value }
  if (slot.status === 'failed') return { state: 'failed' }
  return budgetUp ? { state: 'late' } : null
}

/** 点一条跳到哪：待确认没有面板（是顶栏的入口），打开它的对话框；其余是面板的种类（当前工作区里有就切过去，没有就加）。 */
export type HandoverTarget = { kind: 'pending' } | { kind: 'panel'; panel: 'inbox' | 'runCenter' | 'accounts' }

export type HandoverRow = { id: string; text: string; detail: string | null }

export type HandoverGroup = {
  id: 'pending' | 'inbox' | 'runs' | 'account'
  title: string
  /** 标题右边的读数，如「2 条」「5 条未读」。 */
  count: string | null
  /** 这一类没读到时写的原因（「读不到（……）」）；读到了是 null，rows 里才是内容。 */
  unknown: string | null
  /** 这一类有要人处理的事。只有它算「有事」；运行中的个数、账户的盈亏只是陪衬，不单独把人拦在开屏页上。 */
  needsYou: boolean
  rows: HandoverRow[]
  /** 列不下、没写出来的有几条。 */
  more: number
  target: HandoverTarget
}

export type Handover = {
  groups: HandoverGroup[]
  /** 有要人处理的事（只数读到了的）。 */
  hasNews: boolean
  /** 待确认、收件箱、策略运行三类都读到了；有一类没读到就不能当成「没事」。账户只是陪衬，读不到不影响。 */
  allKnown: boolean
}

/** 一个账户在台账里最新的一个数；dayStart 是当日的起点净值（最近一条日切快照），没有就不给当日盈亏。 */
export type HandoverAccount = {
  id: string
  name: string
  currency: string
  equity: string
  dayStart: string | null
}

export type HandoverInput = {
  /** 等人确认的（state 为 pending），最新的在前。三处来源里台账还没加载好、打不开时是没读到。 */
  pending: Reading<readonly { id: string; summary: string }[]>
  /** 收件箱的第一页：未读总数，加上已读与未读混着的前几十条（新的在前）。 */
  inbox: Reading<{ unreadCount: number; entries: readonly InboxEntry[] }>
  /** 监控读到的策略实例（引擎没接就是空数组，那是读到了）。 */
  instances: Reading<readonly { id: string; state: string; unclaimed?: number }[]>
  accounts: readonly HandoverAccount[]
}

/** 引擎实例的状态里算「异常停止」的：报错、回撤到线被风控暂停（packages/market 的 ENGINE_INSTANCE_STATES）。 */
const ABNORMAL_STATES: ReadonlySet<string> = new Set(['error', 'risk_paused'])

const abnormalReason = (state: string): string => (state === 'error' ? t`报错停了` : t`回撤到线，已暂停`)

/** 没读到时那一组写的话：「读不到（原因）」，原因说是读失败还是等超了。 */
function unknownText(reading: Reading<unknown>, failedBecause: string): string | null {
  if (reading.state === 'ok') return null
  if (reading.state === 'failed') return t`读不到（${failedBecause}）`
  const ms = HANDOVER_BUDGET_MS
  return t`读不到（等了 ${ms} 毫秒还没答回来）`
}

export function buildHandover(input: HandoverInput): Handover {
  const groups: HandoverGroup[] = []
  const unknownGroup = (id: HandoverGroup['id'], title: string, target: HandoverTarget, unknown: string) =>
    groups.push({ id, title, count: null, unknown, needsYou: false, rows: [], more: 0, target })

  const pending = unknownText(input.pending, t`台账没有打开`)
  if (input.pending.state !== 'ok') {
    unknownGroup('pending', t`待确认`, { kind: 'pending' }, pending ?? '')
  } else if (input.pending.value.length > 0) {
    const list = input.pending.value
    const count = list.length
    groups.push({
      id: 'pending',
      title: t`待确认`,
      count: t`${plural(count, { other: '# 条' })}`,
      unknown: null,
      needsYou: true,
      rows: list.slice(0, HANDOVER_ROWS).map((item) => ({ id: item.id, text: item.summary, detail: null })),
      more: Math.max(0, count - HANDOVER_ROWS),
      target: { kind: 'pending' },
    })
  }

  const inboxTarget: HandoverTarget = { kind: 'panel', panel: 'inbox' }
  if (input.inbox.state !== 'ok') {
    unknownGroup('inbox', t`收件箱`, inboxTarget, unknownText(input.inbox, t`本机服务没有答回来`) ?? '')
  } else if (input.inbox.value.unreadCount > 0) {
    const { unreadCount: unread, entries: all } = input.inbox.value
    const entries = all.filter((entry) => entry.readAt === null).slice(0, HANDOVER_ROWS)
    groups.push({
      id: 'inbox',
      title: t`收件箱`,
      count: t`${plural(unread, { other: '# 条未读' })}`,
      unknown: null,
      needsYou: true,
      rows: entries.map((entry) => {
        const title = entryTitle(entry)
        const source = sourceLabel(entry.source)
        return title === ''
          ? { id: entry.id, text: source, detail: null }
          : { id: entry.id, text: title, detail: source }
      }),
      more: Math.max(0, unread - entries.length),
      target: inboxTarget,
    })
  }

  const runsTarget: HandoverTarget = { kind: 'panel', panel: 'runCenter' }
  if (input.instances.state !== 'ok') {
    unknownGroup('runs', t`策略运行`, runsTarget, unknownText(input.instances, t`本机服务没有答回来`) ?? '')
  } else if (input.instances.value.length > 0) {
    const instances = input.instances.value
    const running = instances.filter((item) => item.state === 'running').length
    const abnormal = instances.filter((item) => ABNORMAL_STATES.has(item.state))
    const waiting = instances.filter((item) => item.unclaimed)
    const flagged = instances.filter((item) => ABNORMAL_STATES.has(item.state) || item.unclaimed)
    const parts = [t`${plural(running, { other: '# 个在运行' })}`]
    if (abnormal.length > 0) parts.push(t`${plural(abnormal.length, { other: '# 个异常停止' })}`)
    if (waiting.length > 0) parts.push(t`${plural(waiting.length, { other: '# 个有仓位等你认领' })}`)
    if (flagged.length === 0) parts.push(t`没有异常`)
    const summary = parts.join(t`，`)
    const reason = (item: { state: string; unclaimed?: number }) =>
      [ABNORMAL_STATES.has(item.state) ? abnormalReason(item.state) : '', item.unclaimed ? t`有仓位等你认领` : '']
        .filter(Boolean)
        .join(t`，`)
    groups.push({
      id: 'runs',
      title: t`策略运行`,
      count: null,
      unknown: null,
      needsYou: flagged.length > 0,
      rows: [
        { id: 'summary', text: summary, detail: null },
        ...flagged.slice(0, HANDOVER_ROWS).map((item) => ({ id: item.id, text: item.id, detail: reason(item) })),
      ],
      more: Math.max(0, flagged.length - HANDOVER_ROWS),
      target: runsTarget,
    })
  }

  if (input.accounts.length > 0) {
    const shown = input.accounts.slice(0, HANDOVER_ROWS)
    groups.push({
      id: 'account',
      title: t`账户`,
      count: null,
      unknown: null,
      needsYou: false,
      rows: shown.map((account) => ({ id: account.id, text: accountLine(account), detail: null })),
      more: Math.max(0, input.accounts.length - shown.length),
      target: { kind: 'panel', panel: 'accounts' },
    })
  }

  return {
    groups,
    hasNews: groups.some((group) => group.needsYou),
    allKnown: input.pending.state === 'ok' && input.inbox.state === 'ok' && input.instances.state === 'ok',
  }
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
