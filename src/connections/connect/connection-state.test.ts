// SPDX-License-Identifier: AGPL-3.0-only
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { newConnection, type Connection } from './connection'
import { classifyFailure } from '../sources/source-health'
import { describeConnection, type ConnectionContext } from './connection-state'

const ok = { ok: true } as const
const info = (patch: Partial<SourceInfo['capabilities']> = {}, extra: Partial<SourceInfo> = {}): SourceInfo => ({
  id: 'okx',
  venues: ['OKX'],
  name: 'OKX',
  scope: '',
  note: '',
  firstTime: 0,
  state: 'ready',
  capabilities: { bars: ok, quotes: ok, account: ok, trading: ok, ...patch },
  ...extra,
})
const context = (patch: Partial<ConnectionContext> = {}): ConnectionContext => ({
  service: { status: 'connected', version: '1', latencyMs: 1 },
  link: { status: 'up', version: '1' },
  info: info(),
  ...patch,
})
const on = (patch: Partial<Connection> = {}): Connection => ({
  ...newConnection({ id: 'c1', provider: 'okx', env: 'demo' }),
  on: true,
  ...patch,
})
const kinds = (c: ReturnType<typeof describeConnection>) => [
  c.market.status.kind,
  c.account.status.kind,
  c.trading.status.kind,
]

