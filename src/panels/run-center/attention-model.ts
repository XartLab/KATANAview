// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import {
  engineFresh,
  type EngineClaimCommand,
  type EngineInstance,
  type EngineInstanceRecord,
  type EnginePosition,
  type EngineSnapshot,
} from '@katanaview/market/wire/engine'
import { t } from '@lingui/core/macro'
import { limitGapText, type EngineState, type EngineStore } from '../../connections/service/engine'
import { formatTimeOrDateTime } from '../../time/format'
import {
  interventionActionName,
  interventionSourceName,
  noStopLines,
  orderCheckName,
  recentInterventions,
} from './run-center-model'
import { runsLoose } from './watch-model'

// 运行中心实例列表顶上的「要处理」与实例行里的持仓。只摆引擎和服务已经给出的事实，
// 前端不另算盈亏、仓位（累计、账户合计由引擎给，见 2233admin/k-atana#3744）。

/** 按键分组，组内保持原顺序（应用的 lib 目标还没有 Map.groupBy）。 */
function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** 引擎说行情没到或不能开新仓时的一句话；没什么可说返回 null。 */
function dataText(strategy: EngineSnapshot['strategies'][number]): string | null {
  const id = strategy.strategyId
  const blocked = strategy.canOpen === false
  const late = (strategy.dataFeeds ?? []).filter((feed) => !feed.ok)
  if (late.length === 0) {
    if (!blocked) return null
    const reason = strategy.blockedReason ?? t`引擎没说原因`
    return t`${id} 现在不会开新仓：${reason}；止损和减仓照常`
  }
  const feed = late.find((item) => item.lastReceivedMs === null) ?? late[0]
  const what = feedName(feed.waitingFor)
  const fact =
    feed.lastReceivedMs === null
      ? t`${id} 还没收到行情（${what}）`
      : t`${id} 行情断了（${what}，最后一次 ${formatTimeOrDateTime(feed.lastReceivedMs)}）`
  return blocked ? t`${fact}，不会开新仓；止损和减仓照常` : fact
}

function feedName(waitingFor: string): string {
  const at = waitingFor.indexOf(':')
  const kind = waitingFor.slice(0, at)
  const target = waitingFor.slice(at + 1)
  if (kind === 'bar') return t`K 线 ${target}`
  if (kind === 'funding') return t`资金费 ${target}`
  return waitingFor
}

export interface AttentionItem {
  key: string
  text: string
  /** 事情发生的时刻；引擎没给就是 null（状态类的事实是眼下的，不带时刻）。 */
  at: number | null
  /** 能定位到的实例；实例列表里没有这个实例时是 null，不给「查看」。 */
  instanceId: string | null
  /** 上次平仓没平完：这一件带「平仓并停止」。 */
  closeAgain?: boolean
  /** 整段显示、不按三行折叠：引擎给的说明里「下一步怎么办」可能在后面。 */
  full?: boolean
}

/**
 * 只有网关拒单可以收起。其余一律算要紧的，认不得的新类型也算：引擎说明、计划报错里会带「撤单超时没停成」这类话。
 * 「没挂场上保护止损」看引擎的 by_design：明说本来就不设的（如定投、一篮子）可以收起，其余连同缺这个字段的都要紧。
 */
const FOLDABLE = /^(reject|no-stop-design):/

/** 要紧的排前面，各自保持原顺序；收起时只收能收的，要紧的一件不收。 */
export function bySeverity(items: readonly AttentionItem[]): { severe: AttentionItem[]; info: AttentionItem[] } {
  return {
    severe: items.filter((item) => !FOLDABLE.test(item.key)),
    info: items.filter((item) => FOLDABLE.test(item.key)),
  }
}

