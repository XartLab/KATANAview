// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Ledger } from '@katanaview/ledger'
import type { ExecutionGateway } from '@katanaview/execution'
import type { CustodyReview, LimitRevision, TradingOpParams } from '@katanaview/market/wire/trading'
import type { TradingStore } from './store.ts'
import { parseJsonUnknown } from '../safe-json.ts'

export function portfolioAudit(ledger: Ledger, store: TradingStore, gate: () => ExecutionGateway, now: () => number) {
  const key = (account: string, kind: string) => 'portfolio.audit.v1.' + JSON.stringify([account, kind])
  function read<T>(account: string, kind: string): T[] {
    const raw = store.kv.getItem(key(account, kind))
    if (raw === null) return []
    const data = parseJsonUnknown(raw)
    if (!Array.isArray(data)) throw Error('Invalid portfolio history')
    return data as T[]
  }
  function capture() {
    if (store.status().state !== 'ok' || gate().risk.status() !== 'ok') return
    const limits = gate().risk.data().limits
    for (const account of ledger.queryAll({ kind: 'accounts' }) as Account[]) {
      if (account.archivedAt !== null) continue
      const next = limits.filter((l) => l.accountId === account.id).sort((a, b) => a.kind.localeCompare(b.kind))
      const history = read<LimitRevision>(account.id, 'limits')
      const last = history.at(-1)
      if (JSON.stringify(last?.limits) === JSON.stringify(next)) continue
      history.push({ at: now(), limits: next, version: history.length + 1 })
      store.kv.setItem(key(account.id, 'limits'), JSON.stringify(history))
    }
  }
  function review(p: TradingOpParams<'portfolio.review'>) {
    const account = ledger.accountById(p.account)
    if (!account || account.archivedAt !== null) return { ok: false, code: 'account' }
    const rows = read<CustodyReview>(p.account, 'reviews')
    const latest = rows.findLast((r) => r.key === p.key)
    if ((latest?.id ?? null) !== p.previous || latest?.status === p.status || (!latest && p.status === 'open'))
      return { ok: false, code: 'conflict' }
    const event: CustodyReview = {
      id: p.cid,
      account: p.account,
      key: p.key,
      note: p.note,
      reviewer: p.reviewer,
      status: p.status,
      updated: now(),
    }
    rows.push(event)
    store.kv.setItem(key(p.account, 'reviews'), JSON.stringify(rows))
    return { ok: true, event }
  }
  function history(p: TradingOpParams<'portfolio.history'>) {
    if (!ledger.accountById(p.account)) return { ok: false, code: 'account' }
    const reviews = read<CustodyReview>(p.account, 'reviews')
    const limits = read<LimitRevision>(p.account, 'limits')
    const start = p.offset
    return {
      ok: true,
      reviews: reviews.slice(start, start + 32),
      limits: limits.slice(start, start + 32),
      more: Math.max(reviews.length, limits.length) > start + 32,
    }
  }
  function version(account: string) {
    return read<LimitRevision>(account, 'limits').at(-1)?.version
  }
  return { capture, review, history, version }
}
