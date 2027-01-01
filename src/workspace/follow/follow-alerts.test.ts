// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { AlertAction, PriceAlert } from '@katanaview/alerts'
import { loadCommunityStudies, resolveInputs, studyDef } from '@katanaview/chart'
import { layerLines } from '../../panels/chart/alerts/watch-lines'
import type { ActionResult, Layer, PanelInstance } from '../../panels/kit/types'
import { followAlerts } from './follow-alerts'

const widget = (length: number): PanelInstance =>
  ({
    id: 'w',
    config: { settings: {}, layers: [{ id: 'l1', ref: 'rsi', hidden: false, params: { length } } satisfies Layer] },
  }) as unknown as PanelInstance

const lines = layerLines({ id: 'l1', ref: 'rsi', hidden: false })
if (!lines.ok) throw new Error(lines.reason)
const alert = {
  id: 'a1',
  symbol: 'X.SIM',
  condition: 'above',
  price: 70,
  upper: null,
  watch: {
    interval: 'M5',
    timing: 'close',
    panel: 'w',
    left: lines.lines[0]!.series,
    label: 'RSI 14',
    orphan: false,
    followed: null,
    changing: null,
  },
} as unknown as PriceAlert

function setup(first: PanelInstance | undefined) {
  let current = first
  let reply: ActionResult = { ok: true }
  const sent: AlertAction[] = []
  /** 松手那一刻发的「正在换」。 */
  const told: AlertAction[] = []
  const listeners = new Set<() => void>()
  const store = {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return { unsubscribe: () => listeners.delete(listener) }
    },
  }
  const poke = (next?: PanelInstance) => {
    if (next) current = next
    for (const listener of listeners) listener()
  }
  const stop = followAlerts({
    controller: {
      store,
      ownWidget: () => current,
      alertAction: async (action) => {
        ;(action.type === 'changing' ? told : sent).push(action)
        return reply
      },
    },
    mirror: { store, get: () => ({ link: 'online', book: { alerts: [alert], log: [] } }) as never },
    settleMs: 100,
  })
  return {
    sent,
    told,
    stop,
    fail: (next: ActionResult) => void (reply = next),
    poke,
    change: async (next?: PanelInstance) => {
      poke(next)
      await vi.advanceTimersByTimeAsync(150)
    },
    listeners,
  }
}

describe('提醒跟着图上的改动走', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('连着调参数只在停手后发一次；同一张图没再变不重发', async () => {
    const app = setup(widget(14))
    await vi.advanceTimersByTimeAsync(150)
    expect(app.sent).toEqual([])
    void app.change(widget(20))
    await app.change(widget(21))
    expect(app.sent).toHaveLength(1)
    expect(app.sent[0]).toMatchObject({ type: 'follow', id: 'a1', watch: { left: { inputs: { length: 21 } } } })
    await app.change()
    expect(app.sent).toHaveLength(1)
    await app.change(widget(22))
    expect(app.sent).toHaveLength(2)
    app.stop()
    expect(app.listeners.size).toBe(0)
  })

  it('松手马上说「正在换」，停手后才送新的；改回去就收回', async () => {
    const app = setup(widget(14))
    await vi.advanceTimersByTimeAsync(150)
    app.poke(widget(21))
    await vi.advanceTimersByTimeAsync(1)
    expect(app.told).toEqual([{ type: 'changing', id: 'a1' }])
    expect(app.sent).toEqual([])
    alert.watch!.changing = 1
    try {
      await app.change(widget(14))
      expect(app.told).toHaveLength(1)
      expect(app.sent).toEqual([{ type: 'follow', id: 'a1', orphan: false }])
    } finally {
      alert.watch!.changing = null
      app.stop()
    }
  })

  it('存储里别的东西一直在变，也照样比', async () => {
    const app = setup(widget(21))
    for (let round = 0; round < 5; round++) {
      for (const listener of app.listeners) listener()
      await vi.advanceTimersByTimeAsync(60)
    }
    expect(app.sent).toHaveLength(1)
    app.stop()
  })

  it('服务没收下的，下次再发；别的窗口的图不管', async () => {
    const app = setup(widget(21))
    app.fail({ ok: false, message: '连不上' })
    await vi.advanceTimersByTimeAsync(150)
    app.fail({ ok: true })
    await app.change()
    expect(app.sent).toHaveLength(2)
    app.stop()
    const other = setup(undefined)
    await other.change()
    expect(other.sent).toEqual([])
    other.stop()
  })
})

