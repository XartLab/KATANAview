// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parseJsonUnknown } from '../../safe-json.ts'
import { openTradingStore } from '../../trading/store.ts'
import { verifyReceipt, type Receipt } from './gateway.ts'
import { assembleRfqDesk, type RfqDesk, type RfqEvent, type RfqOptions, type RfqState } from './model.ts'

function recordKey(event: RfqEvent) {
  if (event.kind === 'delivery') return ['rfq', 'delivery', event.request, event.version, event.provider].join(':')
  if (event.kind === 'submit') return 'rfq:submit:' + event.order
  if (event.kind === 'handoff') return 'rfq:handoff:' + event.request
  return undefined
}

/** 专用文件，不打开工作区交易库。沿用交易库的单写者锁、崩溃恢复与事务边界。 */
export function openRfqDesk(directory: string, options: Omit<RfqOptions, 'initial'> = {}): RfqDesk {
  const store = openTradingStore({ path: join(directory, 'rfq.sqlite') })
  const { kv } = store
  function check() {
    if (store.status().state !== 'ok') throw new Error('演练数据库不可用，不能继续操作')
  }
  function receipt(id: string) {
    const value = kv.getItem('rfq:receipt:' + id)
    check()
    return value === null ? undefined : (parseJsonUnknown(value) as Receipt)
  }
  function insertOnce(key: string, value: unknown) {
    if (kv.getItem(key) !== null) throw new Error('演练记录已存在')
    kv.setItem(key, JSON.stringify(value))
  }
  try {
    check()
    const saved = kv.getItem('rfq:state')
    const clock = kv.getItem('rfq:clock')
    check()
    const initial = saved === null ? undefined : (parseJsonUnknown(saved) as RfqState)
    const offset = Number(clock ?? 0)
    if (
      (saved === null) !== (clock === null) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      (saved !== null &&
        (!initial ||
          !Array.isArray(initial.requests) ||
          !Array.isArray(initial.events) ||
          typeof initial.locked !== 'boolean' ||
          !Number.isSafeInteger(initial.now)))
    ) {
      throw new Error('询价数据损坏')
    }
    const submissions = new Map<string, RfqEvent>()
    const handoffs = new Map<string, RfqEvent>()
    for (const event of initial?.events ?? []) {
      const key = recordKey(event)
      if (!key) continue
      const original = kv.getItem(key)
      if (!original || !isDeepStrictEqual(event, parseJsonUnknown(original)))
        throw new Error('询价轨迹与原始记录不一致')
      if (event.kind === 'submit') submissions.set(event.request, event)
      if (event.kind === 'handoff') handoffs.set(event.request, event)
    }
    for (const r of initial?.requests ?? []) {
      const proof = receipt(r.id)
      if (proof) {
        verifyReceipt(r, proof)
        if (r.status !== 'pending' && r.status !== 'filled') throw new Error('询价回执状态冲突')
        const sent = submissions.get(r.id)
        if (
          !sent ||
          sent.order !== proof.order.id ||
          sent.account !== proof.order.accountId ||
          sent.provider !== proof.provider ||
          sent.quote !== proof.quote ||
          sent.version !== proof.version ||
          sent.price !== proof.order.price ||
          sent.qty !== proof.order.qty ||
          sent.side !== proof.order.side
        ) {
          throw new Error('原始委托与询价回执不一致')
        }
      }
      if (
        r.status === 'filled' &&
        (!proof ||
          !r.fill ||
          r.fill.id !== proof.trade.id ||
          r.fill.order !== proof.order.id ||
          r.fill.price !== Number(proof.trade.price) ||
          r.fill.qty !== r.qty ||
          r.fill.quote !== proof.quote ||
          r.fill.provider !== proof.provider ||
          r.fill.at !== proof.trade.time ||
          r.fill.settlement !== 'pending' ||
          handoffs.get(r.id)?.fill !== r.fill.id)
      ) {
        throw new Error('已成交询价缺少匹配回执')
      }
    }
    return assembleRfqDesk(
      { ...options, initial },
      {
        offset,
        receipt,
        save(state, delta, events, proof) {
          store.transaction(() => {
            for (const event of events) {
              const key = recordKey(event)
              if (key) insertOnce(key, event)
            }
            if (proof) insertOnce('rfq:receipt:' + proof.request, proof)
            kv.setItem('rfq:state', JSON.stringify(state))
            kv.setItem('rfq:clock', String(delta))
            check()
          })
        },
        close: () => store.close(),
      },
    )
  } catch (error) {
    store.close()
    throw error
  }
}
