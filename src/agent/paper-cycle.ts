// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { normalize, parseDec, type Account, type Order } from '@katanaview/ledger'
import { readCapabilities, subscribeCapabilities } from '../connections/connect/connection-capabilities'
import type { ConsoleController } from '../workspace/store'

type PaperCycleContext = {
  controller: ConsoleController
  agent: string
  proposalId?: string
  invalidated?: boolean
}

const active = new WeakSet<ConsoleController>()
const once = { resendOnDisconnect: false }
const stop = () => new Error(t`账户、授权、行情或交易连接已变化`)

function authorized(controller: ConsoleController, agent: string) {
  const grant = controller.agentGrant(agent)
  return grant?.levels.orders === 'ask' && grant.levels.tradeRead === 'allow'
}

function marketReady(controller: ConsoleController) {
  return readCapabilities(controller).some((c) => c.venues.includes('OKX') && c.market.state === 'connected')
}

function executionReady(controller: ConsoleController) {
  const state = controller.execution.store.state
  return state.connected && state.ledgerSynced && !state.locked
}

function watchCycle(controller: ConsoleController, agent: string, interrupt: () => void) {
  let permissions = controller.store.state.prefs.agentPermissions
  const prefs = controller.store.subscribe((state) => {
    if (permissions === state.prefs.agentPermissions) return
    permissions = state.prefs.agentPermissions
    if (!authorized(controller, agent)) interrupt()
  })
  const execution = controller.execution.store.subscribe(() => {
    if (!executionReady(controller)) interrupt()
  })
  const market = subscribeCapabilities(controller, () => {
    if (!marketReady(controller)) interrupt()
  })
  return () => {
    prefs.unsubscribe()
    execution.unsubscribe()
    market()
  }
}

export function watchPendingPaperCycle(ctx: PaperCycleContext, id: string) {
  const unwatch = watchCycle(ctx.controller, ctx.agent, () => {
    ctx.invalidated = true
  })
  const subscription = ctx.controller.proposals.store.subscribe((state) => {
    if (state.items.some((item) => item.id === id && item.state === 'pending')) return
    unwatch()
    subscription.unsubscribe()
  })
}

function paperAccount(controller: ConsoleController, id: string) {
  return (controller.ledger.queryAll({ kind: 'accounts' }) as Account[]).find(
    (a) => a.id === id && a.source === 'paper' && a.paper?.market === 'crypto' && a.positionMode !== 'hedge',
  )
}

export function paperCycleSummary(
  controller: ConsoleController,
  id: string,
  instrument: string,
  qty: string,
  price: string,
) {
  const account = paperAccount(controller, id)?.name ?? id
  return {
    summary: t`模拟盘 · ${account} · ${instrument} · ${qty}`,
    note: t`① 限价 ${price} 买入 → ② 未成交撤单 → ③ 市价买入 ${qty} → ④ 只减仓卖出 ${qty}。只运行一次，异常停止，已发委托可能仍有效。`,
  }
}

