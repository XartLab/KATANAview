// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, Liquidation, Trade } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import { AUTO_SIZE } from '@katana-ui/react/quant/format'
import type { Settings } from '../kit/types'
import { tradesLiquidationsSpec } from './spec'
import type { FlowSection } from './tl-model'
import { createFlowPainter, type FlowPaintView, type FlowSoundEvent, type FlowStatus } from './tl-painter'
import { flowSettings } from './tl-settings'

const PALETTE = {
  text: '#fff',
  muted: '#888',
  buy: '#0f0',
  sell: '#f00',
  neutral: '#ccc',
  mark: '#333',
  markText: '#aaa',
  altRow: null,
}

function setup(section: FlowSection, settings: Settings = {}) {
  const texts: string[] = []
  const g = new Proxy(
    {},
    {
      get: (target: Record<string, unknown>, key: string) =>
        key in target
          ? target[key]
          : key === 'measureText'
            ? (text: string) => ({ width: text.length * 6 })
            : key === 'fillText'
              ? (text: string) => texts.push(text)
              : key === 'clearRect'
                ? () => {
                    texts.length = 0
                  }
                : () => {},
      set: (target: Record<string, unknown>, key: string, value) => {
        target[key] = value
        return true
      },
    },
  )
  const canvas = { getContext: () => g } as unknown as OffscreenCanvas
  let push: ((batch: (Trade | Liquidation)[]) => void) | null = null
  let resolveHistory: (items: (Trade | Liquidation)[]) => void = () => {}
  const history = new Promise<(Trade | Liquidation)[]>((done) => {
    resolveHistory = done
  })
  const subscribed: string[] = []
  const subscribe = (name: string) => (_request: unknown, on: (batch: (Trade | Liquidation)[]) => void) => {
    subscribed.push(name)
    push = on
    return () => {}
  }
  const feed = {
    subscribeTrades: subscribe('trades'),
    getTrades: () => history,
    subscribeLiquidations: subscribe('liquidations'),
    getLiquidations: () => history,
  } as unknown as Datafeed
  const statuses: FlowStatus[] = []
  const sounds: FlowSoundEvent[] = []
  const env: PainterEnv = {
    canvas,
    feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    gpu: { draw: () => false, error: () => null },
    report: (message) => {
      if ((message as FlowSoundEvent).type === 'sound') sounds.push(message as FlowSoundEvent)
      else statuses.push(message as FlowStatus)
    },
  }
  const resolved = flowSettings(resolveSettings(tradesLiquidationsSpec, settings))
  const view: FlowPaintView = {
    section,
    tiers: resolved.tiers[section],
    rowHeight: 25,
    fontSize: 12,
    family: 'sans-serif',
    palette: PALETTE,
    decimals: 1,
    size: AUTO_SIZE,
    venueMark: 'BN',
    sideNames: { long: '多头', short: '空头' },
    sound: resolved.sound[section],
  }
  const painter = createFlowPainter(env, view, { width: 400, height: 200, ratio: 1 })
  return {
    painter,
    texts,
    statuses,
    sounds,
    subscribed,
    push: (batch: (Trade | Liquidation)[]) => push!(batch),
    resolveHistory,
  }
}

const trade = (id: string, time: number, amount: number, side: Trade['side'] = 'buy'): Trade => ({
  id,
  time,
  price: 100,
  amount,
  side,
})
const liquidation = (id: string, time: number, amount: number, side: Liquidation['side'] = 'sell'): Liquidation => ({
  id,
  time,
  price: 100,
  amount,
  side,
})
const settle = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('成交与强平的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('成交那一段订逐笔，先订后拉，按 id 去重；过门槛的才画，最新的在上面', async () => {
    const { painter, texts, statuses, subscribed, push, resolveHistory } = setup('trades')
    expect(subscribed).toEqual(['trades'])
    push([trade('c', 3_000, 20)])
    resolveHistory([trade('a', 1_000, 6), trade('b', 2_000, 1), trade('c', 3_000, 20)])
    await settle()
    expect(statuses.at(-1)).toMatchObject({ ready: true })
    painter.draw()
    expect(texts.filter((text) => text.startsWith('$'))).toEqual(['$2.0K', '$600'])
  })

  it('强平那一段订强平；一行都没过门槛时回报 empty', async () => {
    const { painter, statuses, subscribed, resolveHistory } = setup('liquidations')
    expect(subscribed).toEqual(['liquidations'])
    resolveHistory([liquidation('a', 1_000, 1)])
    await settle()
    painter.draw()
    expect(statuses.at(-1)).toMatchObject({ ready: true, empty: true })
  })

  it('提示音：只有开着、实时进来、过了门槛的才响，回报这一批里最高的那一档；打开时的历史不响', async () => {
    const quiet = setup('liquidations')
    quiet.resolveHistory([])
    await settle()
    quiet.push([liquidation('a', 9_000, 200)])
    expect(quiet.sounds).toEqual([])

    const loud = setup('liquidations', { liquidationSound: true })
    loud.resolveHistory([liquidation('h', 1_000, 200)])
    await settle()
    expect(loud.sounds).toEqual([])
    loud.push([liquidation('a', 9_000, 1), liquidation('b', 9_001, 6), liquidation('c', 9_002, 200)])
    expect(loud.sounds).toEqual([{ type: 'sound', tier: 4 }])
    loud.push([liquidation('d', 9_500, 1)])
    expect(loud.sounds).toHaveLength(1)
  })
})
