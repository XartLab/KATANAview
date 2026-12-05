// SPDX-License-Identifier: AGPL-3.0-only
import { createSimFeed } from '@katanaview/market/sim'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { averageReadiness } from '../connections/average-readiness'
import { startAlertMonitor } from './alert-monitor'
import type { StoragePort } from './model'
import { createConsoleController } from './store'
import { withServiceConnections } from './test-connections'

// 行情经本机服务：服务那头在内存里搭（线上约定的内存传输 + 模拟市场），全局的 serviceSources 换成接着它的一份。
vi.mock('../connections/service-sources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../connections/service-sources')>()
  const { simWire } = await import('../connections/test-service')
  const wire = simWire()
  const sources = actual.createServiceSources({ link: wire.link })
  sources.set([wire.info])
  return { ...actual, serviceSources: sources }
})

const NOW = Date.UTC(2026, 9, 8, 3)
const SIM1 = 'SIM1USDT-PERP.SIM'
const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

/** 模拟行情从 from 起 ms 毫秒的逐笔（模拟市场是时间的纯函数，先把钟拨过去取，再拨回来）。 */
async function tradesAhead(ms = 20_000, from = NOW) {
  const now = Date.now()
  vi.setSystemTime(from + ms)
  const trades = await createSimFeed().getTrades!({
    symbol: SIM1,
    start: from + 1,
    end: from + ms,
    limit: 1_000_000,
    signal: new AbortController().signal,
  })
  vi.setSystemTime(now)
  return trades
}
const nextTrades = () => tradesAhead()
const prices = (trades: readonly { price: number }[]) => trades.map((trade) => trade.price)