export async function runPaperCycle(
  { controller, agent, proposalId, invalidated }: PaperCycleContext,
  account: string,
  instrument: string,
  qty: string,
  price: string,
) {
  const { execution, ledger, proposals } = controller
  if (invalidated) return { ok: false, message: stop().message }
  const plan = proposals.store.state.items.find((item) => item.id === proposalId)
  const decimal = (v: string) => typeof v === 'string' && /^(0|[1-9]\d*)(\.\d+)?$/.test(v) && parseDec(v)?.gt(0)
  if (
    !proposalId ||
    plan?.state !== 'running' ||
    plan.agent !== agent ||
    plan.op !== 'execution.requestPaperCycle' ||
    JSON.stringify(plan.detail) !== JSON.stringify([account, instrument, qty, price]) ||
    typeof account !== 'string' ||
    typeof instrument !== 'string' ||
    !/^(?:[A-Z0-9]+)USDT\.OKX$/.test(instrument) ||
    !decimal(qty) ||
    !decimal(price) ||
    !authorized(controller, agent) ||
    !paperAccount(controller, account) ||
    active.has(controller)
  ) {
    return { ok: false, message: t`计划无效、未确认或已有模拟交易运行中` }
  }
  // 确认内容仍逐字核对。台账按规范化十进制存储，数量与限价要按同一口径比较。
  const quantity = normalize(qty)!
  const limitPrice = normalize(price)!
  const receipt: string[] = []
  const read = () => ledger.queryAll({ kind: 'orders', account, instrument }) as Order[]
  const before = new Set(read().map((o) => o.id))
  const ours = new Set<string>()
  const held = () =>
    normalize(
      execution.positions(account).find((p) => p.instrument === instrument && p.accountId === account)?.qty ?? '0',
    )
  const report = (message: string) => proposals.reportProgress(proposalId, [...receipt, message].join('\n'))
  let interrupted = false
  let expired = false
  let interruptWait: (() => void) | undefined
  // 指令可能已经到达网关。中断只结束本计划的等待，台账仍接收迟到的回报。
  const awaitReply = <T>(send: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      interruptWait = () => reject(new Error(t`连接或授权已变化，已发指令结果待核实`))
      send().then(resolve, reject)
    })
  const guard = () => {
    if (
      interrupted ||
      !authorized(controller, agent) ||
      !executionReady(controller) ||
      !marketReady(controller) ||
      !paperAccount(controller, account)
    )
      throw stop()
    const rows = read()
    if (rows.some((o) => !ours.has(o.id) && (!before.has(o.id) || o.state === 'working' || o.state === 'partial')))
      throw new Error(t`该品种有其他委托`)
    return rows
  }
  const requireQty = (value: string) => {
    if (held() !== value) throw new Error(t`持仓不符，请核对仓位`)
  }
  const verifyOrder = (row: Order, type: 'limit' | 'market', side: 'buy' | 'sell') => {
    if (
      row.accountId !== account ||
      row.instrument !== instrument ||
      row.side !== side ||
      row.type !== type ||
      normalize(row.qty) !== quantity ||
      (type === 'limit' && normalize(row.price) !== limitPrice) ||
      row.state === 'partial' ||
      (row.state !== 'filled' && normalize(row.filledQty) !== '0')
    )
      throw new Error(t`委托变化或意外成交`)
  }
  const waitFor = (id: string, target: 'working' | 'canceled' | 'filled', expected: string) =>
    new Promise<Order>((resolve, reject) => {
      // 等台账推送的窗口与执行客户端断线重连窗口一致。超时不补发。
      const timer = setTimeout(() => {
        expired = true
        finish(new Error(t`等待台账回执超时`))
      }, 8000)
      const onLedger = ledger.store.subscribe(check)
      const onState = execution.store.subscribe(check)
      interruptWait = () => finish(stop())
      function finish(value: Order | Error) {
        interruptWait = undefined
        clearTimeout(timer)
        onLedger.unsubscribe()
        onState.unsubscribe()
        if (value instanceof Error) reject(value)
        else resolve(value)
      }
      function check() {
        try {
          const row = guard().find((o) => o.id === id)
          if (!row) return
          verifyOrder(
            row,
            target === 'filled' ? 'market' : 'limit',
            target === 'filled' && expected === '0' ? 'sell' : 'buy',
          )
          if (row.state !== target) {
            if (row.state === 'working') return
            throw new Error(t`委托状态异常：${row.state}`)
          }
          if (target === 'filled' && (normalize(row.filledQty) !== quantity || !row.avgPrice))
            throw new Error(t`成交数量不符`)
          if (held() !== expected) return
          finish(row)
        } catch (error) {
          finish(error instanceof Error ? error : stop())
        }
      }
      check()
    })
  const place = async (type: 'limit' | 'market', sell = false) => {
    guard()
    requireQty(sell ? quantity : '0')
    const result = await awaitReply(() =>
      execution.place(
        {
          account,
          instrument,
          side: sell ? 'sell' : 'buy',
          type,
          qty,
          ...(type === 'limit' ? { price } : {}),
          ...(sell ? { reduceOnly: true } : {}),
          comment: `${agent} · ${proposalId}`,
        },
        once,
      ),
    )
    if (!result.ok) throw new Error(result.message)
    if (!result.id || before.has(result.id) || ours.has(result.id)) throw new Error(t`委托回执异常`)
    ours.add(result.id)
    return result.id
  }
  active.add(controller)
  const unwatch = watchCycle(controller, agent, () => {
    interrupted = true
    interruptWait?.()
  })
  try {
    report(t`① 等待挂单`)
    const limit = await place('limit')
    await waitFor(limit, 'working', '0')
    receipt.push(t`① 已挂单 · ${qty} @ ${price} · ${limit}`)
    report(t`② 等待撤单`)
    const open = guard().find((o) => o.id === limit)
    requireQty('0')
    if (open?.state !== 'working') throw new Error(t`委托变化或意外成交`)
    verifyOrder(open, 'limit', 'buy')
    const cancel = await awaitReply(() => execution.cancel(limit, once))
    if (!cancel.ok) throw new Error(cancel.message)
    await waitFor(limit, 'canceled', '0')
    receipt.push(t`② 已撤单 · 成交 0 · ${limit}`)
    report(t`③ 等待买入成交`)
    const buy = await waitFor(await place('market'), 'filled', quantity)
    receipt.push(t`③ 买入成交 · ${buy.filledQty} @ ${buy.avgPrice ?? '—'} · ${buy.id}`)
    report(t`④ 等待平仓成交`)
    const sell = await waitFor(await place('market', true), 'filled', '0')
    receipt.push(t`④ 已平仓 · ${sell.filledQty} @ ${sell.avgPrice ?? '—'} · ${sell.id}`)
    return { ok: true, message: receipt.join('\n') }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    // 等成交超时：本计划还挂着的单撤掉，不然停下以后来一笔成交就悄悄买进或卖出。连接或授权变了时不动单，交给人核对
    if (expired && !interrupted) {
      for (const row of read().filter((item) => ours.has(item.id) && item.state === 'working')) {
        const cancel = await awaitReply(() => execution.cancel(row.id, once)).catch(() => null)
        if (cancel?.ok) receipt.push(t`已撤掉没成交的委托 · ${row.id}`)
      }
    }
    return { ok: false, message: [...receipt, t`已停止 · ${reason}。请核对委托和仓位。`].join('\n') }
  } finally {
    unwatch()
    active.delete(controller)
  }
}