describe('社区指标算法未下载完或下载失败时不改写已存提醒', () => {
  beforeAll(loadCommunityStudies)
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const breakoutWidget = (prd: number): PanelInstance =>
    ({
      id: 'w',
      config: {
        settings: {},
        layers: [{ id: 'l1', ref: 'breakout-finder', hidden: false, params: { prd } } satisfies Layer],
      },
    }) as unknown as PanelInstance

  const makeBreakoutAlert = (prd: number): { alert: PriceAlert; inputs: Record<string, number | string | boolean> } => {
    const def = studyDef('breakout-finder')!
    const resolved = resolveInputs(def, { prd })
    const inputs = Object.fromEntries(
      def.inputs.filter(({ type }) => type !== 'color' && type !== 'order').map(({ key }) => [key, resolved[key]!]),
    )
    const saved = {
      id: 'a-bf',
      symbol: 'X.SIM',
      condition: 'signal',
      price: 0,
      upper: null,
      watch: {
        interval: 'M5',
        timing: 'close',
        panel: 'w',
        left: { kind: 'study', layer: 'l1', study: 'breakout-finder', inputs, plot: 'shape:triangleup' },
        label: 'Breakout Finder · 向上的标记',
        orphan: false,
        followed: null,
        changing: null,
      },
    } as unknown as PriceAlert
    return { alert: saved, inputs }
  }

  function setupCommunity(saved: PriceAlert, first: PanelInstance) {
    let current = first
    const sent: AlertAction[] = []
    const told: AlertAction[] = []
    const listeners = new Set<() => void>()
    const moduleListeners = new Set<() => void>()
    const store = {
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return { unsubscribe: () => listeners.delete(listener) }
      },
    }
    const stop = followAlerts({
      controller: {
        store,
        ownWidget: () => current,
        alertAction: async (action) => {
          ;(action.type === 'changing' ? told : sent).push(action)
          return { ok: true }
        },
      },
      mirror: { store, get: () => ({ link: 'online', book: { alerts: [saved], log: [] } }) as never },
      subscribeModules: (listener) => {
        moduleListeners.add(listener)
        return () => moduleListeners.delete(listener)
      },
    })
    return {
      sent,
      told,
      stop,
      moduleListeners,
      poke: (next: PanelInstance) => {
        current = next
        for (const listener of listeners) listener()
      },
      notifyModules: () => {
        for (const listener of moduleListeners) listener()
      },
    }
  }

  it('下载超过 600ms 才完成或下载失败时，均不比对也不清空已存参数；下载完成后恢复比对', async () => {
    const { alert: saved, inputs: savedInputs } = makeBreakoutAlert(8)
    const def = studyDef('breakout-finder')!
    const realInputs = def.inputs
    const origInputs = Object.getOwnPropertyDescriptor(def, 'inputs')!
    const origReady = def.ready
    let ready = false
    Object.defineProperty(def, 'inputs', {
      configurable: true,
      enumerable: true,
      get: () => (ready ? realInputs : []),
    })
    def.ready = () => ready

    const stops: Array<() => void> = []
    try {
      // 场景 1：下载慢（1500ms > 默认 600ms），原参数 prd=8 不被清空，下载完后仍保持不变
      const slow = setupCommunity(saved, breakoutWidget(8))
      stops.push(slow.stop)
      await vi.advanceTimersByTimeAsync(1500)
      expect(slow.told).toEqual([])
      expect(slow.sent).toEqual([])

      ready = true
      slow.notifyModules()
      await vi.advanceTimersByTimeAsync(700)
      expect(slow.told).toEqual([])
      expect(slow.sent).toEqual([])
      slow.stop()
      expect(slow.moduleListeners.size).toBe(0)

      // 场景 1b：下载未完成期间参数已改为 prd=10，下载前不发空参数，下载完成后补发真实新参数
      ready = false
      const changedWhileLoading = setupCommunity(saved, breakoutWidget(10))
      stops.push(changedWhileLoading.stop)
      await vi.advanceTimersByTimeAsync(1500)
      expect(changedWhileLoading.told).toEqual([])
      expect(changedWhileLoading.sent).toEqual([])

      ready = true
      changedWhileLoading.notifyModules()
      await vi.advanceTimersByTimeAsync(700)
      expect(changedWhileLoading.sent).toHaveLength(1)
      expect(changedWhileLoading.sent[0]).toMatchObject({
        type: 'follow',
        id: 'a-bf',
        watch: { left: { inputs: { ...savedInputs, prd: 10 } } },
      })
      changedWhileLoading.stop()

      // 场景 2：下载失败（始终未就绪），持续等待或视图刷新都不改写已存提醒
      ready = false
      const failed = setupCommunity(saved, breakoutWidget(8))
      stops.push(failed.stop)
      await vi.advanceTimersByTimeAsync(1500)
      failed.poke(breakoutWidget(8))
      await vi.advanceTimersByTimeAsync(5000)
      expect(failed.told).toEqual([])
      expect(failed.sent).toEqual([])
      failed.stop()
    } finally {
      for (const stop of stops) stop()
      Object.defineProperty(def, 'inputs', origInputs)
      def.ready = origReady
    }
  })
})