describe('连接的状态机', () => {
  it('没连着：存好的行是「未连接」，手动断开的是「已断开（手动）」', () => {
    expect(kinds(describeConnection(on({ on: false }), context()))).toEqual(['idle', 'idle', 'idle'])
    const manual = describeConnection(on({ on: false, manual: true }), context())
    expect(kinds(manual)).toEqual(['manual', 'manual', 'manual'])
    expect(manual.market.text).toBe('已断开（手动）')
  })

  it('连着、服务取到数据：三条通道都是已连接，灯是绿的', () => {
    const channels = describeConnection(on(), context())
    expect(kinds(channels)).toEqual(['connected', 'connected', 'connected'])
    expect(channels.market.led).toBe('ok')
  })

  it('三条通道分开算：账户没配置不牵连行情，行情还是绿灯', () => {
    const channels = describeConnection(
      on(),
      context({
        info: info({
          account: { ok: false, reason: { code: 'not_configured', text: '还没填 Key' } },
          trading: { ok: false, reason: { code: 'not_configured', text: '还没填 Key' } },
        }),
      }),
    )
    expect(kinds(channels)).toEqual(['connected', 'unconfigured', 'unconfigured'])
    expect(channels.account.detail).toBe('还没填 Key')
  })

  it('OKX 公开行情：行情灯照常看数据源，账户和下单写「只有行情，没有账户」，不报缺密钥', () => {
    const connection = { ...newConnection({ id: 'okx-public', provider: 'okx', env: 'live' }), on: true }
    const channels = describeConnection(connection, context({ info: info({}, { id: 'okx' }) }))
    expect(kinds(channels)).toEqual(['connected', 'unavailable', 'unavailable'])
    expect(channels.account.detail).toBe('只有行情，没有账户')
  })

  it('OKX 公开行情连不上：行情灯是红的，写原因，也写下一步（检查网络或代理、再测试），不只是一句 ECONNREFUSED', () => {
    const connection = { ...newConnection({ id: 'okx-public', provider: 'okx', env: 'live' }), on: true }
    const channels = describeConnection(
      connection,
      context({
        info: info({}, { id: 'okx' }),
        failure: classifyFailure(new Error('connect ECONNREFUSED 127.0.0.1:9')),
      }),
    )
    expect(channels.market.status).toMatchObject({ kind: 'error', category: 'network' })
    expect(channels.market.detail).toBe(
      'connect ECONNREFUSED 127.0.0.1:9：连不上 OKX 的行情。检查网络，被限制访问的网络要走代理；通了以后点「测试」重试，不用重新填任何东西。',
    )
  })

  it('币安 451：能力声明可用，但真实请求失败，行情灯是红的「出错」，带分类和原因', () => {
    const connection = { ...newConnection({ id: 'binance-public', provider: 'binance' }), on: true }
    const channels = describeConnection(
      connection,
      context({
        info: info({}, { id: 'binance' }),
        failure: { category: 'region', text: '币安不允许这个网络所在的地区访问（HTTP 451）' },
      }),
    )
    expect(channels.market).toMatchObject({
      status: { kind: 'error', category: 'region' },
      led: 'danger',
      text: '出错',
      // 按排障清单写：说原因，也说怎么办（#1650）。
      detail: '币安不允许这个网络所在的地区访问（HTTP 451）：换一个网络，或改用别的行情源。',
    })
  })

  it('币安的防火墙 403 也归地区类，但不是 451：原话照给，不冒充 451 的说法', () => {
    const connection = { ...newConnection({ id: 'binance-public', provider: 'binance' }), on: true }
    const channels = describeConnection(
      connection,
      context({
        info: info({}, { id: 'binance' }),
        failure: { category: 'region', text: '币安的防火墙拦下了请求（HTTP 403）' },
      }),
    )
    expect(channels.market.detail).toBe('币安的防火墙拦下了请求（HTTP 403）')
  })

  it('免 key 的公开行情没有账户和下单：这两条是「不可用」，不是未配置', () => {
    const connection = { ...newConnection({ id: 'binance-public', provider: 'binance' }), on: true }
    const channels = describeConnection(connection, context({ info: info({}, { id: 'binance' }) }))
    expect(kinds(channels)).toEqual(['connected', 'unavailable', 'unavailable'])
  })

  it('账户通道没有新数据：已连接但写「数据可能过期」，黄灯', () => {
    const channels = describeConnection(on(), context({ accountLive: false }))
    expect(channels.account).toMatchObject({ status: { kind: 'connected', stale: true }, led: 'warn' })
    expect(channels.account.text).toContain('数据可能过期')
    expect(channels.market.status).toEqual({ kind: 'connected', stale: false })
  })

  it('断线：行情断开是「断开且正在重连」，本机服务和行情通道的问题三条一起说', () => {
    const lost = describeConnection(
      on(),
      context({ info: info({ bars: { ok: false, reason: { code: 'disconnected', text: 'OKX 行情断开' } } }) }),
    )
    expect(kinds(lost)).toEqual(['reconnecting', 'connected', 'connected'])
    expect(kinds(describeConnection(on(), context({ link: { status: 'retrying', message: 'x' } })))).toEqual([
      'reconnecting',
      'reconnecting',
      'reconnecting',
    ])
    expect(
      kinds(
        describeConnection(on(), context({ service: { status: 'disconnected', message: 'x', wasConnected: true } })),
      ),
    ).toEqual(['reconnecting', 'reconnecting', 'reconnecting'])
  })

  it('正在验证：保存前验 key 或检查本机服务时三条通道都是「正在验证」', () => {
    expect(kinds(describeConnection(on(), context({ verifying: true })))).toEqual([
      'verifying',
      'verifying',
      'verifying',
    ])
    expect(kinds(describeConnection(on(), context({ service: { status: 'checking' } })))).toEqual([
      'verifying',
      'verifying',
      'verifying',
    ])
  })

  it('服务没有这个数据源、或没有本机服务：不可用', () => {
    expect(kinds(describeConnection(on(), context({ info: null })))).toEqual([
      'unavailable',
      'unavailable',
      'unavailable',
    ])
    expect(kinds(describeConnection(on(), context({ service: { status: 'absent' } })))).toEqual([
      'unavailable',
      'unavailable',
      'unavailable',
    ])
  })

  it('账户出错带分类：服务报 error 时按原因文字归类', () => {
    const channels = describeConnection(
      on(),
      context({ info: info({ account: { ok: false, reason: { code: 'error', text: '密钥被拒绝（401）' } } }) }),
    )
    expect(channels.account.status).toMatchObject({ kind: 'error', category: 'auth' })
  })

  it('服务里没有这个连接的密钥 / 读不出来：账户与下单是「未配置」带原因，行情照常', () => {
    const none = describeConnection(on(), context({ server: null }))
    expect(kinds(none)).toEqual(['connected', 'unconfigured', 'unconfigured'])
    expect(none.account.detail).toContain('没有这个连接的密钥')
    const bad = describeConnection(
      on(),
      context({
        server: {
          id: 'c1',
          stored: 'unreadable',
          active: false,
          connected: false,
          link: 'idle',
          reason: '读不出来',
          warnings: [],
        },
      }),
    )
    expect(bad.account.detail).toBe('读不出来')
  })

  it('这个连接的账户通道没接上：账户与下单不借用数据源的能力声明，照服务给它的原因写', () => {
    const server = {
      id: 'c1',
      stored: 'ok' as const,
      active: false,
      connected: true,
      link: 'idle',
      reason: '这个 OKX 账户已经用连接「c0」绑过了',
      warnings: [],
    }
    const channels = describeConnection(on(), context({ server }))
    expect(kinds(channels)).toEqual(['connected', 'unavailable', 'unavailable'])
    expect(channels.account.led).toBe('off')
    expect(channels.account.detail).toContain('已经用连接「c0」绑过了')
  })

  it('几个账户同时在线：每一行按它自己的能力写，只读的那行写「只能看」，不借别的账户', () => {
    const row = (trading: boolean) => ({
      id: 'c1',
      stored: 'ok' as const,
      active: true,
      connected: true,
      link: 'live',
      warnings: [],
      capabilities: {
        account: ok,
        trading: trading
          ? ok
          : { ok: false, reason: { code: 'source_unsupported' as const, text: '密钥没有交易权限' } },
      },
    })
    // 数据源合起来的声明是「能下单」
    const readOnly = describeConnection(on(), context({ server: row(false) }))
    expect(readOnly.trading.status.kind).not.toBe('connected')
    expect(readOnly.trading.text).toBe('只能看')
    expect(describeConnection(on(), context({ server: row(true) })).trading.text).toBe('可以下单')
  })

  it('界面说要连、服务还没收到：账户与下单是「正在连接」，不画绿灯也不画不可用', () => {
    const channels = describeConnection(
      on(),
      context({
        server: { id: 'c1', stored: 'ok', active: false, connected: false, link: 'idle', warnings: [] },
      }),
    )
    expect(kinds(channels)).toEqual(['connected', 'verifying', 'verifying'])
  })

  it('实盘连接不拦：连着就按服务的现状画，能下单时写「可以下单」', () => {
    const channels = describeConnection(
      on({ env: 'live', on: true }),
      context({ info: info({ trading: { ok: true } }) }),
    )
    expect(kinds(channels)).toEqual(['connected', 'connected', 'connected'])
    expect(channels.trading.text).toBe('可以下单')
  })
})

