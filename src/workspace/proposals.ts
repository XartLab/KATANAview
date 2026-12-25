// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { createStore } from '@tanstack/react-store'
import { parseAgentKey, type AgentKind, type Resource } from '../connections/agent/agent-permissions'
import type { MarginChangeInput as MarginChange, PendingExecution, PendingOrder } from '@katanaview/market/wire/trading'
import type { Batch } from '@katanaview/ledger'
import { log } from '../logging/log'
import type { ActionResult } from '../panels/kit/types'

// 待确认（决策记录 0018）：权限为「先问」的 Agent 调用不立刻执行，进这里等人点接受 / 拒绝。
// 订单（Gateway 的待确认订单，0016）和台账补录（待确认批次，0014）各存各的，接受的逻辑也不同（订单接受时要把锁、账户、场所重新校验；
// 批次已经落在台账里）；这里只存其余的动作（改面板、自选、告警，开账户 / 加品种 / 写备注）。三处对外读成同一种 PendingItem，
// 界面的待确认入口和 #267 的建议卡片都只画它。
// 只放内存，刷新就没了（同 Gateway 的待确认订单）。

export const MAX_PROPOSALS = 50

/**
 * 待确认放多久没人处理就自动撤回（TSP H04）：起步值 10 分钟（待定，用户在 #2378 里给的起步值；没有我们自己的实测，测量票 #2384）。
 * 参照：TSP 的动作确认卡是「拒绝或 120 秒超时自动取消」（docs/parity/tsp.md H04）；那是对话里的确认卡，我们的待确认队列要人切回来看，所以放宽。
 * 只撤动作（见 stalePending）；订单有服务端的 1 小时过期（决策记录 0029 第 6 节），台账补录留给人。测量票 #2384：人处理一条待确认从提交到点下去的耗时分布，据此定。
 */
export const PENDING_TIMEOUT_MS = 10 * 60_000

/**
 * 这些待确认里，等了不短于 timeoutMs 还没人处理的（按 PendingItem 的 id）。已处理的、没到点的不算。
 * 只算动作：订单的过期归服务端（决策记录 0029 第 6 节，1 小时）；台账补录是会计记录，批次本来就存在台账里、刷新不丢，
 * 自动去掉它比丢一个放内存里的动作重得多，也没有地方写超时原因，留给人处理（#2378 审查）。
 */
export const stalePending = (items: readonly PendingItem[], now: number, timeoutMs = PENDING_TIMEOUT_MS): string[] =>
  items
    .filter((item) => item.kind === 'action' && item.state === 'pending' && now - item.submittedAt >= timeoutMs)
    .map((item) => item.id)

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 授权键是机器键，不随界面语言变；显示用的名字另经 t 翻
const UNKNOWN_AGENT_KEY = 'other:未知'

/** 三处待确认读成同一个形状。#267 的依据、驳回理由、采纳统计都往这个形状上加字段。 */
export type PendingItem = {
  /** 全局唯一：<kind>:<来源里的 id>。 */
  id: string
  kind: 'action' | 'order' | 'batch'
  op?: string
  running?: boolean
  /** Agent 的授权键（kind:name）。 */
  agent: string
  agentName: string
  agentKind: AgentKind
  /** 哪项资源的「先问」产生的。 */
  resource: Resource
  /** 一句话：Agent 想做什么（卡片的标题）。 */
  summary: string
  /** 完整输入，卡片展开看；MCP 的规矩是确认前先让用户看到输入。 */
  detail: unknown
  /** Agent 写的理由。 */
  note: string
  /** Agent 读过的外部内容（数据集编号，#713）：有就是因为它才进待确认的，卡片上写出原因。 */
  external?: string[]
  submittedAt: number
  state: 'pending' | 'accepted' | 'rejected'
  /** 接受后的结果，或拒绝的原因。 */
  outcome: string
  decidedAt: number | null
}

type Proposal = {
  id: string
  agent: string
  session: string | null
  resource: Resource
  op: string
  summary: string
  detail: unknown
  note: string
  external?: string[]
  submittedAt: number
  /** running：人接受了、结果还没到（run 返回的 Promise 在等，切工作区要先拿锁）；这期间拒绝与权限收回都不动它。 */
  state: PendingItem['state'] | 'running'
  outcome: string
  decidedAt: number | null
}

export type ProposalInput = {
  agent: string
  session?: string
  resource: Resource
  /** 调用名（panels.exec、watchlist 等），给日志看。 */
  op: string
  summary: string
  detail: unknown
  note?: string
  /** Agent 读过的外部内容（#713）。 */
  external?: string[]
  /** 人接受时执行：返回执行的结果；要等一会儿才知道成没成的（切工作区要先拿到锁）返回 Promise。 */
  run: () => ActionResult | Promise<ActionResult>
}

