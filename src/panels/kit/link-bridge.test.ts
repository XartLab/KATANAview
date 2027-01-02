// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createLinkBridge, decodeBridgeMessage, type BridgeMessage } from './link-bridge'

describe('联动通道的消息校验', () => {
  it('认得这几种形状', () => {
    const messages: BridgeMessage[] = [
      { type: 'symbol', group: 'A', symbol: 'BTCUSDT.BINANCE' },
      { type: 'symbol', group: 'B', symbol: null },
      { type: 'interval', group: 'C', kind: 'chart', key: 'timeframe', value: 'H1' },
      {
        type: 'link',
        group: 'D',
        kind: 'chart',
        flag: 'crosshair',
        message: { type: 'crosshair', at: { time: 1, symbol: null, price: null } },
      },
      { type: 'link', group: 'A', kind: 'chart', flag: 'time', message: { type: 'range', from: 1.5, to: 2 } },
      {
        type: 'link',
        group: 'A',
        kind: 'chart',
        flag: null,
        message: { type: 'priceRange', symbol: 'BTCUSDT.BINANCE', low: 1, high: 2 },
      },
      { type: 'link', group: 'A', kind: 'chart', flag: 'crosshair', message: { type: 'crosshair', at: null } },
      {
        type: 'link',
        group: 'A',
        kind: 'chart',
        flag: null,
        message: { type: 'show', symbol: 'BTCUSDT.BINANCE', from: 1, to: 2 },
      },
      { type: 'drawings', symbol: 'BTCUSDT.BINANCE', drawings: [] },
    ]
    for (const message of messages) expect(decodeBridgeMessage(structuredClone(message))).toEqual(message)
  })

  it('品种、周期带上 Agent 的写入身份（#1266）原样收；身份不合规的当没带，不丢整条', () => {
    const origin = { kind: 'agent', agent: 'script:bot', at: '2026-11-16T03:00:00.000Z' } as const
    const symbol = { type: 'symbol', group: 'A', symbol: 'SIM1USDT-PERP.SIM', origin } as const
    const interval = { type: 'interval', group: 'A', kind: 'chart', key: 'timeframe', value: 'H1', origin } as const
    expect(decodeBridgeMessage(structuredClone(symbol))).toEqual(symbol)
    expect(decodeBridgeMessage(structuredClone(interval))).toEqual(interval)
    for (const bad of [
      { ...origin, kind: 'human' },
      { ...origin, agent: '' },
      { ...origin, at: 'yesterday' },
      'script:bot',
    ])
      expect(decodeBridgeMessage({ ...symbol, origin: bad }), JSON.stringify(bad)).toEqual({
        type: 'symbol',
        group: 'A',
        symbol: 'SIM1USDT-PERP.SIM',
      })
  })

  it('认不出的整条丢掉：坏的组、没有的面板、非有限数、过长的品种、不明的类型', () => {
    const bad: unknown[] = [
      null,
      'x',
      [],
      { type: 'symbol', group: 'Z', symbol: 'x' },
      { type: 'symbol', group: 'A', symbol: 'x'.repeat(33) },
      { type: 'symbol', group: 'A', symbol: 5 },
      { type: 'interval', group: 'A', kind: 'nope', key: 'timeframe', value: 'H1' },
      { type: 'interval', group: 'A', kind: 'chart', key: 'timeframe', value: { a: 1 } },
      { type: 'link', group: 'A', kind: 'chart', flag: 'x', message: { type: 'range', from: 1, to: 2 } },
      { type: 'link', group: 'A', kind: 'chart', flag: 'time', message: { type: 'range', from: Infinity, to: 2 } },
      { type: 'link', group: 'A', kind: 'chart', flag: 'time', message: { type: 'range', from: 1 } },
      { type: 'link', group: 'A', kind: 'chart', flag: 'crosshair', message: { type: 'crosshair', at: { time: 'x' } } },
      { type: 'link', group: 'A', kind: 'chart', flag: null, message: { type: 'show', symbol: 'x', from: 1 } },
      { type: 'link', group: 'A', kind: 'chart', flag: null, message: { type: 'show', symbol: '', from: 1, to: 2 } },
      { type: 'other', group: 'A', kind: 'chart' },
      { type: 'drawings', symbol: '', drawings: [] },
      { type: 'drawings', symbol: 'AAA', drawings: {} },
    ]
    for (const raw of bad) expect(decodeBridgeMessage(raw), JSON.stringify(raw)).toBeNull()
  })
})

