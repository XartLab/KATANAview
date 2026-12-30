// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import {
  connectionEnvName,
  connectionName,
  splitConnections,
  defaultAutoConnect,
  isPublicMarket,
  accountIdFor,
  needsSecretsFor,
  OKX_PUBLIC_ID,
  newConnection,
  newPublicConnection,
  openSourceIds,
  parseConnections,
  sourceIdOf,
  startsConnected,
  vaultNameOf,
  withSourceOn,
  type Connection,
} from './connection'

const okx = (patch: Partial<Connection> = {}): Connection => ({
  ...newConnection({ id: 'c1', provider: 'okx', env: 'demo' }),
  ...patch,
})

const parse = (value: unknown) => parseConnections(value) ?? []

describe('服务给的连接列表', () => {
  it('编了再解回来，字段原样；on 与手动断开的记号以服务为准', () => {
    const [back] = parse(JSON.parse(JSON.stringify([okx({ autoConnect: true, on: true, manual: false })])))
    expect(back).toMatchObject({ id: 'c1', provider: 'okx', env: 'demo', autoConnect: true, manual: false, on: true })
    const [off] = parse([{ ...okx({ on: false, manual: true }) }])
    expect(off).toMatchObject({ on: false, manual: true })
  })

  it('不是列表就是 null（形状不对），旧结构里读不懂的项丢掉', () => {
    expect(parseConnections('x')).toBeNull()
    expect(parse(['service:binance', 'service:sim'])).toEqual([])
  })

  it('读不懂的项丢掉：环境不对、缺字段、id 不合规矩、重复的 id', () => {
    const good = { id: 'ok', name: 'n', provider: 'okx', env: 'demo', autoConnect: false, fields: {} }
    const out = parse([
      good,
      { ...good, id: 'a', env: 'prod' },
      { ...good, id: 'b', autoConnect: 'yes' },
      { ...good, id: 'Bad Id' },
      { ...good, name: 'dup' },
      null,
    ])
    expect(out.map((item) => item.id)).toEqual(['ok'])
  })

  it('密钥不进列表：叫 apiKey / apiSecret / passphrase 的 fields 项读进来就丢', () => {
    const [back] = parse([
      { id: 'c1', name: 'n', provider: 'okx', env: 'demo', autoConnect: false, fields: { apiKey: 'K', region: 'eea' } },
    ])
    expect(back?.fields).toEqual({ region: 'eea' })
  })
})