export type ProposalsState = { items: Proposal[]; version: number }

export function createProposals(options: { now?: () => number; newId?: () => string } = {}) {
  const now = options.now ?? Date.now
  const newId = options.newId ?? (() => crypto.randomUUID().slice(0, 8))
  const store = createStore<ProposalsState>({ items: [], version: 0 })
  // 要执行的闭包不放进状态（状态要能原样读出来 / 导出）。
  const runners = new Map<string, ProposalInput['run']>()

  const set = (items: Proposal[]) => store.setState((state) => ({ items, version: state.version + 1 }))
  const patch = (id: string, change: Partial<Proposal>) =>
    set(store.state.items.map((item) => (item.id === id ? { ...item, ...change } : item)))

  function submit(input: ProposalInput): { ok: true; id: string } | { ok: false; message: string } {
    if (store.state.items.filter((item) => item.state === 'pending').length >= MAX_PROPOSALS)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 只经 gate 作为 Refused(queue-full) 回给 Agent（协议文字），不随界面语言变
      return { ok: false, message: `待确认的最多 ${MAX_PROPOSALS} 条，先处理掉一些` }
    const id = `a-${newId()}`
    const item: Proposal = {
      id,
      agent: input.agent,
      session: input.session ?? null,
      resource: input.resource,
      op: input.op,
      summary: input.summary,
      detail: structuredClone(input.detail),
      note: input.note ?? '',
      ...(input.external?.length ? { external: [...input.external] } : {}),
      submittedAt: now(),
      state: 'pending',
      outcome: '',
      decidedAt: null,
    }
    runners.set(id, input.run)
    // 已处理的只留最近一些，免得越攒越多。
    set([...store.state.items, item].slice(-MAX_PROPOSALS * 2))
    return { ok: true, id }
  }

  /**
   * 人接受：现在才执行；执行失败（目标已经没了、校验不过）记成拒绝并写明原因。
   * 执行要等一会儿才有结果的（run 返回 Promise），先记成 running、结果到了再记；这期间闭包已经拿掉，同一条不会被接受两次，
   * reject / rejectWhere 只认 pending，不会先记成拒绝、结果到了又改成接受（PR #2298 审查）。
   */
  function accept(id: string): ActionResult | Promise<ActionResult> {
    const item = store.state.items.find((entry) => entry.id === id)
    const run = runners.get(id)
    if (!item || item.state !== 'pending' || !run) return { ok: false, message: t`没有这条待确认` }
    runners.delete(id)
    patch(id, { state: 'running' })
    const thrown = (error: unknown): ActionResult => ({
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    })
    const settle = (result: ActionResult): ActionResult => {
      patch(id, {
        state: result.ok ? 'accepted' : 'rejected',
        outcome: result.ok ? (result.message ?? t`已执行`) : result.message,
        decidedAt: now(),
      })
      if (!result.ok) log.warn('agent', `待确认的动作没能执行（${item.summary}）：${result.message}`)
      return result
    }
    let result: ActionResult | Promise<ActionResult>
    try {
      result = run()
    } catch (error) {
      return settle(thrown(error))
    }
    return result instanceof Promise ? result.then(settle, (error: unknown) => settle(thrown(error))) : settle(result)
  }

  function reject(id: string, reason = t`人拒绝了`): ActionResult {
    const item = store.state.items.find((entry) => entry.id === id)
    if (item?.state === 'running') return { ok: false, message: t`已经接受了，正在执行` }
    if (!item || item.state !== 'pending') return { ok: false, message: t`没有这条待确认` }
    runners.delete(id)
    patch(id, { state: 'rejected', outcome: reason, decidedAt: now() })
    return { ok: true }
  }

  /** 权限收回时：这个 Agent 在这些资源上还在等的，一并标成拒绝。返回处理了几条。 */
  function rejectWhere(agent: string, resources: readonly Resource[], reason: string): number {
    const hit = store.state.items.filter(
      (item) => item.state === 'pending' && item.agent === agent && resources.includes(item.resource),
    )
    if (hit.length === 0) return 0
    for (const item of hit) runners.delete(item.id)
    const ids = new Set(hit.map((item) => item.id))
    set(
      store.state.items.map((item) =>
        ids.has(item.id) ? { ...item, state: 'rejected' as const, outcome: reason, decidedAt: now() } : item,
      ),
    )
    return hit.length
  }

  function reportProgress(id: string, outcome: string) {
    if (store.state.items.some((item) => item.id === id && item.state === 'running')) patch(id, { outcome })
  }

  return { store, submit, accept, reject, rejectWhere, reportProgress }
}

