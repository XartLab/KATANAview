// SPDX-License-Identifier: AGPL-3.0-only
import type { SourceInfo } from '@katanaview/market/wire'
import { describe, expect, it } from 'vite-plus/test'
import { newConnection, type Connection } from './connection'
import { describeConnection, type ConnectionChannels, type ConnectionContext } from './connection-state'
import { bucketOf, summarizeConnections } from './connection-summary'
import { describeServiceStatus } from './connection-view'

const ok = { ok: true } as const
const info = (patch: Partial<SourceInfo['capabilities']> = {}): SourceInfo => ({
  id: 'binance',
  venues: ['BINANCE'],
  name: 'Binance',
  scope: '',
  note: '',
  firstTime: 0,
  state: 'ready',
  capabilities: { bars: ok, quotes: ok, ...patch },
})
const context = (patch: Partial<ConnectionContext> = {}): ConnectionContext => ({
  service: { status: 'connected', version: '1', latencyMs: 1 },
  link: { status: 'up', version: '1' },
  info: info(),
  ...patch,
})
const pub = (id: string, patch: Partial<Connection> = {}): Connection => ({
  ...newConnection({ id, provider: 'binance' }),
  on: true,
  ...patch,
})
const healthy = context()
const serviceOk = describeServiceStatus(healthy.service, healthy.link)
const summarize = (items: [Connection, Partial<ConnectionContext>?][]) =>
  summarizeConnections(
    items.map(([connection]) => connection),
    new Map<string, ConnectionChannels>(
      items.map(([connection, patch]) => [connection.id, describeConnection(connection, context(patch))]),
    ),
    serviceOk,
  )
const failure = { category: 'region', text: '451' } as const

describe('状态药丸的汇总', () => {
  it('档位：没连着是未连接，请求失败是出错，正在验证是连接中', () => {
    expect(bucketOf(pub('a', { on: false }), describeConnection(pub('a', { on: false }), healthy))).toBe('off')
    expect(bucketOf(pub('a'), describeConnection(pub('a'), context({ failure })))).toBe('error')
    expect(bucketOf(pub('a'), describeConnection(pub('a'), context({ verifying: true })))).toBe('connecting')
    expect(bucketOf(pub('a'), describeConnection(pub('a'), healthy))).toBe('connected')
  })

  it('取最差的：一个出错、一个正常，写「2 个连接 · 1 个出错」，灯是红的', () => {
    const view = summarize([[pub('a')], [pub('b'), { failure }]])
    expect(view.label).toBe('2 个连接 · 1 个出错')
    expect(view.tone).toBe('danger')
  })

  it('没有出错时：连接中次之，全部正常是绿灯', () => {
    expect(summarize([[pub('a')], [pub('b'), { verifying: true }]]).label).toBe('2 个连接 · 1 个连接中')
    // 全部连上时药丸只写个数（用户 2026-11-12），悬停是整句。
    const all = summarize([[pub('a')], [pub('b')]])
    expect(all.label).toBe('2 个连接')
    expect(all.hint).toBe('2 个连接 · 全部已连接')
    expect(all.tone).toBe('ok')
  })

  it('全部断开：文字变，灯不是绿的', () => {
    const view = summarize([[pub('a', { on: false })], [pub('b', { on: false })]])
    expect(view.label).toBe('2 个连接 · 全部未连接')
    expect(view.tone).toBe('off')
  })

  it('只数「启动时自动连接」的：没勾的出错不进药丸，但弹层里还列着', () => {
    const view = summarize([[pub('a')], [pub('b', { autoConnect: false }), { failure }]])
    expect(view.label).toBe('1 个连接')
    expect(view.rows.map((row) => [row.id, row.auto, row.bucket])).toEqual([
      ['a', true, 'connected'],
      ['b', false, 'error'],
    ])
  })

  it('本机服务断了：药丸先说服务，连接照样列在弹层里', () => {
    const service = describeServiceStatus(
      { status: 'disconnected', message: '连不上', wasConnected: true },
      healthy.link,
    )
    const view = summarizeConnections([pub('a')], new Map(), service)
    expect(view.label).toBe('本机服务已断开')
    expect(view.tone).toBe('danger')
  })

  it('没有任何自动连接的连接：药丸只说本机服务', () => {
    expect(summarize([[pub('a', { autoConnect: false, on: false })]]).label).toBe('已连接本机服务')
  })
})
