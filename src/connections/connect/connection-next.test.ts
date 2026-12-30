// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { connectionEnvName, connectionEnvTone, newConnection, newPublicConnection, type Connection } from './connection'
import { hasChannel, isUp, rowProblems } from './connection-next'
import { CHANNELS, type Channel, type ConnectionChannels } from './connection-state'

const good: Channel = { status: { kind: 'connected', stale: false }, led: 'ok', text: '已连接', detail: '' }
const bad = (detail: string): Channel => ({
  status: { kind: 'error', category: 'auth', reason: detail },
  led: 'danger',
  text: '出错',
  detail,
})
const channels = (patch: Partial<ConnectionChannels> = {}): ConnectionChannels => ({
  market: good,
  account: good,
  trading: good,
  ...patch,
})
const okx = newConnection({ id: 'c1', provider: 'okx', env: 'live' })
const engine = newConnection({ id: 'c2', provider: 'engine' })
const open = newPublicConnection('okx')!
const shown = (connection: Connection) => CHANNELS.filter((id) => hasChannel(connection, id))

describe('连接表的一行', () => {
  it('公开行情和本机进程只有一条通道，不写账户和下单「不可用」；带密钥的三条都在', () => {
    expect(shown(open)).toEqual(['market'])
    expect(shown(engine)).toEqual(['market'])
    expect(shown(okx)).toEqual(['market', 'account', 'trading'])
  })

  it('公开行情的账户通道出什么话都不进问题行', () => {
    expect(rowProblems(open, channels({ account: bad('没有账户'), trading: bad('没有下单') }))).toEqual([])
  })

  it('密钥错：同一句原因只说一次，下一步是改设置', () => {
    expect(rowProblems(okx, channels({ account: bad('API Key 不对'), trading: bad('API Key 不对') }))).toEqual([
      { text: 'API Key 不对', channels: ['account', 'trading'], tone: 'danger', next: 'settings' },
    ])
  })

  it('断线：下一步是重试；引擎起不来：下一步是改设置', () => {
    const lost: Channel = {
      status: { kind: 'reconnecting', reason: '网络断了' },
      led: 'warn',
      text: '重连中',
      detail: '网络断了',
    }
    expect(rowProblems(okx, channels({ market: lost }))[0]?.next).toBe('retry')
    expect(rowProblems(okx, channels({ market: bad('超时') }))[0]?.next).toBe('retry')
    expect(rowProblems(engine, channels({ market: bad('uta not found') }))[0]?.next).toBe('settings')
  })

  it('引擎存好了不算连上：服务说它在跑才算；没起来、还在起、还没问到都不算', () => {
    expect([undefined, 'starting', 'restarting', 'failed', 'stopped'].map((link) => isUp(engine, link))).toEqual(
      Array.from({ length: 5 }, () => false),
    )
    expect(isUp(engine, 'running')).toBe(true)
    expect(isUp(okx, undefined)).toBe(true)
  })

  it('实盘、模拟盘、公开三种类型分得开：只有真能动钱的是实盘色', () => {
    const type = (item: Connection) => [connectionEnvName(item.provider, item.env, item.id), connectionEnvTone(item)]
    expect(type(okx)).toEqual(['实盘', 'live'])
    expect(type(newConnection({ id: 'c3', provider: 'okx', env: 'demo' }))).toEqual(['模拟盘', 'sim'])
    expect(type(open)).toEqual(['公开', 'plain'])
    expect(type(engine)).toEqual(['本机', 'plain'])
  })
})