describe('Alpaca（只读行情）', () => {
  const alpaca = (patch: Partial<Connection> = {}) => on({ provider: 'alpaca', ...patch })
  it('行情随数据源：没配置是未配置、配好了是已连接；账户与下单一直是「不适用」，不借用账户通道', () => {
    const ready = describeConnection(alpaca(), context({ info: info({}, { id: 'alpaca', state: 'ready' }) }))
    expect(kinds(ready)).toEqual(['connected', 'unavailable', 'unavailable'])
    expect(ready.account.led).toBe('off')
    expect(ready.account.text).toBe('不适用')
    const bare = describeConnection(
      alpaca(),
      context({ info: info({}, { id: 'alpaca', state: 'needs_setup', note: '还没有配置 Alpaca 的密钥' }) }),
    )
    expect(kinds(bare)).toEqual(['unconfigured', 'unavailable', 'unavailable'])
  })
})

describe('策略引擎（本机进程）', () => {
  const engine = (patch: Partial<Connection> = {}) =>
    on({ ...newConnection({ id: 'e1', provider: 'engine' }), on: true, ...patch })
  const row = (link: string, reason?: string) => ({
    id: 'e1',
    stored: 'ok' as const,
    active: link === 'running',
    connected: true,
    link,
    ...(reason ? { reason } : {}),
    warnings: [],
  })
  it('实盘环境也不算「实盘没开放」：状态只看服务里这一行，账户与下单不适用', () => {
    const running = describeConnection(engine(), context({ info: null, server: row('running') }))
    expect(kinds(running)).toEqual(['connected', 'unavailable', 'unavailable'])
    expect(running.account.text).toBe('不适用')
  })
  it('退出了在重启：写重连和最后几行错误输出；起不来是出错', () => {
    const again = describeConnection(
      engine(),
      context({ info: null, server: row('restarting', 'ModuleNotFoundError: nautilus_trader') }),
    )
    expect(again.market.status.kind).toBe('reconnecting')
    expect(again.market.detail).toContain('nautilus_trader')
    const failed = describeConnection(engine(), context({ info: null, server: row('failed', 'no scripts/katana.py') }))
    expect(failed.market.status.kind).toBe('error')
    expect(describeConnection(engine({ on: false }), context({ server: row('stopped') })).market.status.kind).toBe(
      'idle',
    )
  })
})

describe('BIT 账户只读同步', () => {
  const bit = on({ provider: 'bit', env: 'live', fields: { bitApi: 'securities' } })
  const server = { id: bit.id, stored: 'ok' as const, active: true, connected: true, link: 'live', warnings: [] }
  it('账户看这条连接的同步状态，证券模式的行情看 quotes，均不借用 OKX 下单权限', () => {
    const connected = describeConnection(
      bit,
      context({ server, accountLive: false, info: info({ bars: { ok: false } }, { id: 'bit' }) }),
    )
    expect(kinds(connected)).toEqual(['connected', 'connected', 'unavailable'])
    expect(connected.trading.text).toBe('不可下单')
    for (const row of [
      null,
      undefined,
      { ...server, active: false },
      { ...server, connected: false },
      { ...server, link: 'idle' },
      { ...server, stored: 'unreadable' as const },
    ]) {
      const channels = describeConnection(bit, context({ server: row }))
      expect(channels.account.led).not.toBe('ok')
      expect(channels.trading.led).toBe('off')
      expect(channels.market.led).not.toBe('ok')
    }
  })

  it('UTA 的账户已连也不显示行情已连，无行情源不影响账户', () => {
    const uta = { ...bit, fields: { bitApi: 'uta' } }
    expect(kinds(describeConnection(uta, context({ server })))).toEqual(['unavailable', 'connected', 'unavailable'])
    expect(kinds(describeConnection(uta, context({ server, info: null })))).toEqual([
      'unavailable',
      'connected',
      'unavailable',
    ])
  })
})
