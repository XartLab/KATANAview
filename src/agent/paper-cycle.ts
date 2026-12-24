// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Account, Order } from '@katanaview/ledger'
import { readCapabilities } from '../connections/connect/connection-capabilities'
import type { ConsoleController } from '../workspace/store'
import type { OpContext } from './ops'

const active = new WeakSet<ConsoleController>()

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
  { controller, agent, proposalId }: OpContext,
  account: string,
  instrument: string,
  qty: string,
  price: string,
) {
  const { execution, ledger, proposals } = controller
  const plan = proposals.store.state.items.find((item) => item.id === proposalId)
  const decimal = (v: string) =>
    typeof v === 'string' && /^(0|[1-9]\d*)(\.\d+)?$/.test(v) && Number.isFinite(Number(v)) && Number(v) > 0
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
    !paperAccount(controller, account) ||
    active.has(controller)
  ) {
    return { ok: false, message: t`计划无效、未确认或已有模拟交易运行中` }
  }
  const receipt: string[] = []
  const read = () => ledger.queryAll({ kind: 'orders', account, instrument }) as Order[]
  const before = new Set(read().map((o) => o.id))
  const ours = new Set<string>()
  const held = () =>
    execution.positions(account).find((p) => p.instrument === instrument && p.accountId === account)?.qty ?? '0'
  const report = (message: string) => proposals.reportProgress(proposalId, [...receipt, message].join('\n'))
  const stop = () => new Error(t`账户、授权、行情或交易连接已变化`)
  const healthy = () => {
    const state = execution.store.state
    const grant = controller.agentGrant(agent)
    return (
      state.connected &&
      state.ledgerSynced &&
      !state.locked &&
      grant?.levels.orders === 'ask' &&
      grant.levels.tradeRead === 'allow' &&
      readCapabilities(controller).some((c) => c.venues.includes('OKX') && c.market.state === 'connected')
    )
  }
  let interrupted = false
  const guard = () => {
    if (interrupted || !healthy() || !paperAccount(controller, account)) throw stop()
    const rows = read()
    if (rows.some((o) => !ours.has(o.id) && (!before.has(o.id) || o.state === 'working' || o.state === 'partial')))
      throw new Error(t`该品种有其他委托`)
    return rows
  }
  const requireQty = (value: string) => {
    if (held() !== value) throw new Error(t`持仓不符，请核对仓位`)
  }
  const waitFor = (id: string, target: 'working' | 'canceled' | 'filled', expected: string) =>
    new Promise<Order>((resolve, reject) => {
      // 等台账推送的窗口与执行客户端断线重连窗口一致。超时不补发。
      const timer = setTimeout(() => finish(new Error(t`等待台账回执超时`)), 8000)
      const onLedger = ledger.store.subscribe(check)
      const onState = execution.store.subscribe(check)
      function finish(value: Order | Error) {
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
          if (
            row.accountId !== account ||
            row.instrument !== instrument ||
            row.qty !== qty ||
            row.state === 'partial' ||
            (target !== 'filled' && Number(row.filledQty) !== 0)
          )
            throw new Error(t`委托变化或意外成交`)
          if (row.state !== target) {
            if (row.state === 'working') return
            throw new Error(t`委托状态异常：${row.state}`)
          }
          if (target === 'filled' && (row.filledQty !== qty || !row.avgPrice)) throw new Error(t`成交数量不符`)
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
    requireQty(sell ? qty : '0')
    const result = await execution.place({
      account,
      instrument,
      side: sell ? 'sell' : 'buy',
      type,
      qty,
      ...(type === 'limit' ? { price } : {}),
      ...(sell ? { reduceOnly: true } : {}),
      comment: `${agent} · ${proposalId}`,
    })
    if (!result.ok) throw new Error(result.message)
    if (!result.id || before.has(result.id) || ours.has(result.id)) throw new Error(t`委托回执异常`)
    ours.add(result.id)
    return result.id
  }
  active.add(controller)
  const sub = execution.store.subscribe(() => {
    if (!healthy()) interrupted = true
  })
  try {
    report(t`① 等待挂单`)
    const limit = await place('limit')
    await waitFor(limit, 'working', '0')
    receipt.push(t`① 已挂单 · ${qty} @ ${price} · ${limit}`)
    report(t`② 等待撤单`)
    const open = guard().find((o) => o.id === limit)
    requireQty('0')
    if (open?.state !== 'working' || Number(open.filledQty) !== 0) throw new Error(t`委托变化或意外成交`)
    const cancel = await execution.cancel(limit)
    if (!cancel.ok) throw new Error(cancel.message)
    await waitFor(limit, 'canceled', '0')
    receipt.push(t`② 已撤单 · 成交 0 · ${limit}`)
    report(t`③ 等待买入成交`)
    const buy = await waitFor(await place('market'), 'filled', qty)
    receipt.push(t`③ 买入成交 · ${buy.filledQty} @ ${buy.avgPrice ?? '—'} · ${buy.id}`)
    report(t`④ 等待平仓成交`)
    const sell = await waitFor(await place('market', true), 'filled', '0')
    receipt.push(t`④ 已平仓 · ${sell.filledQty} @ ${sell.avgPrice ?? '—'} · ${sell.id}`)
    return { ok: true, message: receipt.join('\n') }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { ok: false, message: [...receipt, t`已停止 · ${reason}。请核对委托和仓位。`].join('\n') }
  } finally {
    sub.unsubscribe()
    active.delete(controller)
  }
}
