// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { canon, dec, parseDec, type Dec, type Ledger } from '@katanaview/ledger'
import type { ExecutionGateway } from '@katanaview/execution'
import type { PaperTransferResult, TradingOpParams, Rejected } from '@katanaview/market/wire/trading'
import type { TradingStore } from './store.ts'

const KEY = 'katana.paper.transfers.v1'
const amount = z.string().refine((value) => parseDec(value)?.gt(0))
const scope = { from: z.string(), to: z.string(), currency: z.string(), fromReset: z.number(), toReset: z.number() }
const ticket = z.object({ ...scope, id: z.string(), amount })
const record = ticket.extend({
  phase: z.enum(['pending', 'settled', 'reversed']),
  time: z.number(),
  fromBalance: z.string(),
  toBalance: z.string(),
  transit: z.string(),
  entries: z.array(z.string()),
})
const journal = z.object({ checks: z.array(ticket), records: z.array(record) })
type Request = TradingOpParams<'account.paper.transfer'>

const blocked = (): Rejected => ({
  ok: false,
  code: 'locked',
  message: /*i18n*/ { id: 'service.transfer.locked', message: '交易已锁定或账户权限已变动，调拨未执行' },
})
const short = (): Rejected => ({
  ok: false,
  code: 'margin',
  message: /*i18n*/ { id: 'service.transfer.short', message: '可用余额不足或已有报价预占，请重新预检' },
})
const invalid = (): Rejected => ({
  ok: false,
  code: 'invalid',
  message: /*i18n*/ {
    id: 'service.transfer.invalid',
    message: '仅限同币种的不同本机模拟账户，核对金额和最新调拨状态后重试',
  },
})

/** runWrite 使资金流水、调拨阶段与命令回执一起提交。回报有单独的业务编号，跨连接也不能重复入账。 */
export function paperTransfers(
  ledger: Ledger,
  kv: TradingStore['kv'],
  gate: () => ExecutionGateway,
  now: () => number,
) {
  const write = ledger.claimAdapter('paper-transfer')
  function load() {
    const raw = kv.getItem(KEY)
    return journal.parse(raw === null ? { checks: [], records: [] } : JSON.parse(raw))
  }
  function pending(account: string) {
    const last = new Map<string, string>()
    for (const r of load().records) if (r.from === account || r.to === account) last.set(r.id, r.phase)
    return [...last.values()].includes('pending')
  }
  function run({ from, to, currency, step }: Request): PaperTransferResult {
    const a = ledger.accountById(from),
      b = ledger.accountById(to)
    if (
      from === to ||
      !a?.paper ||
      !b?.paper ||
      a.source !== 'paper' ||
      b.source !== 'paper' ||
      a.archivedAt !== null ||
      b.archivedAt !== null ||
      a.currency !== currency ||
      b.currency !== currency
    )
      return invalid()
    const book = load()
    const pair = { from, to, currency, fromReset: a.paper.resets, toReset: b.paper.resets }
    const same = (r: z.infer<typeof ticket>) =>
      r.from === from &&
      r.to === to &&
      r.currency === currency &&
      r.fromReset === pair.fromReset &&
      r.toReset === pair.toReset
    const records = book.records.filter(same)
    if (step.kind === 'history') return { ok: true, records }
    const gateway = gate()
    const available = (id: string) => {
      const margin = gateway.margin.account(id)
      const cash = parseDec(margin?.spotAvailable)
      return margin?.currency === currency &&
        margin.fundsKnown &&
        !margin.reached &&
        margin.priceStoppedAt === null &&
        !margin.missingPrice.length &&
        cash
        ? cash
        : null
    }
    const allowed = (id: string) => {
      const state = gateway.risk.view(id)
      return !gateway.stoppedFor(id) && state?.status === 'ok' && !state.lock
    }
    const permitted = () => !gateway.isLocked() && !gateway.unreadable() && allowed(from) && allowed(to)
    const save = () => kv.setItem(KEY, JSON.stringify(book))
    if (step.kind === 'check') {
      const value = parseDec(step.amount)
      if (!value?.gt(0)) return invalid()
      if (!permitted()) return blocked()
      const free = available(from)
      if (!free?.gte(value)) return short()
      const id = randomUUID()
      book.checks = book.checks.filter((r) => !same(r))
      book.checks.push({ ...pair, id, amount: canon(value) })
      save()
      return { ok: true, records, checked: { id, available: canon(free) } }
    }
    const last = records
      .slice()
      .reverse()
      .find((row) => row.id === step.id)
    const check = book.checks.find((row) => same(row) && row.id === step.id)
    if (
      step.kind === 'submit' ? !!last : step.kind === 'settle' ? last?.phase === 'settled' : last?.phase === 'reversed'
    )
      return { ok: true, records, duplicate: true }
    const plan = step.kind === 'submit' ? check : last
    if (!plan || (step.kind === 'settle' && last?.phase !== 'pending') || last?.phase === 'reversed') return invalid()
    if (!permitted()) return blocked()
    const time = now()
    const entries: string[] = []
    const value = dec(plan.amount)
    const post = (account: string, delta: Dec) => {
      const result = write({
        type: 'cashflow.add',
        account,
        cashflows: [
          {
            currency,
            time,
            amount: canon(delta),
            kind: delta.lt(0) ? 'withdraw' : 'deposit',
            note: 'SIM ' + plan.id + ' ' + step.kind,
          },
        ],
      })
      if (!result.ok || !result.id) throw new Error('Paper transfer posting failed')
      entries.push(result.id)
    }
    if (step.kind === 'submit') {
      if (!available(from)?.gte(value)) return short()
      post(from, value.negated())
      book.checks = book.checks.filter((r) => r.id !== plan.id)
    } else if (step.kind === 'settle') {
      post(to, value)
    } else {
      if (last?.phase === 'settled') {
        if (!available(to)?.gte(value)) return short()
        post(to, value.negated())
      }
      post(from, value)
    }
    const fromBalance = gateway.margin.account(from)?.balance,
      toBalance = gateway.margin.account(to)?.balance
    if (fromBalance == null || toBalance == null) throw new Error('Missing paper transfer balances')
    const event: z.infer<typeof record> = {
      ...pair,
      id: plan.id,
      amount: plan.amount,
      time,
      entries,
      fromBalance,
      toBalance,
      phase: step.kind === 'submit' ? 'pending' : step.kind === 'settle' ? 'settled' : 'reversed',
      transit: step.kind === 'submit' ? plan.amount : '0',
    }
    book.records.push(event)
    save()
    return { ok: true, records: [...records, event] }
  }
  return { run, pending }
}
