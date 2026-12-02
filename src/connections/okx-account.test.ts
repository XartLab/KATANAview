// SPDX-License-Identifier: AGPL-3.0-only
import {
  emptyAccountState,
  type AccountEvent,
  type AccountFeed,
  type AccountState,
} from '@katanaview/market/wire/account'
import { describe, expect, it } from 'vite-plus/test'
import { createOkxAccountStore } from './okx-account'

// 账户数据的订阅（三盏灯在 connection-state.test.ts，密钥的调用在 connection-vault.test.ts）：用假的数据源清单。

describe('账户订阅', () => {
  type Sources = Parameters<typeof createOkxAccountStore>[0]
  function rig() {
    let feed: AccountFeed | null = null
    const listeners = new Set<() => void>()
    let subscribed = 0
    let unsubscribed = 0
    let push: ((event: AccountEvent) => void) | null = null
    let setStatus: ((live: boolean, message?: string) => void) | null = null
    const make = (): AccountFeed => ({
      subscribe(onEvent, onStatus) {
        subscribed += 1
        push = onEvent
        setStatus = onStatus
        return () => {
          unsubscribed += 1
        }
      },
    })
    const sources: Sources = {
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      account: () => feed,
    }
    return {
      sources,
      /** 数据源清单变了：账户能力可用（给一个新通道）或不可用。 */
      set(available: boolean) {
        feed = available ? make() : null
        for (const listener of listeners) listener()
      },
      push: (event: AccountEvent) => push?.(event),
      status: (live: boolean, message?: string) => setStatus?.(live, message),
      counts: () => ({ subscribed, unsubscribed, listeners: listeners.size }),
    }
  }
  const snapshot = (patch: Partial<AccountState> = {}): AccountEvent => ({
    type: 'snapshot',
    state: { ...emptyAccountState(), syncedAt: 1, equityUsd: 1000, ...patch },
  })

  it('账户能力可用才订阅；快照之后的增量折进状态；订阅者走光了就退订', () => {
    const r = rig()
    const store = createOkxAccountStore(r.sources)
    r.set(true)
    expect(store.get()).toEqual({ state: null, live: false })
    const seen: boolean[] = []
    const stop = store.subscribe(() => seen.push(store.get().live))
    expect(r.counts()).toMatchObject({ subscribed: 1, listeners: 1 })

    r.push(snapshot())
    r.status(true)
    expect(store.get()).toMatchObject({ live: true, state: { equityUsd: 1000 } })
    r.push({
      type: 'alert',
      alert: {
        id: 'external:1',
        kind: 'external_order',
        message: { id: 'service.okx.test.external', message: '外部下单' },
        instId: 'BTC-USDT',
        orderId: '1',
        time: 1,
      },
    })
    expect(store.get().state?.alerts).toHaveLength(1)

    stop()
    expect(r.counts()).toMatchObject({ unsubscribed: 1, listeners: 0 })
    expect(store.get()).toEqual({ state: null, live: false })
  })

  it('账户能力变成不可用（没配置、被拒、断线）：退订并清掉数据，不留旧数据；恢复后重新订阅拿新快照', () => {
    const r = rig()
    const store = createOkxAccountStore(r.sources)
    r.set(true)
    store.subscribe(() => {})
    r.push(snapshot())
    r.status(true)
    expect(store.get().state).not.toBeNull()

    r.set(false)
    expect(r.counts().unsubscribed).toBe(1)
    expect(store.get()).toEqual({ state: null, live: false })

    r.set(true)
    expect(r.counts().subscribed).toBe(2)
    r.push(snapshot({ equityUsd: 2000 }))
    r.status(true)
    expect(store.get().state?.equityUsd).toBe(2000)
  })

  it('通道自己报掉线（读得太慢被服务结束等）：live 变 false 并带原因，状态留到新快照', () => {
    const r = rig()
    const store = createOkxAccountStore(r.sources)
    r.set(true)
    store.subscribe(() => {})
    r.push(snapshot())
    r.status(true)
    r.status(false, '本机服务已断开')
    expect(store.get()).toMatchObject({ live: false, message: '本机服务已断开' })
    expect(store.get().state).not.toBeNull()
  })
})