/** 一件事一行；同一实例的多次拒单、同一动作的多次失败并成一行，写次数和最近一次。 */
export function attentionItems(
  snapshot: EngineSnapshot,
  records: Record<string, EngineInstanceRecord>,
  rejects: readonly EngineOrderRejectRecord[],
): AttentionItem[] {
  const known = new Set(snapshot.instances.map((item) => item.id))
  const locate = (id: string) => (known.has(id) ? id : null)
  const items: AttentionItem[] = []

  const { halted } = snapshot.engine
  if (halted) items.push({ key: 'halted', text: t`引擎停住了：${halted}`, at: null, instanceId: null })

  const gate = snapshot.engine.drawdownGate
  if (gate?.status === 'stopped' || gate?.status === 'warn') {
    const what = gate.status === 'stopped' ? t`账户回撤到停止线，已停止加仓；减仓和止损照常` : t`账户回撤到警戒线`
    const pct = gate.drawdownPct
    items.push({
      key: 'drawdown',
      text: pct === null ? what : t`${what}（当前回撤 ${pct}%）`,
      at: gate.at,
      instanceId: null,
    })
  }

  for (const instance of snapshot.instances) {
    const id = instance.id
    const { state, drawdown } = instance
    if (instance.closeUnfinished)
      items.push({
        key: `close:${id}`,
        text: t`${id} 上次平仓没平完，请再点一次`,
        at: null,
        instanceId: id,
        closeAgain: true,
      })
    if (runsLoose(instance, records[id])) {
      const what = records[id]!.limitsMissing!.map(limitGapText).join(t`；`)
      items.push({ key: `limits:${id}`, text: t`${id} 限额没落实，还没停下：${what}`, at: null, instanceId: id })
    }
    const note = instance.note
    if (state === 'error')
      items.push({
        key: `state:${id}`,
        text: note ? t`${id} 出错了：${note}` : t`${id} 出错了`,
        at: null,
        instanceId: id,
        ...(note ? { full: true } : {}),
      })
    if (state === 'risk_paused')
      items.push({ key: `state:${id}`, text: t`${id} 回撤到线，已暂停`, at: null, instanceId: id })
    // 回撤线：锁着或算不出盈亏时引擎只许减仓，原因照引擎写的给。
    const why = drawdown?.reason
    if (drawdown?.tripped || why) {
      const what = drawdown?.tripped ? t`${id} 回撤到线，只许减仓` : t`${id} 只许减仓`
      items.push({ key: `drawdown:${id}`, text: why ? t`${what}：${why}` : what, at: null, instanceId: id, full: true })
    }
    for (const { instrumentId, byDesign, text: note } of noStopLines(instance))
      items.push({
        key: `${byDesign ? 'no-stop-design' : 'no-stop'}:${id}:${instrumentId}`,
        text: t`${id}：${note}`,
        at: null,
        instanceId: id,
        full: true,
      })
    // 引擎给的话原样带上，前面只加实例名。
    if (note && state !== 'error')
      items.push({ key: `note:${id}`, text: t`${id}：${note}`, at: null, instanceId: id, full: true })
  }

  snapshot.strategies.forEach((strategy, index) => {
    const count = strategy.errors.length
    if (count === 0) return
    const id = strategy.strategyId
    const message = strategy.errors[count - 1]
    items.push({
      key: `plan:${index}`,
      text: t`${id} 的计划报错 ${count} 条：${message}`,
      at: null,
      instanceId: locate(id),
    })
  })

  const trading = snapshot.strategies.filter(
    (strategy) => snapshot.instances.find((item) => item.id === strategy.strategyId)?.state !== 'stopped',
  )
  // 旧引擎不带这几个字段：不能当成行情正常。整台引擎一行。
  if (trading.some((strategy) => strategy.dataFeeds === undefined && strategy.canOpen === undefined))
    items.push({ key: 'data-unreported', text: t`引擎没有报告行情状态，请更新引擎`, at: null, instanceId: null })

  trading.forEach((strategy, index) => {
    const id = strategy.strategyId
    const text = dataText(strategy)
    if (text) items.push({ key: `data:${index}`, text, at: null, instanceId: locate(id) })
  })

  // 服务给的拒单新的在前，每个实例第一次见到的就是最近一笔。
  for (const [id, mine] of groupBy(rejects, (reject) => reject.instance)) {
    const count = mine.length
    const check = orderCheckName(mine[0].check)
    const reason = mine[0].reason
    items.push({
      key: `reject:${id}`,
      text: t`${id} 有 ${count} 笔下单被网关拒，最近拦在${check}：${reason}`,
      at: mine[0].at,
      instanceId: locate(id),
    })
  }

  const failed = (recentInterventions(snapshot) ?? []).filter((row) => row.outcome === 'failed')
  // 干预记录不带实例名，定位不到；它的 reason 是人填的理由，不是失败原因，不写进这一行。
  for (const [key, mine] of groupBy(failed, (row) => `${row.action}:${row.source}`)) {
    const count = mine.length
    const action = interventionActionName(mine[0].action)
    const source = interventionSourceName(mine[0].source)
    items.push({
      key: `intervention:${key}`,
      text: t`${source}发的「${action}」失败 ${count} 次，见干预记录`,
      at: mine[0].recordedAt,
      instanceId: null,
    })
  }

  return items
}

export interface HeldPosition {
  position: EnginePosition
  /** 引擎的浮动盈亏按品种取（k-atana snapshot.py）：同品种有多条持仓时是品种合计，不能算成这一条的。 */
  sharedInstrument: boolean
}

export function heldPositions(snapshot: EngineSnapshot, instanceId: string): HeldPosition[] {
  const perInstrument = groupBy(snapshot.positions, (position) => position.instrumentId)
  return snapshot.positions
    .filter((position) => position.strategyId === instanceId)
    .map((position) => ({ position, sharedInstrument: perInstrument.get(position.instrumentId)!.length > 1 }))
}

/** 实例的品种上有不在它名下的持仓（重启对账接回来的记在 EXTERNAL 名下）：它名下没有时不能写「空仓」。 */
export function heldElsewhere(snapshot: EngineSnapshot, instanceId: string, symbols: readonly string[]): boolean {
  return snapshot.positions.some(
    (position) => position.strategyId !== instanceId && symbols.includes(position.instrumentId),
  )
}

