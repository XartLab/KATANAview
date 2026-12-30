// SPDX-License-Identifier: AGPL-3.0-only
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { accountIdFor, newConnection, type Connection } from './connection'
import { describeConnection, type ConnectionChannels, type ConnectionContext } from './connection-state'
import { bucketOf, summarizeConnections } from './connection-summary'
import type { ServerConnection } from './connection-vault'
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
  it('同时连着币安行情和币安实盘账户时，行情那条注明是行情', () => {
    const market = pub('c0123456789')
    const live = pub(accountIdFor('binance', 'c1'), { env: 'live' })
    expect(summarize([[market], [live]]).rows.map((row) => row.name)).toEqual(['币安 行情', '币安'])
    expect(summarize([[market]]).rows[0].name).toBe('币安')
  })

  it('两条 OKX 只订公开行情且没有保存密钥，标明仅行情，账户仍未配置', () => {
    const view = summarize([
      [pub('binance')],
      [pub('demo-a', { provider: 'okx', env: 'demo' }), { server: null }],
      [pub('demo-b', { provider: 'okx', env: 'demo' }), { server: null }],
    ])
    expect(view.label).toBe('3 个连接 · 2 个仅行情')
    expect(view.counts.error).toBe(0)
    for (const row of view.rows.slice(1)) {
      expect(row.text).toBe('仅行情 · 账户未配置')
      expect(row.detail).toContain('密钥')
    }
  })

  it('OKX 行情异常、密钥读不出、账户订阅被拒都保留真实故障', () => {
    const connection = pub('demo', { provider: 'okx', env: 'demo' })
    const server: ServerConnection = {
      id: connection.id,
      stored: 'ok',
      active: true,
      connected: true,
      link: 'failed',
      warnings: [],
    }
    const broken = summarize([[connection, { server: { ...server, stored: 'unreadable', reason: '密钥读不出来' } }]])
    expect(broken.tone).toBe('danger')
    expect(broken.rows[0].detail).toBe('密钥读不出来')
    expect(broken.rows[0].text).toBe('未配置')
    expect(summarize([[connection, { server: null, failure }]]).tone).toBe('danger')
    const denied = summarize([
      [
        connection,
        {
          server,
          info: info({ account: { ok: false, reason: { code: 'error', text: '订阅失败' } } }),
        },
      ],
    ])
    expect(denied.tone).toBe('danger')
    expect(denied.rows[0].detail).toBe('订阅失败')
  })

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
    const all = summarize([[pub('a')], [pub('b')]])
    expect(all.label).toBe('2 个连接 · 全部已连接')
    expect(all.tone).toBe('ok')
  })

  it('仅行情不遮住另一条未连接的通道', () => {
    const view = summarize([
      [pub('a', { on: false })],
      [pub('demo', { provider: 'okx', env: 'demo' }), { server: null }],
    ])
    expect(view.label).toBe('2 个连接 · 1 个未连接')
    expect(view.tone).toBe('off')
  })

  it('全部断开：文字变，灯不是绿的', () => {
    const view = summarize([[pub('a', { on: false })], [pub('b', { on: false })]])
    expect(view.label).toBe('2 个连接 · 全部未连接')
    expect(view.tone).toBe('off')
  })

  it('只数「启动时自动连接」的：没勾的出错不进药丸，但弹层里还列着', () => {
    const view = summarize([[pub('a')], [pub('b', { autoConnect: false }), { failure }]])
    expect(view.label).toBe('1 个连接 · 全部已连接')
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
