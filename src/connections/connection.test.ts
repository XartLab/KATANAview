// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import {
  connectionName,
  decodeConnections,
  defaultAutoConnect,
  defaultConnections,
  newConnection,
  openSourceIds,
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

describe('连接对象的存档编解码', () => {
  it('编了再解回来，字段原样；on 不信存的，按 autoConnect 与手动断开重算', () => {
    const saved = JSON.parse(JSON.stringify([okx({ autoConnect: true, on: false })]))
    const [back] = decodeConnections(saved)
    expect(back).toMatchObject({ id: 'c1', provider: 'okx', env: 'demo', autoConnect: true, manual: false, on: true })
  })

  it('旧结构（数据源 id 的数组）读进来就丢掉，不迁移；没存过才给默认的', () => {
    expect(decodeConnections(['service:binance', 'service:sim'])).toEqual([])
    expect(decodeConnections('x')).toEqual([])
    expect(decodeConnections(undefined)).toEqual(defaultConnections())
  })

  it('读不懂的项丢掉：环境不对、缺字段、id 不合规矩、重复的 id', () => {
    const good = { id: 'ok', name: 'n', provider: 'okx', env: 'demo', autoConnect: false, fields: {} }
    const out = decodeConnections([
      good,
      { ...good, id: 'a', env: 'prod' },
      { ...good, id: 'b', autoConnect: 'yes' },
      { ...good, id: 'Bad Id' },
      { ...good, name: 'dup' },
      null,
    ])
    expect(out.map((item) => item.id)).toEqual(['ok'])
  })

  it('密钥不进存档：叫 apiKey / apiSecret / passphrase 的 fields 项读进来就丢', () => {
    const [back] = decodeConnections([
      { id: 'c1', name: 'n', provider: 'okx', env: 'demo', autoConnect: false, fields: { apiKey: 'K', region: 'eea' } },
    ])
    expect(back?.fields).toEqual({ region: 'eea' })
  })
})

describe('默认连接名：存标记，显示时再翻（#1506）', () => {
  it('没写名字的连接是自动名，显示时按当前语言翻；写了名字的照写；编解码保留标记', async () => {
    const auto = newConnection({ id: 'c1', provider: 'okx' })
    const named = newConnection({ id: 'c2', provider: 'okx', name: '我的 OKX' })
    expect(auto.autoName).toBe(true)
    expect(named.autoName).toBeUndefined()
    expect(connectionName(auto)).toBe('OKX 模拟盘')
    await activateLocale('en')
    try {
      expect(connectionName(auto)).toBe('OKX Paper')
      expect(connectionName(named)).toBe('我的 OKX')
      await activateLocale('en', {}, { interface: true, tooltip: true, newdata: false })
      expect(connectionName(auto)).toBe('OKX 模拟盘')
    } finally {
      await activateLocale('zh-CN')
    }
    const back = decodeConnections(JSON.parse(JSON.stringify([auto, named])))
    expect(back.map((item) => item.autoName)).toEqual([true, undefined])
  })

  it('旧存档里写死的名字照原样显示（没有标记）', async () => {
    const [old] = decodeConnections([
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

describe('启动时自动连接', () => {
  it('默认值：模拟盘连，带 key 的实盘不连，免 key 的公开行情连', () => {
    expect(defaultAutoConnect('okx', 'demo')).toBe(true)
    expect(defaultAutoConnect('okx', 'live')).toBe(false)
    expect(defaultAutoConnect('binance', 'live')).toBe(true)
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

  it('手动断开跨重启保持：断开记 manual，存档读回来仍是断开，再连一次才清掉', () => {
    const start = decodeConnections([{ ...okx({ autoConnect: true }) }])
    expect(start[0]?.on).toBe(true)
    const off = withSourceOn(start, 'service:okx', false, () => okx())
    expect(off[0]).toMatchObject({ on: false, manual: true })
    const reloaded = decodeConnections(JSON.parse(JSON.stringify(off)))
    expect(reloaded[0]).toMatchObject({ on: false, manual: true })
    const on = withSourceOn(reloaded, 'service:okx', true, () => okx())
    expect(on[0]).toMatchObject({ on: true, manual: false })
    expect(decodeConnections(JSON.parse(JSON.stringify(on)))[0]?.on).toBe(true)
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