/** 订单的一句话：买入 0.01 SIM1USDT-PERP.SIM（限价 100.5，止盈 102，止损 99）。 */
export function orderSummary(order: PendingOrder): string {
  const { request } = order
  const { price, stopPrice, takeProfit, stopLoss } = request
  const extras = [
    price ? t`限价 ${price}` : '',
    stopPrice ? t`触发 ${stopPrice}` : '',
    takeProfit ? t`止盈 ${takeProfit}` : '',
    stopLoss ? t`止损 ${stopLoss}` : '',
  ].filter(Boolean)
  const side = request.side === 'buy' ? t`买入` : request.side === 'sell' ? t`卖出` : String(request.side)
  const joined = extras.join(t`，`)
  const detail = extras.length ? t`（${joined}）` : ''
  return `${side} ${request.qty} ${request.instrument}${detail}`
}

/** 改杠杆 / 改保证金模式的一句话：SIM1USDT-PERP.SIM 杠杆改成 10x。 */
export function marginSummary(change: MarginChange): string {
  const { instrument } = change
  if (change.kind === 'leverage') {
    const { leverage } = change
    return t`${instrument} 杠杆改成 ${leverage}x`
  }
  const mode = change.mode === 'cross' ? t`全仓` : t`逐仓`
  return t`${instrument} 保证金模式改成${mode}`
}

const batchActionText = (type: string): string => {
  switch (type) {
    case 'trade.add':
      return t`补录成交`
    case 'order.add':
      return t`补录委托`
    case 'cashflow.add':
      return t`补录资金流水`
    case 'import.commit':
      return t`导入成交`
    default:
      return type
  }
}

/** 把三处待确认合成一张列表（最新的在前）。 */
export function collectPending(
  proposals: readonly Proposal[],
  orders: readonly PendingExecution[],
  batches: readonly Batch[],
): PendingItem[] {
  const who = (key: string) => {
    const { kind, name } = parseAgentKey(key)
    return { agent: key, agentName: name, agentKind: kind }
  }
  const items: PendingItem[] = [
    ...proposals.map((item): PendingItem => ({
      id: `action:${item.id}`,
      kind: 'action',
      ...(item.op === 'execution.requestPaperCycle' ? { op: item.op, running: item.state === 'running' } : {}),
      ...who(item.agent),
      resource: item.resource,
      summary: item.summary,
      detail: item.detail,
      note: item.note,
      ...(item.external ? { external: item.external } : {}),
      submittedAt: item.submittedAt,
      // 接受了、结果还没到的在界面上仍算等着的：没有结果之前不进「最近处理的」。
      state: item.state === 'running' ? 'pending' : item.state,
      outcome: item.outcome,
      decidedAt: item.decidedAt,
    })),
    ...orders.map((item): PendingItem => ({
      id: `order:${item.id}`,
      kind: 'order',
      ...who(item.agent),
      resource: 'orders',
      summary: item.kind === 'margin' ? marginSummary(item.change) : orderSummary(item),
      detail: item.kind === 'margin' ? item.change : item.request,
      note: item.note,
      submittedAt: item.submittedAt,
      // expired（入队 1 小时没人处理，决策记录 0029 第 6 节）在待确认里当作已拒绝，原因写在 outcome 里
      state: item.state === 'expired' ? 'rejected' : item.state,
      outcome: item.outcome,
      decidedAt: null,
    })),
    // 批次只有 pending 是「在等」；接受后是 applied、拒绝是 rejected、撤销是 undone，这里只列出等着的。
    ...batches
      .filter((batch) => batch.origin === 'agent' && batch.state === 'pending')
      .map((batch): PendingItem => {
        const action = batchActionText(batch.actionType)
        const { added } = batch
        return {
          id: `batch:${batch.id}`,
          kind: 'batch',
          ...who(batch.agent ?? UNKNOWN_AGENT_KEY),
          ...(batch.agent ? {} : { agentName: t`未知` }),
          resource: 'ledgerWrite',
          summary: t`${action} ${plural(added, { other: '# 条' })}`,
          detail: { batchId: batch.id, accountId: batch.accountId, added: batch.added, skipped: batch.skipped },
          note: '',
          submittedAt: batch.time,
          state: 'pending',
          outcome: '',
          decidedAt: null,
        }
      }),
  ]
  return items.sort((a, b) => b.submittedAt - a.submittedAt)
}