/** 用户回答前看到的事实：每条仓的品种、带方向的数量、账户、是不是实盘。 */
export interface ClaimView {
  legs: (NonNullable<EngineInstance['unclaimed']>[number] & { account: string; live: boolean })[]
  /** 引擎眼下接不接认领指令。 */
  claimable: boolean
}

/**
 * 引擎只在这几个状态接认领指令（k-atana snapshot.INSTANCE_TRANSITIONS）。看引擎报的原状态：服务的「风控暂停」
 * 在引擎那边是 paused，认领照收。
 */
const CLAIM_STATES: ReadonlySet<string> = new Set(['running', 'paused', 'entries_stopped'])

/** 账户与实盘逐条看引擎给的；没给是不是实盘的按实盘说。 */
export const claimView = (instance: EngineInstance): ClaimView => ({
  legs: (instance.unclaimed ?? []).map((leg) => ({
    ...leg,
    account: leg.account || instance.account,
    live: leg.live !== false,
  })),
  claimable: CLAIM_STATES.has(instance.state),
})

/** 均价不算：它变了，回答接管的还是同样的仓。 */
const signature = ({ legs }: ClaimView) =>
  JSON.stringify(legs.map((leg) => JSON.stringify([leg.instrumentId, leg.quantity, leg.account, leg.live])).sort())

export const sameClaim = (a: ClaimView, b: ClaimView) => signature(a) === signature(b)

export interface ClaimAnswer {
  /** 用户看过的那一份；眼下的对不上就不发。 */
  seen: ClaimView
  /** 接管的确认框开着。 */
  confirming: boolean
  pending: boolean
  /** 引擎或服务没答应时的原话；在用户重新看过之前不能再回答。 */
  error: string | null
}

function createClaims(store: EngineStore) {
  let answers: ReadonlyMap<string, ClaimAnswer> = new Map()
  const listeners = new Set<() => void>()
  const publish = (next: ReadonlyMap<string, ClaimAnswer>) => {
    answers = next
    for (const listener of listeners) listener()
  }
  const patch = (id: string, change: Partial<ClaimAnswer>) => {
    const old = answers.get(id)
    if (old) publish(new Map(answers).set(id, { ...old, ...change }))
  }
  /** 用户看到并认下眼前这一份。 */
  const acknowledge = (id: string, seen: ClaimView) => {
    const pending = answers.get(id)?.pending ?? false
    const confirming = answers.get(id)?.confirming ?? false
    publish(new Map(answers).set(id, { seen, confirming, pending, error: null }))
  }
  const forget = (id: string) => {
    const next = new Map(answers)
    if (next.delete(id)) publish(next)
  }
  return {
    get: () => answers,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    acknowledge,
    /** 第一次摆到用户眼前时记下；之后变了不自动跟。 */
    see(id: string, view: ClaimView) {
      if (!answers.has(id)) acknowledge(id, view)
    },
    confirm: (id: string) => patch(id, { confirming: true }),
    cancel: (id: string) => patch(id, { confirming: false }),
    forget,
    /** 不在待认领里的实例忘掉；确认框开着的、发着的、被拒的留着，好说明出了什么事。 */
    prune(waiting: readonly string[]) {
      const kept = [...answers].filter(
        ([id, answer]) => answer.confirming || answer.pending || answer.error !== null || waiting.includes(id),
      )
      if (kept.length !== answers.size) publish(new Map(kept))
    },
    /**
     * 发之前拿最新一帧和用户看过的比，快照过期或对不上就不发。
     * 指令里带的是用户看过的那一份仓，引擎拿它再和场上比（k-atana #3862）。
     * 只记发送中和失败原因；仓从列表里消失只认下一帧快照。
     */
    async answer(command: EngineClaimCommand, id: string) {
      const answer = answers.get(id)
      const state = store.get()
      if (!answer || answer.pending || answer.error !== null || !engineCurrent(state, Date.now())) return
      const instance = state.view!.snapshot!.instances.find((item) => item.id === id)
      if (!instance?.unclaimed?.length) return
      const latest = claimView(instance)
      if (!latest.claimable || !sameClaim(answer.seen, latest)) return
      patch(id, { pending: true, confirming: false })
      const positions = answer.seen.legs.map(({ instrumentId, quantity }) => ({ instrumentId, quantity }))
      const result = await store.claim(command, id, positions)
      if (result.ok) return forget(id)
      patch(id, { pending: false, error: result.message })
      // 被拒多半是场上和这一帧不一样了：重新订阅，立刻拿服务眼下的视图。
      store.retry()
    },
  }
}

const claims = new WeakMap<EngineStore, ReturnType<typeof createClaims>>()

/** 按引擎连接存：切走视图再回来，看过的那一份和失败原因还在。 */
export function claimsFor(store: EngineStore) {
  let mine = claims.get(store)
  if (!mine) claims.set(store, (mine = createClaims(store)))
  return mine
}

/** 引擎的帧眼下能不能当现状看：连着、没过时、协议对得上。 */
export function engineCurrent(state: EngineState, now: number): boolean {
  return !state.code && !!state.view?.snapshot && !state.view.protocolMismatch && engineFresh(state.view, now)
}
