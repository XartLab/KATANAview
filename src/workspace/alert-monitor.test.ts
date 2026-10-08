import { createSimFeed } from '@katanaview/market'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startAlertMonitor } from './alert-monitor'
import type { StoragePort } from './model'
import { createConsoleController } from './store'

const NOW = Date.UTC(2026, 9, 8, 3)
const SIM1 = 'SIM1USDT.P@sim'
const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value) } }
}

/** 模拟行情接下来 20 秒的逐笔（模拟市场是时间的纯函数，先把钟拨过去取，再拨回来）。 */
async function nextTrades() {
  vi.setSystemTime(NOW + 20_000)
  const trades = await createSimFeed().getTrades!({ symbol: SIM1, start: NOW + 1, end: NOW + 20_000, limit: 1_000_000, signal: new AbortController().signal })
  vi.setSystemTime(NOW)
  return trades
}

describe('告警的判定', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  it('按逐笔判断：价格碰到告警价的那一笔触发，记下那一笔的价与时刻；一次的触发后停下', async () => {
    const trades = await nextTrades()
    const high = Math.max(...trades.map((trade) => trade.price))
    const first = trades.find((trade) => trade.price === high)!
    const controller = createConsoleController(memory())
    controller.setConnection('sim', true)
    const stop = startAlertMonitor(controller)
    const created = controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: high })
    expect(created.ok).toBe(true)
    await vi.advanceTimersByTimeAsync(20_000)
    const { alerts, log } = controller.store.state.prefs.alerts
    expect(alerts[0]).toMatchObject({ status: 'triggered', triggeredAt: first.time })
    expect(log).toEqual([expect.objectContaining({ symbol: SIM1, condition: 'above', price: high, at: first.time, last: high })])
    stop()
  })

  it('没穿过的不触发；到期的变成已过期；没连数据源的不判断', async () => {
    const trades = await nextTrades()
    const high = Math.max(...trades.map((trade) => trade.price))
    const controller = createConsoleController(memory())
    const stop = startAlertMonitor(controller)
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: high })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(controller.store.state.prefs.alerts.alerts[0].status).toBe('active')
    controller.setConnection('sim', true)
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: high * 2, expiresAt: Date.now() + 3_000 })
    await vi.advanceTimersByTimeAsync(4_000)
    expect(controller.store.state.prefs.alerts.alerts[1].status).toBe('expired')
    expect(controller.store.state.prefs.alerts.log).toEqual([])
    stop()
  })
})