describe('提醒的判定', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('按逐笔判断：价格碰到提醒价的那一笔触发，记下那一笔的价与时刻；一次的触发后停下', async () => {
    const trades = await nextTrades()
    const high = Math.max(...trades.map((trade) => trade.price))
    const first = trades.find((trade) => trade.price === high)!
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    const stop = startAlertMonitor(controller)
    const created = controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: high })
    expect(created.ok).toBe(true)
    await vi.advanceTimersByTimeAsync(20_000)
    const { alerts, log } = controller.store.state.prefs.alerts
    expect(alerts[0]).toMatchObject({ status: 'triggered', triggeredAt: first.time })
    expect(log).toEqual([
      expect.objectContaining({ symbol: SIM1, condition: 'above', price: high, at: first.time, last: high }),
    ])
    stop()
  })

  it('没穿过的不触发；到期的变成已过期；没连数据源的不判断', async () => {
    const trades = await nextTrades()
    const high = Math.max(...trades.map((trade) => trade.price))
    const controller = withServiceConnections(createConsoleController(memory()))
    const stop = startAlertMonitor(controller)
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: high })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(controller.store.state.prefs.alerts.alerts[0].status).toBe('active')
    controller.setConnection('service:sim', true)
    controller.alertAction({
      type: 'create',
      symbol: SIM1,
      condition: 'above',
      price: high * 2,
      expiresAt: Date.now() + 3_000,
    })
    await vi.advanceTimersByTimeAsync(4_000)
    expect(controller.store.state.prefs.alerts.alerts[1].status).toBe('expired')
    expect(controller.store.state.prefs.alerts.log).toEqual([])
    stop()
  })

  it('打开时价格已经在线那一边：碰着线不算，要从另一边穿过来（上穿的线在这 20 秒最低价那里，不触发）', async () => {
    const trades = await nextTrades()
    const low = Math.min(...prices(trades))
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    const stop = startAlertMonitor(controller)
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: low })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(controller.store.state.prefs.alerts.alerts[0].status).toBe('active')
    stop()
  })

  it('一批里有提醒生效之前的成交（后台标签页的定时器被放慢）：生效前穿过的不触发', async () => {
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    let fires = 0
    const stop = startAlertMonitor(controller, {
      onFire: () => {
        fires += 1
      },
    })
    // 先用一个够不着的告警把逐笔订上，拿到起点。
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: 1e12 })
    await vi.advanceTimersByTimeAsync(1_000)
    // 钟走了一分钟、定时器没跑（后台）：这一分钟的逐笔会攒成一批。线放在这一分钟的最高价（之后 20 秒里够不着才有意义）。
    const minute = await tradesAhead(60_000, Date.now())
    const later = await tradesAhead(20_000, Date.now() + 60_000)
    const high = Math.max(...prices(minute))
    expect(Math.max(...prices(later))).toBeLessThan(high)
    vi.setSystemTime(Date.now() + 60_000)
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: high })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(controller.store.state.prefs.alerts.alerts[1].status).toBe('active')
    expect(fires).toBe(0)
    stop()
  })

  it('数据源认不得的品种：那一条不盯，别的照常触发并响一声（带这一下新记的触发记录，系统通知用）', async () => {
    const trades = await nextTrades()
    const high = Math.max(...prices(trades))
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    let fires = 0
    const announced: string[] = []
    const stop = startAlertMonitor(controller, {
      onFire: (fired) => {
        fires += 1
        announced.push(...fired.map((item) => item.id))
      },
    })
    expect(controller.alertAction({ type: 'create', symbol: 'SIM1USDT.SIM', condition: 'above', price: 1 }).ok).toBe(
      true,
    )
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'above', price: high })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(controller.store.state.prefs.alerts.alerts.map((alert) => alert.status)).toEqual(['active', 'triggered'])
    expect(fires).toBe(1)
    expect(announced).toEqual(controller.store.state.prefs.alerts.log.map((item) => item.id))
    stop()
  })

  it('上涨：窗口最值跟着盯的品种一批批往前走，涨够了触发（跨批也算）', async () => {
    const trades = await nextTrades()
    const low = Math.min(...prices(trades.slice(0, 50)))
    const later = trades.slice(50)
    const rise = Math.max(...prices(later)) - low
    expect(rise).toBeGreaterThan(0)
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    const stop = startAlertMonitor(controller)
    controller.alertAction({ type: 'create', symbol: SIM1, condition: 'up', price: rise, window: 60_000 })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(controller.store.state.prefs.alerts.alerts[0].status).toBe('triggered')
    stop()
  })

  it('分时均价类先补今天开盘以来的逐笔再判：按全天的均价、走完的一分钟，第一次穿过的那一分钟触发（#2719、#2725）', async () => {
    const dayStart = Math.floor(NOW / 86_400_000) * 86_400_000
    // 开盘后半小时才开始盯（均价还在变、穿越多）。今天 0 点（UTC）到开始盯后一小时的全部逐笔：均价从 0 点起算，不是从开始盯起算。
    const START = dayStart + 30 * 60_000
    vi.setSystemTime(START)
    const trades = await tradesAhead(START + 60 * 60_000 - dayStart, dayStart - 1)
    let pv = 0
    let volume = 0
    let side: boolean | null = null
    let first: (typeof trades)[number] | undefined
    let up = true
    trades.forEach((trade, index) => {
      const previous = trades[index - 1]
      if (previous && Math.floor(previous.time / 60_000) !== Math.floor(trade.time / 60_000)) {
        const above = previous.price >= pv / volume
        // 开始盯（START）以后第一次换边的那一分钟：方向随行情，告警建成那个方向的。
        if (side !== null && side !== above && !first && previous.time >= START) {
          first = previous
          up = above
        }
        side = above
      }
      pv += trade.price * trade.amount
      volume += trade.amount
    })
    expect(first).toBeDefined()
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    const stop = startAlertMonitor(controller)
    controller.alertAction({
      type: 'create',
      symbol: SIM1,
      condition: up ? 'avgAbove' : 'avgBelow',
      price: 0,
      repeat: 'every',
    })
    expect(averageReadiness.get(SIM1)).not.toBe('ready')
    // 拨到那一分钟走完、下一分钟的第一笔来了之后。
    await vi.advanceTimersByTimeAsync(first!.time - START + 2 * 60_000)
    expect(averageReadiness.get(SIM1)).toBe('ready')
    // 「每次」一直生效：触发记录里最早那条是开始盯以后第一次穿过的那一分钟。
    expect(controller.store.state.prefs.alerts.log.at(-1)).toMatchObject({ at: first!.time, last: first!.price })
    stop()
    expect(averageReadiness.get(SIM1)).toBeNull()
  })

  it('日涨跌幅类拿行情里交易所口径的昨收算：A 股高于 -50% 马上触发，高于 +50% 不触发（#2719）', async () => {
    const ASHARE = '605990.XSHG'
    const controller = withServiceConnections(createConsoleController(memory()))
    controller.setConnection('service:sim', true)
    const stop = startAlertMonitor(controller)
    controller.alertAction({ type: 'create', symbol: ASHARE, condition: 'chgGreater', price: -50 })
    controller.alertAction({ type: 'create', symbol: ASHARE, condition: 'chgGreater', price: 50 })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(controller.store.state.prefs.alerts.alerts.map((alert) => alert.status)).toEqual(['triggered', 'active'])
    stop()
  })
})