describe('默认连接名：存标记，显示时再翻（#1506）', () => {
  it('没写名字的连接是自动名，显示时按当前语言翻；写了名字的照写；编解码保留标记', async () => {
    const auto = newConnection({ id: 'c1', provider: 'okx', env: 'demo' })
    const named = newConnection({ id: 'c2', provider: 'okx', env: 'demo', name: '我的 OKX' })
    expect(auto.autoName).toBe(true)
    expect(named.autoName).toBeUndefined()
    expect(connectionName(auto)).toBe('OKX 模拟')
    await activateLocale('en')
    try {
      expect(connectionName(auto)).toBe('OKX 模拟')
      expect(connectionName(named)).toBe('我的 OKX')
      await activateLocale('en', {}, { interface: true, tooltip: true, newdata: false })
      expect(connectionName(auto)).toBe('OKX 模拟')
    } finally {
      await activateLocale('zh-CN')
    }
    const back = parse(JSON.parse(JSON.stringify([auto, named])))
    expect(back.map((item) => item.autoName)).toEqual([true, undefined])
  })

  it('写死的名字照原样显示（没有标记）', async () => {
    const [old] = parse([
      { id: 'c1', name: 'OKX 模拟盘', provider: 'okx', env: 'demo', autoConnect: false, fields: {} },
    ])
    await activateLocale('en')
    try {
      expect(connectionName(old)).toBe('OKX 模拟盘')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

it('币安的行情和账户是两种连接：早先存的行情那条 id 是随机的，照样不要密钥', () => {
  const env = 'live' as const
  const old = newConnection({ id: 'c0123456789', provider: 'binance', env })
  const account = newConnection({ id: accountIdFor('binance', 'c0123456789'), provider: 'binance', env })
  expect([old, newPublicConnection('binance')!, account].map(needsSecretsFor)).toEqual([false, false, true])
  expect([old, account].map((item) => connectionEnvName(item.provider, env, item.id))).toEqual(['公开', '实盘'])
  const { trading, market } = splitConnections([old, account])
  expect(market).toEqual([old])
  expect(trading).toEqual([{ provider: 'binance', accounts: [account] }])
  // 实盘账户不自动连，公开行情自动连
  expect(account.autoConnect).toBe(false)
  expect(newPublicConnection('binance')!.autoConnect).toBe(true)
})

describe('OKX 公开行情（不填密钥）', () => {
  const pub = (): Connection => ({
    ...newConnection({ id: OKX_PUBLIC_ID, provider: 'okx', env: 'live', autoConnect: true }),
    on: true,
  })

  it('认固定的 id：它不要密钥，同样是 okx 的模拟盘、实盘照旧要', () => {
    expect(isPublicMarket(pub())).toBe(true)
    expect(needsSecretsFor(pub())).toBe(false)
    expect(needsSecretsFor(okx())).toBe(true)
    expect(isPublicMarket(okx())).toBe(false)
  })

  it('数据源还是 service:okx，开着就进开着的数据源', () => {
    expect(sourceIdOf(pub())).toBe('service:okx')
    expect(openSourceIds([pub()])).toEqual(['service:okx'])
  })

  it('名字就叫 OKX，环境牌不写成「实盘」', async () => {
    expect(connectionName(pub())).toBe('OKX')
    expect(connectionEnvName('okx', 'live', OKX_PUBLIC_ID)).toBe('公开')
    expect(connectionEnvName('okx', 'live', 'c9')).toBe('实盘')
    await activateLocale('en')
    try {
      expect(connectionName(pub())).toBe('OKX')
      expect(connectionEnvName('okx', 'live', OKX_PUBLIC_ID)).toBe('Public')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

describe('启动时自动连接', () => {
  it('默认值：模拟盘连，带 key 的实盘不连，免 key 的公开行情连', () => {
    expect(defaultAutoConnect('okx', 'demo')).toBe(true)
    expect(defaultAutoConnect('okx', 'live')).toBe(false)
    expect(defaultAutoConnect('ashare', 'live')).toBe(true)
    expect(newConnection({ id: 'c1', provider: 'okx', env: 'live' }).autoConnect).toBe(false)
  })

  it('新存好的连接默认是断开的，要用户点「连接」', () => {
    expect(newConnection({ id: 'c1', provider: 'okx', env: 'demo' })).toMatchObject({ on: false, manual: false })
  })

  it('只有勾了自动连接、上次又不是手动断开的才在启动时连着', () => {
    expect(startsConnected({ autoConnect: true, manual: false })).toBe(true)
    expect(startsConnected({ autoConnect: false, manual: false })).toBe(false)
    expect(startsConnected({ autoConnect: true, manual: true })).toBe(false)
  })

  it('断开记 manual，再连一次才清掉', () => {
    const start = [okx({ autoConnect: true, on: true })]
    const off = withSourceOn(start, 'service:okx', false, () => okx())
    expect(off[0]).toMatchObject({ on: false, manual: true })
    const on = withSourceOn(off, 'service:okx', true, () => okx())
    expect(on[0]).toMatchObject({ on: true, manual: false })
  })
})

describe('开着的数据源', () => {
  it('只列连着的连接供数的数据源，去重；内容没变返回同一个数组', () => {
    const list = [okx({ on: true }), okx({ id: 'c2', on: true }), okx({ id: 'c3', provider: 'binance', on: false })]
    const ids = openSourceIds(list)
    expect(ids).toEqual(['service:okx'])
    expect(openSourceIds([...list])).toBe(ids)
  })

  it('打开一个还没有连接的数据源就新建一行；关掉没有的什么也不做', () => {
    const made = withSourceOn([], 'service:sim', true, () => newConnection({ id: 'sim', provider: 'sim' }))
    expect(made.map(sourceIdOf)).toEqual(['service:sim'])
    expect(made[0]?.on).toBe(true)
    expect(withSourceOn([], 'service:sim', false, () => okx())).toEqual([])
  })

  it('保险箱的名字符合服务的命名规则', () => {
    expect(vaultNameOf({ id: 'c0123456789ab' })).toMatch(/^[a-z][a-z0-9-]{0,47}$/)
  })
})

describe('连接窗的两块', () => {
  const at = (id: string, provider: string, env: 'demo' | 'live' = 'live') => newConnection({ id, provider, env })

  it('能下单的归交易账户、按交易所归组，只看价格的归行情；OKX 自带的行情不算账户', () => {
    const { trading, market, ashare, tdx } = splitConnections([
      at('binance-public', 'binance'),
      newPublicConnection('okx')!,
      at('a', 'okx', 'demo'),
      at('q', 'qmt'),
      at('b', 'okx'),
      at('bit', 'bit'),
      at('al', 'alpaca'),
      at('t', 'tdx-local'),
      at('cn', 'ashare'),
      at('e', 'engine'),
    ])
    expect(trading.map((group) => [group.provider, group.accounts.map((item) => item.id)])).toEqual([
      ['okx', ['a', 'b']],
      ['qmt', ['q']],
      ['engine', ['e']],
    ])
    expect(market.map((item) => item.id)).toEqual(['binance-public', OKX_PUBLIC_ID, 'bit', 'al'])
    // A 股两条来源合成一行，不在行情里各摆一行
    expect([ashare?.id, tdx?.id]).toEqual(['cn', 't'])
    // 手改或导入出多条的：第一条合进「A 股数据」，多出来的照普通行列着
    const extra = splitConnections([
      at('cn', 'ashare'),
      at('cn2', 'ashare'),
      at('t', 'tdx-local'),
      at('t2', 'tdx-local'),
    ])
    expect([extra.ashare?.id, extra.tdx?.id, ...extra.market.map((item) => item.id)]).toEqual(['cn', 't', 'cn2', 't2'])
  })
})