describe('联动通道', () => {
  const channel = () => {
    const peer = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage: vi.fn(),
      close: vi.fn(),
    }
    return peer
  }

  it('发出去走 postMessage；收到的校验后交给订阅的人，坏消息不交', () => {
    const port = channel()
    const bridge = createLinkBridge(port)
    const listener = vi.fn()
    bridge.subscribe(listener)
    bridge.send({ type: 'symbol', group: 'A', symbol: 'x@y' })
    expect(port.postMessage).toHaveBeenCalledWith({ type: 'symbol', group: 'A', symbol: 'x@y' })
    port.onmessage?.({ data: { type: 'symbol', group: 'B', symbol: null } })
    port.onmessage?.({ data: { type: 'nope' } })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ type: 'symbol', group: 'B', symbol: null })
  })

  it('退订后不再收；dispose 关通道；没有通道时发和收都是空操作', () => {
    const port = channel()
    const bridge = createLinkBridge(port)
    const listener = vi.fn()
    const stop = bridge.subscribe(listener)
    stop()
    port.onmessage?.({ data: { type: 'symbol', group: 'A', symbol: null } })
    expect(listener).not.toHaveBeenCalled()
    bridge.dispose()
    expect(port.close).toHaveBeenCalled()
    expect(() => createLinkBridge(null).send({ type: 'symbol', group: 'A', symbol: null })).not.toThrow()
  })

  it('postMessage 抛错（通道已关、消息克隆不了）不影响本窗口', () => {
    const port = channel()
    port.postMessage.mockImplementation(() => {
      throw new Error('closed')
    })
    expect(() => createLinkBridge(port).send({ type: 'symbol', group: 'A', symbol: null })).not.toThrow()
  })
})

it('公式品种的长代码过得了跨窗口联动', () => {
  const symbol = 'BTCUSDT@BINANCE/ETHUSDT@BINANCE.FORMULA'
  expect(decodeBridgeMessage({ type: 'symbol', group: 'A', symbol })).toMatchObject({ symbol })
})

describe('跨窗口悬停价消息校验（hoverPrice）', () => {
  it('合法的 hoverPrice（带价格或 null）放行，坏价格或坏品种丢弃', () => {
    const ok: BridgeMessage[] = [
      {
        type: 'link',
        group: 'A',
        kind: 'orderBook',
        flag: null,
        message: { type: 'hoverPrice', at: { symbol: 'SIM1USDT.P', price: 100.5 } },
      },
      { type: 'link', group: 'A', kind: 'chart', flag: null, message: { type: 'hoverPrice', at: null } },
    ]
    for (const msg of ok) expect(decodeBridgeMessage(structuredClone(msg))).toEqual(msg)

    const bad: unknown[] = [
      {
        type: 'link',
        group: 'A',
        kind: 'chart',
        flag: null,
        message: { type: 'hoverPrice', at: { symbol: 'SIM1USDT.P', price: Number.NaN } },
      },
      {
        type: 'link',
        group: 'A',
        kind: 'chart',
        flag: null,
        message: { type: 'hoverPrice', at: { symbol: '', price: 100 } },
      },
      {
        type: 'link',
        group: 'A',
        kind: 'chart',
        flag: null,
        message: { type: 'hoverPrice', at: { symbol: 'SIM1USDT.P', price: '100' } },
      },
    ]
    for (const msg of bad) expect(decodeBridgeMessage(msg)).toBeNull()
  })
})
